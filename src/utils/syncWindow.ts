import { parseDbTimestamp } from "./dateUtils";

/** Lets an evening and the next morning both sync (#2433); 3 syncs a day stay well under Bridge's ≤24 requests/day (beta-bridge.simplefin.org/info/developers › Limits). */
export const SIMPLEFIN_AUTO_SYNC_AFTER_HOURS = 8;

export const SYNC_CADENCE_WORDS = `every ${SIMPLEFIN_AUTO_SYNC_AFTER_HOURS} hours`;

const HOUR_MS = 60 * 60 * 1000;

/** fi-fore's own limit, not Bridge's: whole hours rounded up so the UI never promises "now"; 0, or an unreadable time, means sync. */
export function hoursUntilNextSync(lastSyncedAt: string | null, now: Date = new Date()): number {
  const synced = lastSyncedAt ? parseDbTimestamp(lastSyncedAt) : null;
  if (!synced) return 0;
  const remaining = synced.getTime() + SIMPLEFIN_AUTO_SYNC_AFTER_HOURS * HOUR_MS - now.getTime();
  return remaining <= 0 ? 0 : Math.ceil(remaining / HOUR_MS);
}

export interface SyncTimes {
  last_synced_at: string | null;
  last_attempted_at: string | null;
}

/** One /accounts call returns every account, so a batch runs once any may; each waits from its newest attempt so a failing one doesn't sync every launch. */
export function hoursUntilBatchSync(links: SyncTimes[], now: Date = new Date()): number {
  return Math.min(...links.map((link) => hoursUntilNextSync(newestAttempt(link), now)));
}

/** A success writes both columns at once, so the later of the two is the last time fi-fore asked. */
export function newestAttempt({ last_synced_at, last_attempted_at }: SyncTimes): string | null {
  const times = [last_synced_at, last_attempted_at].filter((at): at is string => !!at);
  // An unreadable time stays the answer so hoursUntilNextSync syncs rather than skipping forever.
  return times.find((at) => !parseDbTimestamp(at)) ?? times.sort().pop() ?? null;
}
