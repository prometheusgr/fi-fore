import { parseDbTimestamp } from "./dateUtils";

/** A source that updates daily is old after a couple of quiet days; the CSV bands (3/7) would call a 2-day-old bank sync fresh. */
export const MARKET_SYNC_STALE_AFTER_DAYS = 3;

export interface MarketSync {
  lastUpdatedAt: string | null;
  /** The newest attempt failed and no newer update landed. */
  lastFailed: boolean;
  hoursUntilNext: number;
}

export interface MarketSyncAge {
  lastUpdatedAt: string | null;
  stale: boolean;
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export function getMarketSyncAge(sync: MarketSync, now: Date = new Date()): MarketSyncAge {
  // A failure is the warning even without a success to age: that link has never brought data.
  if (!sync.lastUpdatedAt) return { lastUpdatedAt: null, stale: sync.lastFailed };
  const updated = parseDbTimestamp(sync.lastUpdatedAt);
  if (!updated) return { lastUpdatedAt: sync.lastUpdatedAt, stale: false };
  // Calendar days in local time; round, not floor, because a day across a DST change is 23 or 25 hours.
  const updatedDay = new Date(updated.getFullYear(), updated.getMonth(), updated.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today.getTime() - updatedDay.getTime()) / MS_PER_DAY);
  return {
    lastUpdatedAt: sync.lastUpdatedAt,
    stale: sync.lastFailed || days >= MARKET_SYNC_STALE_AFTER_DAYS,
  };
}
