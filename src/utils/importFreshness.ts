import { parseDbTimestamp } from "./dateUtils";

export interface ImportFreshness {
  label: string;
  cssClass: string;
}

// Tied to the weekly check-in: data older than a week is behind
export const STALE_AFTER_DAYS = 7;

// SimpleFIN syncs daily and a weekend without a CSV import is normal, so a cash account is stale on a fourth quiet day (#1885, #1964).
export const CASH_STALE_AFTER_DAYS = 3;

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** Calendar days from a stored import date to now, in local time; -1 if unparseable or in the future */
export function daysSinceImport(value: string, now: Date = new Date()): number {
  const imported = parseDbTimestamp(value);
  if (!imported || imported.getTime() > now.getTime()) {
    return -1;
  }
  const importedDay = new Date(imported.getFullYear(), imported.getMonth(), imported.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Round, not floor: a day across a DST change is 23 or 25 hours.
  return Math.round((today.getTime() - importedDay.getTime()) / MS_PER_DAY);
}

export function getImportFreshness(
  lastImportedDate: string | null,
  now: Date = new Date(),
): ImportFreshness {
  if (!lastImportedDate) {
    return { label: "Never", cssClass: "freshness-never" };
  }

  const daysSince = daysSinceImport(lastImportedDate, now);
  if (daysSince < 0) {
    return { label: "Unknown", cssClass: "freshness-unknown" };
  }

  if (daysSince <= 7) {
    return { label: `${daysSince}d ago`, cssClass: "freshness-fresh" };
  }

  if (daysSince <= 30) {
    return { label: `${daysSince}d ago`, cssClass: "freshness-stale" };
  }

  return { label: `${daysSince}d ago`, cssClass: "freshness-overdue" };
}
