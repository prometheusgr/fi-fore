import { AccountType } from "../models/Account";
import { BalanceCheck, LatestBankBalance } from "../models/BankBalance";
import type { CashBankGap, PendingSpendLine } from "../models/CashStatusBreakdown";
import { AccountRepository } from "../repositories/AccountRepository";
import { BankBalanceSnapshotRepository, type OpeningAnchor } from "../repositories/BankBalanceSnapshotRepository";
import { compareBalances } from "../utils/balanceCheck";
import { getMonthEndDate, getMonthStartDate, toLocalDateString } from "../utils/dateUtils";
import type { MonthEndBalanceGap } from "../models/MonthReview";
import { withKeyedLock } from "../utils/keyedLock";

const DAY_MS = 24 * 60 * 60 * 1000;

/** SimpleFIN syncs about daily, so a balance recorded two days ago means a sync was missed. */
export const BALANCE_STALE_AFTER_DAYS = 2;

/** Under a dollar is rounding or interest pennies, not a missing transaction; Cash Status names only a gap past it (#1886). */
export const CASH_GAP_TOLERANCE = 1;

/** A charge pending at the bank's reading is dated within the 30 days through it and posts within 30 after (SimpleFIN's re-sync overlap) (#2082). */
export const PENDING_AT_ANCHOR_DAYS = 30;

const roundCents = (amount: number) => Math.round(amount * 100) / 100;

// Advisory, like the snapshot itself: a failed re-anchor never fails the backfill that imported the rows.
const logReanchorFailure = (err: unknown): null => {
  console.error("Bank opening re-anchor failed:", err instanceof Error ? err.name : typeof err);
  return null;
};

// At most `limit`, and nothing when the signs differ: pending can only land, or clear, toward zero.
const upTo = (amount: number, limit: number) => (Math.sign(amount) === Math.sign(limit) ? Math.sign(limit) * Math.min(Math.abs(amount), Math.abs(limit)) : 0);

const daysBetween = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;

/** Records what the bank reports and checks it against fi-fore's balance; never writes to the ledger or statement balances. */
export class BankBalanceService {
  constructor(
    private snapshots: BankBalanceSnapshotRepository,
    private accounts: AccountRepository,
    private now: () => Date = () => new Date(),
  ) {}

  /** Stored as the bank sent it: the ledger sums signed amounts, so a card's owed balance is negative on both sides. */
  async recordSnapshot(accountId: number, balance: number, balanceDate: string, pendingTotal = 0, pendingCount = 0): Promise<void> {
    if (!Number.isFinite(balance)) return;
    return this.exclusive(async () => {
      const opening = (await this.snapshots.hasOpening(accountId)) ? null : await this.deriveOpening(accountId, balance, balanceDate, pendingTotal);
      await this.snapshots.upsert(accountId, balanceDate, balance, toLocalDateString(this.now()), opening, pendingTotal, pendingCount);
      await this.settleHistory(accountId).catch(logReanchorFailure);
    });
  }

  /** Deleting an account's last statement balance leaves the bank's latest report as its anchor; without an opening the check would read the whole opening as a gap (#1968). */
  async anchorWithoutStatement(accountId: number): Promise<void> {
    return this.exclusive(() => this.anchorOnLatest(accountId));
  }

  private async anchorOnLatest(accountId: number): Promise<void> {
    if (await this.snapshots.hasOpening(accountId)) return this.settleHistory(accountId);
    const latest = (await this.snapshots.getLatestPerAccount()).find((row) => row.account_id === accountId);
    if (!latest) return;
    const { ledger, latest_statement_date } = await this.ledgerAsOf(accountId, latest.balance_date, latest.recorded_at);
    if (latest_statement_date === undefined)
      await this.snapshots.setOpening(latest.snapshot_id, roundCents(latest.balance - latest.pending_total - ledger), latest.pending_total);
  }

  /** Older history was already in the bank's balance, so what it adds through the anchor's day moves the opening, never the account's balance (#1971). */
  async keepingBankAnchor<T>(accountId: number, addHistory: () => Promise<T>): Promise<T> {
    return this.exclusive(() => this.keepingAnchors([accountId], addHistory));
  }

  /** The same rule for a CSV import, whose rows can land on any bank-anchored account (#1989). */
  async keepingBankAnchors<T>(addHistory: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const ids = await this.snapshots.getOpeningAccountIds().catch(logReanchorFailure);
      return this.keepingAnchors(ids ?? [], addHistory);
    });
  }

  /** What each linked cash account's latest balance counts but the posted ledger leaves out (#1889). */
  async getPendingOnCashAccounts(): Promise<PendingSpendLine[]> {
    return (await this.snapshots.getLatestPerAccount())
      .filter((latest) => latest.account_type === AccountType.CASH && latest.pending_total !== 0)
      .map((latest) => ({ accountName: latest.account_name, amount: latest.pending_total, count: latest.pending_count }))
      .sort((a, b) => a.accountName.localeCompare(b.accountName));
  }

  /** A check per account the bank has reported a balance for. */
  async getChecks(): Promise<Record<number, BalanceCheck>> {
    const checks: Record<number, BalanceCheck> = {};
    for (const latest of await this.snapshots.getLatestPerAccount()) {
      const { expected, anchoredByBank } = await this.expectedBalance(latest);
      const { status, difference } = compareBalances(latest.balance, expected);
      const startsHere = anchoredByBank && latest.is_first;
      checks[latest.account_id] = {
        status: status === "matches" && startsHere ? "baseline" : status,
        difference,
        bankBalance: latest.balance,
        isCredit: latest.account_type === AccountType.CREDIT,
        balanceDate: latest.balance_date,
        staleDays: this.staleDays(latest.balance_date, latest.recorded_on),
        startingBalance: status === "matches" && startsHere ? latest.opening_balance : null,
      };
    }
    return checks;
  }

  /** Linked cash accounts whose bank balance and fi-fore's differ past CASH_GAP_TOLERANCE once pending is counted, largest unexplained gap first (#1886). */
  async getCashGaps(): Promise<CashBankGap[]> {
    const cash = (await this.snapshots.getLatestPerAccount()).filter((latest) => latest.account_type === AccountType.CASH && latest.linked);
    const compared = await Promise.all(cash.map(async (latest) => ({ latest, ...(await this.expectedBalance(latest)) })));
    return compared
      .filter(({ latest, statementDate, anchoredByBank }) => (statementDate ? statementDate <= latest.balance_date : anchoredByBank))
      .map(({ latest, expected }) => cashGap(latest, expected))
      .filter((gap) => gap.unexplained > CASH_GAP_TOLERANCE)
      .sort((a, b) => b.unexplained - a.unexplained || a.accountName.localeCompare(b.accountName));
  }

  /** Accounts whose balance on the bank's last day in the month differs from fi-fore's by more than CASH_GAP_TOLERANCE: a warning in the month in review (#2631). */
  async getMonthEndGaps(month: string): Promise<MonthEndBalanceGap[]> {
    const snapshots = await this.snapshots.getLatestPerAccountWithin(getMonthStartDate(month), getMonthEndDate(month));
    const compared = await Promise.all(snapshots.map(async (snapshot) => ({ snapshot, ...(await this.expectedBalance(snapshot, true)) })));
    return compared
      .filter(({ statementDate, anchoredByBank }) => statementDate !== undefined || anchoredByBank)
      .map(({ snapshot, expected }) => ({ snapshot, ...compareBalances(snapshot.balance, expected) }))
      .filter(({ difference }) => difference > CASH_GAP_TOLERANCE)
      .map(({ snapshot, difference, status }) => ({ accountName: snapshot.account_name, difference, bankLower: status === "bank_lower", balanceDate: snapshot.balance_date }))
      .sort((a, b) => b.difference - a.difference || a.accountName.localeCompare(b.accountName));
  }

  /** What the bank should show: the posted ledger as of its day, its pending rows, and the opening it gave when no statement anchors the account. */
  private async expectedBalance(latest: LatestBankBalance, atBalanceDay = false): Promise<{ expected: number; anchoredByBank: boolean; statementDate?: string }> {
    const { ledger, latest_statement_date } = await this.ledgerAsOf(latest.account_id, latest.balance_date, latest.recorded_at, atBalanceDay);
    const anchoredByBank = latest_statement_date === undefined && latest.opening_balance !== null;
    // fi-fore takes an investment account's value from its bank, so the bank can't disagree with it (#2420).
    if (anchoredByBank && latest.account_type === AccountType.INVESTMENT) return { expected: latest.balance, anchoredByBank };
    const expected = ledger + latest.pending_total + (anchoredByBank ? latest.opening_balance! : 0);
    return { expected, anchoredByBank, statementDate: latest_statement_date };
  }

  /** Only without a statement balance; one anchors the account itself. */
  private async deriveOpening(accountId: number, bankBalance: number, balanceDate: string, pendingTotal: number): Promise<number | null> {
    const { ledger, latest_statement_date } = await this.ledgerAsOf(accountId, balanceDate);
    return latest_statement_date === undefined ? roundCents(bankBalance - pendingTotal - ledger) : null;
  }

  private async keepingAnchors<T>(accountIds: number[], addHistory: () => Promise<T>): Promise<T> {
    const marked = await Promise.all(accountIds.map((id) => this.markHistoryBaseline(id).then(() => id).catch(logReanchorFailure)));
    const added = await addHistory();
    for (const id of marked) if (id !== null) await this.settleHistory(id).catch(logReanchorFailure);
    return added;
  }

  // One at a time per household: a sync settling or deriving an opening while an import's rows land would leave the opening stale (#2083).
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    return withKeyedLock(this.snapshots.lockScope(), run);
  }

  /** Records the ledger the opening is aligned to before history lands; an unsettled earlier baseline stays, so a later settle covers both. */
  private async markHistoryBaseline(accountId: number): Promise<void> {
    const anchor = await this.snapshots.getOpeningAnchor(accountId);
    if (!anchor || anchor.history_baseline !== null) return;
    const [ledger, windowLedger] = await Promise.all([
      this.accounts.sumTransactionsThrough(accountId, anchor.balance_date),
      this.pendingWindowLedger(accountId, anchor),
    ]);
    await this.snapshots.markHistoryBaseline(anchor.id, ledger, windowLedger);
  }

  /** Moves the opening by the history added since its baseline, less its own pending landing, unless a statement balance anchors the account: then it waits for the statement to go. */
  private async settleHistory(accountId: number): Promise<void> {
    const anchor = await this.snapshots.getOpeningAnchor(accountId);
    if (!anchor || anchor.history_baseline === null) return;
    const { latest_statement_date } = await this.accounts.getBalanceWithDiscrepancy(accountId);
    if (latest_statement_date !== undefined) return;
    const added = roundCents((await this.accounts.sumTransactionsThrough(accountId, anchor.balance_date)) - anchor.history_baseline);
    const landed = await this.landedPendingSince(accountId, anchor);
    await this.snapshots.settleOpening(anchor.id, roundCents(anchor.opening_balance - added + landed));
  }

  // A baseline marked before #2082 has no window: it settles as it always did.
  private async landedPendingSince(accountId: number, anchor: OpeningAnchor): Promise<number> {
    if (anchor.history_window_baseline === null) return 0;
    const [windowLedger, arrived] = await Promise.all([this.pendingWindowLedger(accountId, anchor), this.pendingWindowLedger(accountId, anchor, anchor.created_at)]);
    const added = roundCents(windowLedger - anchor.history_window_baseline);
    return upTo(added, this.pendingAwaited(anchor, roundCents(arrived - added)));
  }

  // The opening's pending that rows arriving before this import have not landed, bounded by what the bank still calls pending; past the window it posted.
  private pendingAwaited(anchor: OpeningAnchor, arrivedBefore: number): number {
    if (daysBetween(anchor.balance_date, toLocalDateString(this.now())) > PENDING_AT_ANCHOR_DAYS) return 0;
    return upTo(roundCents(anchor.opening_pending - upTo(arrivedBefore, anchor.opening_pending)), anchor.latest_pending_total);
  }

  // Only rows of the pending's sign can be it landing; a refund beside a landed charge still moves the opening.
  private pendingWindowLedger(accountId: number, anchor: OpeningAnchor, createdAfter?: string): Promise<number> {
    return this.accounts.sumSignedTransactionsInDaysThrough(accountId, anchor.balance_date, PENDING_AT_ANCHOR_DAYS, Math.sign(anchor.opening_pending), createdAfter);
  }

  /** Rows keep a day, not SimpleFIN's balance-date moment: rows dated on that day imported after the balance was recorded are out too (#1972). */
  private async ledgerAsOf(accountId: number, balanceDate: string, recordedAt?: string, atBalanceDay = false): Promise<{ ledger: number; latest_statement_date?: string }> {
    const { calculated_balance, latest_statement_date } = await this.accounts.getBalanceWithDiscrepancy(accountId);
    // atBalanceDay keeps the cutoff at the bank's day: a newer statement's balance less the rows after that day.
    const statementIsLater = !atBalanceDay && latest_statement_date !== undefined && latest_statement_date > balanceDate;
    const cutoff = statementIsLater ? latest_statement_date : balanceDate;
    const later =
      recordedAt !== undefined && !statementIsLater
        ? await this.accounts.sumTransactionsAfterBalance(accountId, cutoff, recordedAt)
        : await this.accounts.sumTransactionsAfter(accountId, cutoff);
    return { ledger: calculated_balance - later, latest_statement_date };
  }

  /** Old when the bank dated it before the sync that fetched it, or when no sync has refreshed it for a while. */
  private staleDays(balanceDate: string, recordedOn: string): number | null {
    const today = toLocalDateString(this.now());
    const laggedAtFetch = balanceDate < recordedOn;
    const syncMissed = daysBetween(recordedOn, today) >= BALANCE_STALE_AFTER_DAYS;
    return laggedAtFetch || syncMissed ? Math.max(daysBetween(balanceDate, today), 0) : null;
  }
}

function cashGap(latest: LatestBankBalance, expected: number): CashBankGap {
  return {
    accountId: latest.account_id,
    accountName: latest.account_name,
    fiFore: roundCents(expected - latest.pending_total),
    bank: latest.balance,
    pending: latest.pending_total,
    unexplained: Math.abs(roundCents(latest.balance - expected)),
  };
}
