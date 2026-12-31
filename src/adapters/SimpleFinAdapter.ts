import type {
  AccountPullResult,
  ImportSourceContext,
  NormalizedImportedTransaction,
  ReportedHolding,
  SourcePullResult,
  TransactionSourceAdapter,
} from "../importer";
import { requestsFor } from "./SimpleFinClient";
import type { SimpleFinAccount, SimpleFinAccountSet, SimpleFinClient, SimpleFinHolding, SimpleFinTransaction } from "./SimpleFinClient";
import { toLocalDateString } from "../utils/dateUtils";

export const SIMPLEFIN_PROVIDER = "simplefin";

const MISSING_ACCOUNT_ERROR = "SimpleFIN didn't return this account. Check it in SimpleFIN Bridge, or link it again.";

/** Pulls every linked SimpleFIN account in one /accounts fetch. */
export class SimpleFinAdapter implements TransactionSourceAdapter {
  constructor(private client: Pick<SimpleFinClient, "fetchAccounts">) {}

  /** The requests a pull of these local days sends, for the request guard (#2441). */
  static requestsFor(fromDate: string, toDate: string): number {
    return requestsFor(...span(fromDate, toDate));
  }

  async pullTransactions(context: ImportSourceContext): Promise<SourcePullResult> {
    const set = await this.client.fetchAccounts(...span(context.fromDate, context.toDate));

    const remote = new Map(set.accounts.map((a) => [a.id, a]));
    const linked = context.accounts.map((a) => ({
      ...a,
      connectionId: remote.get(a.externalAccountId)?.conn_id ?? a.externalConnectionId ?? undefined,
    }));
    const { errors, needsReauth } = errorsByLinkedAccount(set, linked);

    return {
      sourceName: SIMPLEFIN_PROVIDER,
      warnings: set.warnings,
      otherAccountIds: set.accounts.map((a) => a.id).filter((id) => !context.accounts.some((a) => a.externalAccountId === id)),
      accounts: linked.map(({ accountId, externalAccountId }): AccountPullResult => {
        const account = remote.get(externalAccountId);
        const error = errors.get(externalAccountId) ?? (account ? undefined : MISSING_ACCOUNT_ERROR);
        const all = account?.transactions ?? [];
        const transactions = all.filter((t) => !isPending(t)).map((t) => normalize(t, account!.currency));
        const pending = pendingSummary(all.filter(isPending));
        const seen = account?.conn_id ? { externalConnectionId: account.conn_id } : {};
        const reported = reportedBalance(account);
        const balance = reported ? { balance: reported } : {};
        // Bridge lists [] for an account with no positions; a missing list means the same, so old positions don't linger.
        const holdings = account ? { holdings: readHoldings(account.holdings ?? [], account.currency) } : {};
        if (!error) return { accountId, transactions, ...pending, ...balance, ...holdings, ...seen };
        return needsReauth.has(externalAccountId)
          ? { accountId, transactions, ...pending, ...balance, ...holdings, error, needsReauth: true, ...seen }
          : { accountId, transactions, ...pending, ...balance, ...holdings, error, ...seen };
      }),
    };
  }
}

/** SimpleFIN's codes for "sign in again": the login's (con.auth) and Bridge's own rejection (gen.auth). */
const REAUTH_CODES = new Set(["con.auth", "gen.auth"]);

/** By account_id, else by conn_id, else to all; only act.* and con.* carry those ids, so unknown subcodes follow their prefix. */
function errorsByLinkedAccount(
  set: SimpleFinAccountSet,
  linked: { externalAccountId: string; connectionId?: string }[],
): { errors: Map<string, string>; needsReauth: Set<string> } {
  const linkedIds = new Set(linked.map((a) => a.externalAccountId));
  const linkedConnections = new Set(linked.map((a) => a.connectionId));
  const byAccount = new Map<string, string[]>();
  const byConnection = new Map<string, string[]>();
  const shared: string[] = [];
  const reauthByConnection = new Set<string>();
  let reauthShared = false;
  const add = (map: Map<string, string[]>, key: string, msg: string) => map.set(key, [...(map.get(key) ?? []), msg]);
  for (const entry of set.errlist) {
    const reauth = REAUTH_CODES.has(entry.code);
    if (entry.account_id && linkedIds.has(entry.account_id)) add(byAccount, entry.account_id, entry.msg);
    else if (entry.conn_id && linkedConnections.has(entry.conn_id)) {
      add(byConnection, entry.conn_id, entry.msg);
      if (reauth) reauthByConnection.add(entry.conn_id);
    } else {
      shared.push(entry.msg);
      if (reauth) reauthShared = true;
    }
  }
  const result = new Map<string, string>();
  const needsReauth = new Set<string>();
  for (const { externalAccountId, connectionId } of linked) {
    if (reauthShared || (connectionId && reauthByConnection.has(connectionId))) needsReauth.add(externalAccountId);
    const messages = [
      ...(byAccount.get(externalAccountId) ?? []),
      ...((connectionId && byConnection.get(connectionId)) || []),
      ...shared,
    ];
    if (messages.length > 0) result.set(externalAccountId, `SimpleFIN: ${messages.join(" ")}`);
  }
  return { errors: result, needsReauth };
}

/** Pending ids aren't stable across the pending-to-posted change, so importing one would double-count it later. */
function isPending(t: SimpleFinTransaction): boolean {
  return Boolean(t.pending) || !t.posted;
}

/** An absent, blank or unreadable balance is no balance, never a zero. */
function reportedBalance(account: SimpleFinAccount | undefined): AccountPullResult["balance"] {
  const text = account?.balance?.trim();
  const amount = text ? Number(text) : NaN;
  if (!Number.isFinite(amount)) return undefined;
  const seconds = account?.["balance-date"];
  return seconds ? { amount, asOf: toLocalDateString(new Date(seconds * 1000)) } : { amount };
}

/** A position without readable shares and value can't be shown honestly, so it's left out; Bridge's zero cost basis isn't carried. */
function readHoldings(holdings: SimpleFinHolding[], accountCurrency: string): ReportedHolding[] {
  return holdings.flatMap((h) => {
    const shares = readNumber(h.shares);
    const marketValue = readNumber(h.market_value);
    if (shares === null || marketValue === null) return [];
    return [{ symbol: h.symbol?.trim() ?? "", description: h.description?.trim() ?? "", shares, marketValue, currency: h.currency || accountCurrency }];
  });
}

function readNumber(text: string | undefined): number | null {
  const trimmed = text?.trim();
  const amount = trimmed ? Number(trimmed) : NaN;
  return Number.isFinite(amount) ? amount : null;
}

function pendingSummary(pending: SimpleFinTransaction[]): { pendingCount: number; pendingTotal: number; newestPendingAt?: string } {
  const seconds = pending.map((t) => t.transacted_at || t.posted).filter(Boolean);
  const pendingTotal = Math.round(pending.reduce((sum, t) => sum + (Number.isFinite(Number(t.amount)) ? Number(t.amount) : 0), 0) * 100) / 100;
  if (seconds.length === 0) return { pendingCount: pending.length, pendingTotal };
  return { pendingCount: pending.length, pendingTotal, newestPendingAt: toLocalDateString(new Date(Math.max(...seconds) * 1000)) };
}

function normalize(t: SimpleFinTransaction, currency: string): NormalizedImportedTransaction {
  return {
    externalId: t.id,
    bookedAt: toLocalDateString(new Date((t.transacted_at || t.posted) * 1000)),
    postedAt: toLocalDateString(new Date(t.posted * 1000)),
    description: t.description,
    // Number("") is 0, so a blank amount becomes NaN for validation to reject.
    amount: t.amount?.trim() ? Number(t.amount) : NaN,
    currency,
  };
}

/** Local days [fromDate, toDate] as the instants fetchAccounts takes. */
function span(fromDate: string, toDate: string): [Date, Date] {
  return [localMidnight(fromDate), addDays(localMidnight(toDate), 1)];
}

/** SimpleFIN stamps are UTC instants; rows are dated by the local day they happened on, so windows run between local midnights. */
function localMidnight(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}
