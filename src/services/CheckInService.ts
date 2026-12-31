import { CheckInRepository, ProviderSyncLink } from "../repositories/CheckInRepository";
import { GetMonthlyReconciliationUseCase } from "../application/usecases/GetMonthlyReconciliationUseCase";
import { parseDbTimestamp } from "../utils/dateUtils";
import type { SimpleFinUsageService } from "./SimpleFinUsageService";
import { getMarketSyncAge } from "../utils/marketSyncAge";
import { SIMPLEFIN_PROVIDER } from "../adapters/SimpleFinAdapter";

export interface CheckIn {
  lastReconciledAt: string | null;
  lastImportedAt: string | null;
  newCount: number;
  matchedCount: number;
  attentionCount: number;
  reviewedCount: number;
  // Months the new rows left something to review in, oldest first; Home's Needs you counts each (#2381).
  attentionMonths: string[];
}

/** One bank login in the sidebar's sync box: aged by its oldest account, so one left behind shows. */
export interface BankSync {
  name: string;
  /** The login's open accounts, so two logins sharing a name can be told apart (#2369). */
  accountNames: string[];
  lastSyncedAt: string | null;
  failed: boolean;
  stale: boolean;
  /** An account in the login has not synced yet. */
  pending: boolean;
}

/** Open accounts' bank sync (#744): newest success, a failure with nothing newer, the request guard's wait (0 = may sync now, #2441). */
interface SyncSummary {
  lastSyncedAt: string | null;
  lastSyncFailed: boolean;
  hoursUntilNextSync: number;
}

export interface SyncStatus extends SyncSummary {
  /** Only for a household with no SimpleFIN link: a linked one's age is the sync's (#744). */
  lastImportedAt: string | null;
  banks: BankSync[];
  /** Banks neither behind nor pending, and the oldest of their syncs. */
  currentCount: number;
  currentSyncedAt: string | null;
}

// A longer gap is a re-baseline, not a weekly check-in (#501).
const WINDOW_CLAMP_MONTHS = 2;

const pad = (n: number) => String(n).padStart(2, "0");

// Zoneless UTC, the format CURRENT_TIMESTAMP stores.
function toDbTimestamp(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

interface Action {
  raw: string;
  at: Date;
}

function latest(actions: Action[]): Action | null {
  return actions.reduce<Action | null>(
    (best, a) => (!best || a.at > best.at ? a : best),
    null,
  );
}

function toAction(raw: string | null): Action[] {
  const at = raw ? parseDbTimestamp(raw) : null;
  return at && raw ? [{ raw, at }] : [];
}

// A success writes both stamps at once, a failure only the attempt: an attempt with no success since is the link's newest word.
function isFailing(link: ProviderSyncLink): boolean {
  const attempt = toAction(link.last_attempted_at)[0];
  if (attempt === undefined) return false;
  const success = toAction(link.last_synced_at)[0];
  return success === undefined || success.at < attempt.at;
}

function oldest(actions: Action[]): Action | null {
  return actions.reduce<Action | null>((best, a) => (!best || a.at < best.at ? a : best), null);
}

function toBankSync(links: ProviderSyncLink[], now: Date): BankSync {
  const successes = links.flatMap((l) => toAction(l.last_synced_at));
  const lastSyncedAt = oldest(successes)?.raw ?? null;
  const failed = links.some(isFailing);
  const { stale } = getMarketSyncAge({ lastUpdatedAt: lastSyncedAt, lastFailed: failed, hoursUntilNext: 0 }, now);
  return { name: links[0].bank_name, accountNames: links.map((l) => l.account_name), lastSyncedAt, failed, stale, pending: successes.length < links.length };
}

function groupByBank(links: ProviderSyncLink[], now: Date): BankSync[] {
  const byBank = new Map<string, ProviderSyncLink[]>();
  for (const link of links) byBank.set(link.bank_key, [...(byBank.get(link.bank_key) ?? []), link]);
  return [...byBank.values()].map((group) => toBankSync(group, now)).sort((a, b) => a.name.localeCompare(b.name));
}

function currentOf(banks: BankSync[]): Pick<SyncStatus, "currentCount" | "currentSyncedAt"> {
  const current = banks.filter((bank) => !bank.stale && !bank.pending);
  return { currentCount: current.length, currentSyncedAt: oldest(current.flatMap((bank) => toAction(bank.lastSyncedAt)))?.raw ?? null };
}

// Newest success wins over an older failure; the wait is the request guard's, the one Sync now obeys (#2441).
function summarizeSync(rows: ProviderSyncLink[], heldHours: number): SyncSummary {
  const lastSyncedAt = latest(rows.flatMap((r) => toAction(r.last_synced_at)))?.raw ?? null;
  const lastSyncFailed = rows.some(isFailing);
  const hoursUntilNextSync = rows.length === 0 ? 0 : heldHours;
  return { lastSyncedAt, lastSyncFailed, hoursUntilNextSync };
}

export class CheckInService {
  constructor(
    private checkInRepo: CheckInRepository,
    private monthlyReconciliation: Pick<GetMonthlyReconciliationUseCase, "execute">,
    private simpleFinUsage: SimpleFinUsageService,
  ) {}

  async getCheckIn(): Promise<CheckIn> {
    const actions = await this.getActions();
    const latestAction = latest(actions);

    const latestImportRaw = await this.checkInRepo.getLatestImportAt();
    const result: CheckIn = {
      lastReconciledAt: latestAction ? latestAction.raw : null,
      lastImportedAt: latestImportRaw,
      newCount: 0,
      matchedCount: 0,
      attentionCount: 0,
      reviewedCount: 0,
      attentionMonths: [],
    };

    const latestImport = latestImportRaw
      ? parseDbTimestamp(latestImportRaw)
      : null;
    if (!latestImport) return result;

    const windowStart = this.windowStart(latestImport, actions);
    const imported = await this.checkInRepo.getTransactionsCreatedAfter(
      toDbTimestamp(windowStart),
    );

    const idsByMonth = new Map<string, Set<number>>();
    for (const t of imported) {
      const month = t.date.slice(0, 7);
      if (!idsByMonth.has(month)) idsByMonth.set(month, new Set());
      idsByMonth.get(month)!.add(t.id);
    }

    for (const month of [...idsByMonth.keys()].sort()) {
      const ids = idsByMonth.get(month)!;
      // Same call Needs Review makes, so a count and its section cannot drift.
      const reconciliation = await this.monthlyReconciliation.execute(month);
      const attention = reconciliation.unmatched_transactions.filter((t) =>
        ids.has(t.transaction_id),
      ).length;
      const reviewed = reconciliation.reviewed_transactions.filter((t) =>
        ids.has(t.transaction_id),
      ).length;
      const matched = reconciliation.transactions.filter(
        (t) => ids.has(t.transaction_id) && t.is_matched,
      ).length;

      result.attentionCount += attention;
      result.reviewedCount += reviewed;
      result.matchedCount += matched;
      if (attention > 0) result.attentionMonths.push(month);
    }

    // Derived from the buckets so new = matched + attention + reviewed always holds.
    result.newCount =
      result.matchedCount + result.attentionCount + result.reviewedCount;
    return result;
  }

  /** The sidebar's sync box: no reconciliation, so every page can afford it. */
  async getSyncStatus(): Promise<SyncStatus> {
    const links = await this.checkInRepo.getProviderSyncLinks(SIMPLEFIN_PROVIDER);
    // A linked household's age is the sync's, so its import age is not looked up.
    const lastImportedAt = links.length === 0 ? await this.checkInRepo.getLatestImportAt() : null;
    const now = new Date();
    const banks = groupByBank(links, now);
    const heldHours = links.length === 0 ? 0 : (await this.simpleFinUsage.getUsage(now)).hold?.hours ?? 0;
    return { lastImportedAt, ...summarizeSync(links, heldHours), banks, ...currentOf(banks) };
  }

  private async getActions(): Promise<Action[]> {
    const rows = await this.checkInRepo.getActionTimestamps();
    return rows.flatMap((raw) => {
      const at = parseDbTimestamp(raw);
      return at ? [{ raw, at }] : [];
    });
  }

  // Latest action before the latest import, so acting on new rows doesn't shrink the window.
  private windowStart(latestImport: Date, actions: Action[]): Date {
    // UTC, like the stored timestamps, so the window doesn't depend on the server's zone.
    const clamp = new Date(
      Date.UTC(
        latestImport.getUTCFullYear(),
        latestImport.getUTCMonth() - WINDOW_CLAMP_MONTHS,
        1,
      ),
    );
    const cutoff = latest(actions.filter((a) => a.at < latestImport))?.at;
    return cutoff && cutoff > clamp ? cutoff : clamp;
  }
}
