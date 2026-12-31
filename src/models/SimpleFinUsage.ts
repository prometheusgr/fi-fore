/** Bridge's published ceiling, "24 requests or fewer per day"; fixed, since passing it risks a disabled token (#2441). */
export const SIMPLEFIN_DAILY_REQUEST_LIMIT = 24;

/** The day's sync, a backfill chunk, or the account list Manage accounts reads. */
export type SimpleFinRequestKind = "sync" | "backfill" | "accounts";

/** What came back: the HTTP status, null when no answer arrived, and whether SimpleFIN sent a warning. */
export interface SimpleFinRequestOutcome {
  status: number | null;
  warned: boolean;
}

/** Why Sync now is held, and when it opens (a UTC database timestamp, and whole hours rounded up). */
export interface SimpleFinHold {
  reason: "limit" | "warning";
  until: string;
  hours: number;
}

/** fi-fore's own requests on its token in the last 24 hours, rolling. */
export interface SimpleFinRequestUsage {
  count: number;
  limit: number;
  /** Requests a sync may still spend; 0 while held. */
  room: number;
  /** When the oldest counted request drops out; null with none counted. */
  nextSlotAt: string | null;
  hold: SimpleFinHold | null;
}
