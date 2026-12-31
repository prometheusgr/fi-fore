import {
  MAX_REQUEST_DAYS,
  SimpleFinAccount,
  SimpleFinClient,
  SimpleFinError,
  SimpleFinErrorEntry,
  uniqueErrors,
} from "../adapters/SimpleFinClient";
import { SimpleFinAdapter, SIMPLEFIN_PROVIDER } from "../adapters/SimpleFinAdapter";
import { safeOrgUrl, safeSimpleFinUrl } from "../adapters/SimpleFinReconnect";
import { AppError } from "../errors/AppError";
import { SIMPLEFIN_NO_TOKEN_ERROR, SIMPLEFIN_UNEXPECTED_ERROR } from "../models/SimpleFinProblem";
import type { AccountPullResult } from "../importer";
import type { NormalizedImportedTransaction } from "../importer/contracts/TransactionSourceAdapter";
import { Account, AccountType } from "../models/Account";
import type { BankLiveConnectionListing } from "../models/BankLiveConnection";
import { BankBalanceService } from "./BankBalanceService";
import type { InvestmentHoldingRepository } from "../repositories/InvestmentHoldingRepository";
import { BankLiveConnectionService, ProviderLink } from "./BankLiveConnectionService";
import { SecretStore, SecretUnreadableError } from "./SecretStore";
import { TransactionService } from "./TransactionService";
import { toDbTimestamp, toLocalDateString, toUtcDateString, parseDbTimestamp } from "../utils/dateUtils";
import { hoursUntilBatchSync, SIMPLEFIN_AUTO_SYNC_AFTER_HOURS } from "../utils/syncWindow";
import { guardedFetch } from "../utils/guardedFetch";
import type { SimpleFinHold, SimpleFinRequestKind, SimpleFinRequestOutcome, SimpleFinRequestUsage } from "../models/SimpleFinUsage";
import type { SimpleFinUsageService } from "./SimpleFinUsageService";

/** One request covers every account, so this bounds a whole first sync: Bridge's setup "leeway" over 24/day, low until real history depth is known. */
export const SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS = 4;

/** Backfill requests per sync, at most: the request count's guard cuts them to the room left under Bridge's 24 a day (#2441). */
export const SIMPLEFIN_BACKFILL_REQUESTS_PER_SYNC = 4;

/** One empty window can be a quiet stretch; two in a row mean the bank has no older history. */
export const SIMPLEFIN_HISTORY_END_EMPTY_WINDOWS = 2;

/** A row can reach Bridge days after it posts; a month back costs no extra request on daily syncs, and dedupe drops repeats. */
export const SIMPLEFIN_RESYNC_OVERLAP_DAYS = 30;

export { SIMPLEFIN_AUTO_SYNC_AFTER_HOURS };

export const SIMPLEFIN_SECRET_NAME = "simplefin_access_url";

// Ids a saved mapping showed (linked or skipped), and ids a later sync returned that it didn't.
const REVIEWED_ACCOUNTS_KEY = "simplefin_reviewed_accounts";
const UNLINKED_ACCOUNTS_KEY = "simplefin_unlinked_accounts";

/** Where the not-yet-linked SimpleFIN accounts are kept; UserPreferenceService in the app. */
export interface SimpleFinAccountReviewStore {
  getPreference(key: string): Promise<string | null>;
  setPreference(key: string, value: string): Promise<void>;
  clearPreference(key: string): Promise<void>;
}

const NO_TOKEN_ERROR = SIMPLEFIN_NO_TOKEN_ERROR;
const UNEXPECTED_ERROR = SIMPLEFIN_UNEXPECTED_ERROR;

export class SimpleFinNotConnectedError extends AppError {
  constructor() {
    super(409, NO_TOKEN_ERROR, "SIMPLEFIN_NOT_CONNECTED");
  }
}

/** One SimpleFIN account in the mapping step, with what it maps to now (or is suggested to). */
export interface SimpleFinMappingRow {
  id: string;
  name: string;
  institution: string | null;
  balance: number | null;
  selectedAccountId: number | null;
  suggested: boolean;
  /** Preselected type if the user creates a new account from this row. */
  guessedType: AccountType;
  /** Set when the row defaults to New account: the account to create, named after SimpleFIN's. */
  newAccount?: { name: string; accountType: AccountType };
}

export interface SimpleFinMappingOption {
  id: number;
  name: string;
}

export interface SimpleFinMapping {
  rows: SimpleFinMappingRow[];
  options: SimpleFinMappingOption[];
  /** SimpleFIN's errlist, kept whole so a notice still says which login or account it is about. */
  notices: SimpleFinErrorEntry[];
  /** Each bank login SimpleFIN returned, with its accounts; a failing login can come back with none (#1466). */
  connections: SimpleFinMappingConnection[];
}

export interface SimpleFinMappingConnection {
  id: string;
  name: string;
  accounts: { id: string; name: string }[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Pending charges from US banks settle inside this window, so one older is worth saying is still waiting. */
export const PENDING_STALE_DAYS = 3;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** An account the backfill is taking further back; csvFloor is the user's newest CSV row below the frontier. */
interface BackfillCandidate {
  connection: BankLiveConnectionListing;
  frontier: string;
  emptyWindows: number;
  csvFloor: string | null;
}

export interface AccountSyncResult {
  accountId: number;
  status: "connected" | "error" | "needs_reauth";
  imported: number;
  /** Imported rows a category rule filed under its category (#537). */
  categorized?: number;
  /** Imported rows their account's default category filed after rules (#2686). */
  filedByAccountDefault?: number;
  /** Imported rows still needing a category, and the days the imported rows span (#756). */
  uncategorized?: number;
  importedFrom?: string;
  importedTo?: string;
  duplicates: number;
  /** Imported rows that match a CSV row on the same account, day, description and amount (#747). */
  matchedCsv?: number;
  invalid: number;
  /** Charges still pending at the bank: never imported, never an error (#742). */
  pendingCount?: number;
  /** Older rows the history backfill added, as history (#1146). */
  backfilled?: number;
  /** The newest pending charge is older than PENDING_STALE_DAYS. */
  pendingStale?: boolean;
  error?: string;
}

export interface SimpleFinSyncResult {
  accounts: AccountSyncResult[];
  /** The day span the pull covered; the CSV-match link shows those rows (#747). */
  window?: { from: string; to: string };
  /** Set when SimpleFIN wasn't asked: the last success is inside the window. */
  skipped?: { lastSyncedAt: string };
  /** Set when SimpleFIN wasn't asked: the request count's guard holds every sync (#2441). */
  held?: SimpleFinHold;
  /** SimpleFIN's own warnings, as sent, such as too many requests (#2440); absent when it sent none. */
  warnings?: string[];
}

/** Syncs every SimpleFIN-linked account from one household token */
/** A household's running sync, so a second caller gets its result instead of spending the guard's room again (#2488). */
const runningSyncs = new Map<string, Promise<SimpleFinSyncResult>>();

export class SimpleFinSyncService {
  constructor(
    private connections: BankLiveConnectionService,
    private transactions: TransactionService,
    private secrets: SecretStore,
    private fetchImpl: FetchLike = guardedFetch,
    private now: () => Date = () => new Date(),
    private balances: BankBalanceService,
    private holdings: InvestmentHoldingRepository,
    private usage: SimpleFinUsageService,
    private review?: SimpleFinAccountReviewStore,
  ) {}

  /** Claims a setup token and saves its Access URL, replacing any earlier one. */
  async connect(setupToken: string): Promise<void> {
    // A setup token works once, so refuse before claiming if it couldn't be saved.
    await this.secrets.assertWritable();
    const accessUrl = await SimpleFinClient.claim(setupToken, this.fetchImpl);
    await this.secrets.set(SIMPLEFIN_SECRET_NAME, accessUrl);
    await this.usage.forget();
    // A new token is the fix for a failed attempt, so it mustn't wait out that attempt's window (#819).
    for (const link of await this.linked()) {
      await this.connections.updateStatus(link.account_id, { last_attempted_at: null });
    }
  }

  /** The request count beside Sync now, on this service's clock. */
  async getUsage(): Promise<SimpleFinRequestUsage> {
    return this.usage.getUsage(this.now());
  }

  async isConnected(): Promise<boolean> {
    return this.secrets.has(SIMPLEFIN_SECRET_NAME);
  }

  /** A token, or accounts still linked without one (the sample household, a lost token): the sidebar counts those as SimpleFIN's too (#2456). */
  async isConnectedOrLinked(): Promise<boolean> {
    return (await this.isConnected()) || (await this.connections.getAll()).some((c) => c.provider === SIMPLEFIN_PROVIDER);
  }

  /** SimpleFIN's accounts against fi-fore's: current links selected, else a unique name match suggested. */
  async buildMapping(accounts: Pick<Account, "id" | "name">[]): Promise<SimpleFinMapping> {
    const accessUrl = await this.secrets.get(SIMPLEFIN_SECRET_NAME);
    if (!accessUrl) throw new SimpleFinNotConnectedError();
    const now = this.now();
    const set = await this.client(accessUrl, "accounts").fetchAccounts(now, now, { balancesOnly: true });

    const allLinks = await this.connections.getAll();
    // An account another provider links can't take a SimpleFIN link too.
    const otherProviders = new Set(allLinks.filter((c) => c.provider !== SIMPLEFIN_PROVIDER).map((c) => c.account_id));
    const options: SimpleFinMappingOption[] = accounts
      .filter((a) => !otherProviders.has(a.id))
      .map((a) => ({ id: a.id, name: a.name }));
    await this.connections.saveProviderConnections(
      SIMPLEFIN_PROVIDER,
      set.connections.map((c) => ({
        external_connection_id: c.conn_id,
        name: c.name ?? null,
        org_url: safeOrgUrl(c.org_url),
        sfin_url: safeSimpleFinUrl(c.sfin_url),
      })),
    );
    const institutions = new Map(set.connections.map((c) => [c.conn_id, c.name]));
    const links = new Map(
      allLinks.filter((c) => c.provider === SIMPLEFIN_PROVIDER).map((c) => [c.external_account_id, c]),
    );
    const suggestions = suggestAccounts(
      set.accounts.filter((a) => !links.has(a.id)),
      options.filter((o) => !allLinks.some((c) => c.account_id === o.id)),
    );

    const rows = set.accounts.map((account): SimpleFinMappingRow => {
      const balance = parseBalance(account);
      const institution = institutions.get(account.conn_id ?? "") ?? null;
      const shown = {
        id: account.id,
        name: account.name,
        institution,
        balance,
        guessedType: guessAccountType(balance, account.name, institution),
      };
      const link = links.get(account.id);
      if (link) return { ...shown, selectedAccountId: link.account_id, suggested: false };
      const match = suggestions.get(account.id);
      return {
        ...shown,
        selectedAccountId: match?.id ?? null,
        suggested: match !== undefined,
        // No name match: creating SimpleFIN's account is the likely intent, so Skip takes a pick (#793).
        ...(match ? {} : { newAccount: { name: account.name, accountType: shown.guessedType } }),
      };
    });
    // A bank login that is failing at SimpleFIN drops its accounts from the list; say why.
    const connections = set.connections.map((c) => ({
      id: c.conn_id,
      name: c.name,
      accounts: set.accounts.filter((a) => a.conn_id === c.conn_id).map((a) => ({ id: a.id, name: a.name })),
    }));
    return { rows, options, notices: uniqueErrors(set.errlist), connections };
  }

  /** Saves the mapping; a skipped account loses its link, one the mapping didn't show (its login failing) keeps it. */
  async saveLinks(links: ProviderLink[], shownExternalIds: string[]): Promise<void> {
    await this.connections.replaceProviderConnections(SIMPLEFIN_PROVIDER, links, shownExternalIds);
    await this.markReviewed(shownExternalIds);
  }

  /** SimpleFIN accounts the last sync returned that no link holds and no saved mapping showed. */
  async getUnlinkedCount(): Promise<number> {
    return (await this.readIds(UNLINKED_ACCOUNTS_KEY))?.length ?? 0;
  }

  private async markReviewed(shown: string[]): Promise<void> {
    if (!this.review) return;
    const reviewed = new Set([...((await this.readIds(REVIEWED_ACCOUNTS_KEY)) ?? []), ...shown]);
    await this.review.setPreference(REVIEWED_ACCOUNTS_KEY, JSON.stringify([...reviewed]));
    const unlinked = ((await this.readIds(UNLINKED_ACCOUNTS_KEY)) ?? []).filter((id) => !reviewed.has(id));
    await this.review.setPreference(UNLINKED_ACCOUNTS_KEY, JSON.stringify(unlinked));
  }

  // Advisory: losing the count must not fail a sync that pulled fine.
  private async noteUnlinkedQuietly(otherIds: string[]): Promise<void> {
    try {
      await this.noteUnlinked(otherIds);
    } catch (err) {
      console.error("SimpleFIN unlinked-account count not saved:", err instanceof Error ? err.name : typeof err);
    }
  }

  // A household linked before this was kept takes today's list as seen, so only accounts added later count.
  private async noteUnlinked(otherIds: string[]): Promise<void> {
    if (!this.review) return;
    const reviewed = await this.readIds(REVIEWED_ACCOUNTS_KEY);
    if (reviewed === null) {
      await this.review.setPreference(REVIEWED_ACCOUNTS_KEY, JSON.stringify(otherIds));
      return;
    }
    // A closed account keeps its link but isn't pulled, so its id comes back as one the pull didn't ask for.
    const held = new Set((await this.connections.getAll()).filter((c) => c.provider === SIMPLEFIN_PROVIDER).map((c) => c.external_account_id));
    const unlinked = otherIds.filter((id) => !reviewed.includes(id) && !held.has(id));
    await this.review.setPreference(UNLINKED_ACCOUNTS_KEY, JSON.stringify(unlinked));
  }

  private async readIds(key: string): Promise<string[] | null> {
    const stored = this.review ? await this.review.getPreference(key) : null;
    if (stored === null) return null;
    try {
      const ids: unknown = JSON.parse(stored);
      return Array.isArray(ids) ? ids.map(String) : null;
    } catch {
      return null;
    }
  }

  /** Forgets the Access URL and every SimpleFIN link; reconnecting needs a new setup token. */
  async disconnect(): Promise<void> {
    // Links first: if that fails, the Access URL is still there and Disconnect can be retried.
    await this.connections.deleteProviderConnections(SIMPLEFIN_PROVIDER);
    await this.secrets.delete(SIMPLEFIN_SECRET_NAME);
    await this.review?.clearPreference(REVIEWED_ACCOUNTS_KEY);
    await this.review?.clearPreference(UNLINKED_ACCOUNTS_KEY);
  }

  /** `fromUser`: a click on Sync now, the user's call, so only the request guard holds it; the launch sync also keeps the window. */
  sync(options: { fromUser?: boolean } = {}): Promise<SimpleFinSyncResult> {
    const ledger = this.usage.ledger();
    const current = runningSyncs.get(ledger);
    if (current) return current;
    const started = this.syncAlone(options).finally(() => runningSyncs.delete(ledger));
    runningSyncs.set(ledger, started);
    return started;
  }

  private async syncAlone({ fromUser = false }: { fromUser?: boolean }): Promise<SimpleFinSyncResult> {
    const linked = await this.linked();
    if (linked.length === 0) return { accounts: [] };

    const skipped = fromUser ? null : this.insideSyncWindow(linked);
    if (skipped) return { accounts: [], skipped };

    const today = toLocalDateString(this.now());
    const heldThrough = await this.heldThrough(linked);
    const start = fetchStart(linked, today, heldThrough);
    const { hold } = await this.usage.getUsage(this.now(), SimpleFinAdapter.requestsFor(start, today));
    if (hold) return { accounts: [], held: hold };
    let pulled: AccountPullResult[];
    let accessUrl: string | null;
    const warnings = new Set<string>();
    let otherIds: string[] = [];
    try {
      accessUrl = await this.secrets.get(SIMPLEFIN_SECRET_NAME);
      if (!accessUrl) return this.failAll(linked, NO_TOKEN_ERROR);

      const pull = await new SimpleFinAdapter(this.client(accessUrl, "sync")).pullTransactions({
        accounts: linked.map((c) => ({
          accountId: c.account_id,
          externalAccountId: c.external_account_id,
          externalConnectionId: c.external_connection_id,
        })),
        fromDate: start,
        toDate: today,
      });
      pulled = pull.accounts;
      pull.warnings?.forEach((w) => warnings.add(w));
      otherIds = pull.otherAccountIds ?? [];
    } catch (err) {
      if (err instanceof SimpleFinError || err instanceof SecretUnreadableError) {
        return this.failAll(linked, err.message);
      }
      // Only the name: an unexpected error's message isn't known to be free of the Access URL.
      console.error("SimpleFIN sync failed:", err instanceof Error ? err.name : typeof err);
      return this.failAll(linked, UNEXPECTED_ERROR);
    }
    await this.noteUnlinkedQuietly(otherIds);

    const byAccount = new Map(pulled.map((p) => [p.accountId, p]));
    const results: AccountSyncResult[] = [];
    for (const connection of linked) {
      results.push(await this.importAccount(connection, byAccount.get(connection.account_id)!, start, heldThrough.get(connection.account_id) ?? null));
    }
    // A first sync already spends its requests.
    if (!linked.some(isFirstSync)) await this.backfill(new SimpleFinAdapter(this.client(accessUrl, "backfill")), results, today, warnings);
    return { accounts: results, window: { from: start, to: today }, ...(warnings.size > 0 ? { warnings: [...warnings] } : {}) };
  }

  /** Fetches the next older window for the accounts whose history reaches least far back, up to the per-sync budget and the room left. */
  private async backfill(adapter: SimpleFinAdapter, results: AccountSyncResult[], today: string, warnings: Set<string>): Promise<void> {
    const budget = Math.min(SIMPLEFIN_BACKFILL_REQUESTS_PER_SYNC, (await this.usage.getUsage(this.now())).room);
    let candidates = await this.backfillCandidates(results, today);
    let warned = false;
    // A warning holds Sync now for a day (#2441), so the history waits too.
    for (let i = 0; i < budget && candidates.length > 0 && !warned; i++) {
      const end = candidates.map((c) => c.frontier).reduce((a, b) => (a > b ? a : b));
      const start = addUtcDays(end, -MAX_REQUEST_DAYS);
      const group = candidates.filter((c) => c.frontier === end);
      let pulled: AccountPullResult[];
      try {
        const pull = await adapter.pullTransactions({
          accounts: group.map(({ connection: c }) => ({
            accountId: c.account_id,
            externalAccountId: c.external_account_id,
            externalConnectionId: c.external_connection_id,
          })),
          fromDate: start,
          toDate: addUtcDays(end, -1),
        });
        pulled = pull.accounts;
        pull.warnings?.forEach((w) => warnings.add(w));
        warned = (pull.warnings?.length ?? 0) > 0;
      } catch (err) {
        // The day's sync already landed; the window is asked again tomorrow.
        console.error("SimpleFIN backfill failed:", err instanceof Error ? err.name : typeof err);
        return;
      }
      for (const candidate of group) {
        const done = await this.backfillAccount(candidate, pulled, { start, end }, results);
        if (done) candidates = candidates.filter((c) => c !== candidate);
      }
    }
  }

  /** Imports one account's window as history and moves its frontier; true when it takes no more windows today. */
  private async backfillAccount(
    candidate: BackfillCandidate,
    pulled: AccountPullResult[],
    window: { start: string; end: string },
    results: AccountSyncResult[],
  ): Promise<boolean> {
    const { connection, csvFloor } = candidate;
    const pull = pulled.find((p) => p.accountId === connection.account_id);
    if (!pull || pull.error) return true;
    const inWindow = pull.transactions.filter((t) => postedDay(t) >= window.start && postedDay(t) < window.end);
    const { rows } = await this.notYetHeld(connection, inWindow, csvFloor);
    if (rows.length > 0) {
      const imported = await this.balances.keepingBankAnchor(connection.account_id, () =>
        this.transactions.importNormalizedTransactions(connection.account_name, rows),
      );
      if (!imported.success) return true;
      const result = results.find((r) => r.accountId === connection.account_id)!;
      result.backfilled = (result.backfilled ?? 0) + (imported.count ?? 0);
      result.invalid += imported.invalidRecords ?? 0;
    }
    const emptyWindows = rows.length === 0 ? candidate.emptyWindows + 1 : 0;
    // Below the user's CSV the history is theirs; fetching it again would only make twins (#747).
    const complete = emptyWindows >= SIMPLEFIN_HISTORY_END_EMPTY_WINDOWS || (csvFloor !== null && window.start <= csvFloor);
    await this.connections.updateStatus(connection.account_id, {
      history_backfilled_to: window.start,
      history_empty_windows: emptyWindows,
      history_complete: complete ? 1 : 0,
    });
    candidate.frontier = window.start;
    candidate.emptyWindows = emptyWindows;
    return complete;
  }

  /** Accounts the day's sync reached that still may have older history; below a CSV, history is the household's. */
  private async backfillCandidates(results: AccountSyncResult[], today: string): Promise<BackfillCandidate[]> {
    const synced = new Set(results.filter((r) => r.status === "connected").map((r) => r.accountId));
    const ranges = await this.transactions.getHistoryRanges();
    const candidates: BackfillCandidate[] = [];
    for (const connection of await this.linked()) {
      if (connection.history_complete || !synced.has(connection.account_id)) continue;
      // A link made before backfill existed starts below what it already holds.
      const frontier = connection.history_backfilled_to ?? ranges[connection.account_id]?.earliest ?? today;
      const held = await this.transactions.getHeldThrough(connection.account_id);
      if (held !== null && held >= frontier) continue;
      candidates.push({
        connection,
        frontier,
        emptyWindows: connection.history_empty_windows ?? 0,
        csvFloor: await this.transactions.getLatestCsvDateBefore(connection.account_id, frontier),
      });
    }
    return candidates;
  }

  /** Each account's last day its own rows cover, read at this sync rather than saved at link time (#2173). */
  private async heldThrough(linked: BankLiveConnectionListing[]): Promise<Map<number, string | null>> {
    const held = new Map<number, string | null>();
    for (const connection of linked) held.set(connection.account_id, await this.transactions.getHeldThrough(connection.account_id));
    return held;
  }

  /** Rows posted after `heldThrough`, less a purchase made before it whose CSV row fi-fore already holds (#747). */
  private async notYetHeld(
    connection: BankLiveConnectionListing,
    rows: NormalizedImportedTransaction[],
    heldThrough: string | null,
  ): Promise<{ rows: NormalizedImportedTransaction[]; held: number }> {
    if (heldThrough === null) return { rows, held: 0 };
    const after = rows.filter((t) => postedDay(t) > heldThrough);
    const madeBefore = after.filter((t) => t.bookedAt <= heldThrough);
    const twins = await this.transactions.flagCsvTwins(connection.account_name, madeBefore);
    const held = new Set(madeBefore.filter((_, i) => twins[i]));
    return { rows: after.filter((t) => !held.has(t)), held: held.size };
  }

  /** An account SimpleFIN reports a problem with still imports what it returned; the error shows on its row. */
  private async importAccount(
    connection: BankLiveConnectionListing,
    pulled: AccountPullResult,
    fetchedFrom: string,
    heldThrough: string | null,
  ): Promise<AccountSyncResult> {
    // By posted day: a row made before the CSV's last day but posted after was still pending when the CSV was exported.
    const { rows, held } = await this.notYetHeld(connection, pulled.transactions, heldThrough);
    const counts: Pick<AccountSyncResult, "imported" | "categorized" | "filedByAccountDefault" | "uncategorized" | "importedFrom" | "importedTo" | "duplicates" | "matchedCsv" | "invalid" | "pendingCount" | "pendingStale"> =
      { imported: 0, categorized: 0, filedByAccountDefault: 0, uncategorized: 0, duplicates: held, matchedCsv: 0, invalid: 0, ...this.pendingCounts(pulled) };
    if (pulled.externalConnectionId && pulled.externalConnectionId !== connection.external_connection_id) {
      await this.connections.updateStatus(connection.account_id, { external_connection_id: pulled.externalConnectionId });
    }
    if (rows.length > 0) {
      const result = await this.transactions.importNormalizedTransactions(connection.account_name, rows);
      if (!result.success) return this.fail(connection, result.message);
      counts.imported = result.count ?? 0;
      counts.categorized = result.categorizedByRules ?? 0;
      counts.filedByAccountDefault = result.filedByAccountDefault ?? 0;
      counts.uncategorized = result.uncategorized ?? 0;
      counts.importedFrom = result.importedFrom;
      counts.importedTo = result.importedTo;
      counts.duplicates += result.duplicatesFound ?? 0;
      counts.invalid = result.invalidRecords ?? 0;
      counts.matchedCsv = await this.countCsvTwins(connection, rows, result.duplicatesFound ?? 0);
    }

    if (pulled.balance && !pulled.error) {
      await this.recordBalance(connection, pulled.balance, pulled.pendingTotal ?? 0, pulled.pendingCount ?? 0);
    }
    if (pulled.holdings && !pulled.error) await this.recordHoldings(connection, pulled.holdings);

    if (pulled.error) {
      const status = pulled.needsReauth ? "needs_reauth" : "error";
      await this.connections.updateStatus(connection.account_id, {
        sync_status: status,
        last_error: pulled.error,
        last_attempted_at: toDbTimestamp(this.now()),
      });
      return { accountId: connection.account_id, status, ...counts, error: pulled.error };
    }
    await this.connections.updateStatus(connection.account_id, {
      sync_status: "connected",
      last_synced_at: toDbTimestamp(this.now()),
      last_attempted_at: toDbTimestamp(this.now()),
      last_error: null,
      // The backfill continues below the first sync's oldest day.
      ...(isFirstSync(connection) ? { history_backfilled_to: fetchedFrom } : {}),
    });
    return { accountId: connection.account_id, status: "connected", ...counts };
  }

  /** Advisory evidence: failing to keep it must never fail the sync that already imported the rows. */
  private async recordBalance(connection: BankLiveConnectionListing, balance: NonNullable<AccountPullResult["balance"]>, pendingTotal: number, pendingCount: number): Promise<void> {
    try {
      await this.balances.recordSnapshot(connection.account_id, balance.amount, balance.asOf ?? toLocalDateString(this.now()), pendingTotal, pendingCount);
    } catch (err) {
      console.error("SimpleFIN balance snapshot failed:", err instanceof Error ? err.name : typeof err);
    }
  }

  /** Advisory like the balance: a failed write keeps the last positions and never fails the sync. */
  private async recordHoldings(connection: BankLiveConnectionListing, holdings: NonNullable<AccountPullResult["holdings"]>): Promise<void> {
    try {
      await this.holdings.replaceForAccount(connection.account_id, holdings);
    } catch (err) {
      console.error("SimpleFIN holdings update failed:", err instanceof Error ? err.name : typeof err);
    }
  }

  private pendingCounts(pulled: AccountPullResult): Pick<AccountSyncResult, "pendingCount" | "pendingStale"> {
    const pendingCount = pulled.pendingCount ?? 0;
    if (pendingCount === 0 || !pulled.newestPendingAt) return { pendingCount, pendingStale: false };
    const staleBefore = toLocalDateString(new Date(this.now().getTime() - PENDING_STALE_DAYS * DAY_MS));
    return { pendingCount, pendingStale: pulled.newestPendingAt < staleBefore };
  }

  /** CSV twins of this sync's new rows: reported, never resolved, since a pair may be two real purchases (#747) */
  private async countCsvTwins(
    connection: BankLiveConnectionListing,
    rows: NormalizedImportedTransaction[],
    duplicates: number,
  ): Promise<number> {
    const fresh = rows.filter((t) => t.externalId).slice(duplicates);
    return (await this.transactions.findCsvTwins(connection.account_name, fresh)).length;
  }

  /** Each request it sends is counted for the guard, a failed one too (#2441). */
  private client(accessUrl: string, kind: SimpleFinRequestKind): SimpleFinClient {
    return new SimpleFinClient(accessUrl, this.fetchImpl, (outcome) => this.recordRequest(kind, outcome));
  }

  // A count that couldn't be written must not fail the request that was already spent.
  private async recordRequest(kind: SimpleFinRequestKind, outcome: SimpleFinRequestOutcome): Promise<void> {
    try {
      await this.usage.record(kind, outcome, this.now());
    } catch (err) {
      console.error("SimpleFIN request count failed:", err instanceof Error ? err.name : typeof err);
    }
  }

  private insideSyncWindow(linked: BankLiveConnectionListing[]): { lastSyncedAt: string } | null {
    const hours = hoursUntilBatchSync(linked, this.now());
    return hours > 0 ? { lastSyncedAt: newestSuccess(linked) } : null;
  }

  private async linked(): Promise<BankLiveConnectionListing[]> {
    return (await this.connections.getAll()).filter((c) => c.provider === SIMPLEFIN_PROVIDER && !c.account_closed_on);
  }

  private async failAll(linked: BankLiveConnectionListing[], message: string): Promise<SimpleFinSyncResult> {
    const accounts: AccountSyncResult[] = [];
    for (const connection of linked) accounts.push(await this.fail(connection, message));
    return { accounts };
  }

  private async fail(connection: BankLiveConnectionListing, message: string): Promise<AccountSyncResult> {
    await this.connections.updateStatus(connection.account_id, {
      sync_status: "error",
      last_error: message,
      last_attempted_at: toDbTimestamp(this.now()),
    });
    return { accountId: connection.account_id, status: "error", imported: 0, duplicates: 0, matchedCsv: 0, invalid: 0, error: message };
  }
}

/** The earliest day any account needs (local days); one request returns every account. */
function fetchStart(linked: BankLiveConnectionListing[], today: string, heldThrough: Map<number, string | null>): string {
  const earliest = linked
    .map((c) => accountStart(c, today, heldThrough.get(c.account_id) ?? null))
    .reduce((a, b) => (a < b ? a : b));
  return earliest > today ? today : earliest;
}

/** A synced account resumes a little before its last success; a new one reaches as far back as one first sync may. */
function accountStart(connection: BankLiveConnectionListing, today: string, heldThrough: string | null): string {
  const from = isFirstSync(connection)
    ? addUtcDays(today, 1 - SIMPLEFIN_FIRST_SYNC_MAX_REQUESTS * MAX_REQUEST_DAYS)
    : addUtcDays(toLocalDateString(parseDbTimestamp(connection.last_synced_at!)!), -SIMPLEFIN_RESYNC_OVERLAP_DAYS);
  const firstNeeded = heldThrough === null ? null : addUtcDays(heldThrough, 1);
  return firstNeeded && firstNeeded > from ? firstNeeded : from;
}

function postedDay(t: NormalizedImportedTransaction): string {
  return t.postedAt ?? t.bookedAt;
}

function isFirstSync(connection: BankLiveConnectionListing): boolean {
  return !connection.last_synced_at || !parseDbTimestamp(connection.last_synced_at);
}

function addUtcDays(day: string, days: number): string {
  return toUtcDateString(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));
}

/** The most recent sync across a batch, for the "synced X ago" line; an attempt stands in when none has ever succeeded. */
function newestSuccess(linked: BankLiveConnectionListing[]): string {
  const synced = linked.map((c) => c.last_synced_at).filter((at): at is string => at !== null);
  const times = synced.length > 0 ? synced : linked.map((c) => c.last_attempted_at).filter((at): at is string => at !== null);
  return toDbTimestamp(new Date(Math.max(...times.map((at) => parseDbTimestamp(at)!.getTime()))));
}

// Words that read like an account held to grow, not spent: a hint the household confirms, never a decision (#1887).
const INVESTMENT_NAME_HINT = /(?<![a-z])(401\s?\(?k\)?|403\s?\(?b\)?|ira|roth|hsa|brokerage|retirement|pension|annuity|investment|529)(?![a-z])/i;

// SimpleFIN v2 sends no account type; a card's balance is money owed, so it is usually negative.
export function guessAccountType(balance: number | null, ...names: (string | null | undefined)[]): AccountType {
  if (balance !== null && balance < 0) return AccountType.CREDIT;
  return names.some((name) => name && INVESTMENT_NAME_HINT.test(name)) ? AccountType.INVESTMENT : AccountType.CASH;
}

function parseBalance(account: SimpleFinAccount): number | null {
  const balance = Number(account.balance);
  return account.balance === undefined || !Number.isFinite(balance) ? null : balance;
}

/** Only an unambiguous match is suggested, both ways: a name shared on either side leaves the choice to the user. */
function suggestAccounts(
  accounts: SimpleFinAccount[],
  options: SimpleFinMappingOption[],
): Map<string, SimpleFinMappingOption> {
  const key = (name: string) => name.trim().toLowerCase();
  const matches = new Map<string, SimpleFinMappingOption>();
  for (const account of accounts) {
    const named = options.filter((o) => key(o.name) === key(account.name));
    if (named.length === 1) matches.set(account.id, named[0]);
  }
  const claims = [...matches.values()];
  return new Map([...matches].filter(([, option]) => claims.filter((o) => o === option).length === 1));
}
