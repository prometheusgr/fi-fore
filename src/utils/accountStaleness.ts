import { AccountImportStatus, AccountType } from "../models/Account";
import { parseDbTimestamp, toLocalDateString } from "./dateUtils";
import { CASH_STALE_AFTER_DAYS, daysSinceImport, STALE_AFTER_DAYS } from "./importFreshness";

export interface StaleAccount {
  status: AccountImportStatus;
  reason: "reauth" | "never" | "old";
  lastDataDay: string | null;
  // The stored timestamp behind lastDataDay, for rendering its age.
  lastDataAt: string | null;
}

/** When data was last pulled: the later of the last sync and the last import; a quiet account is not stale */
export function lastPulledAt(status: AccountImportStatus, today: Date): string | null {
  const candidates = [status.last_imported_date, status.last_synced_at]
    .filter((value): value is string => Boolean(value))
    .map((value) => ({ value, days: daysSinceImport(value, today) }))
    .filter(({ days }) => days >= 0);
  if (candidates.length === 0) return null;
  return candidates.reduce((a, b) => (b.days < a.days ? b : a)).value;
}

export function staleAccount(status: AccountImportStatus, today: Date): StaleAccount | null {
  if (status.sync_status === "needs_reauth") {
    return { status, reason: "reauth", lastDataDay: null, lastDataAt: null };
  }
  const lastDataAt = lastPulledAt(status, today);
  if (!lastDataAt) return { status, reason: "never", lastDataDay: null, lastDataAt: null };
  const lastDataDay = toLocalDateString(parseDbTimestamp(lastDataAt) as Date);
  const days = daysSinceImport(lastDataDay, today);
  const limit = status.account_type === AccountType.CASH ? CASH_STALE_AFTER_DAYS : STALE_AFTER_DAYS;
  return days > limit ? { status, reason: "old", lastDataDay, lastDataAt } : null;
}
