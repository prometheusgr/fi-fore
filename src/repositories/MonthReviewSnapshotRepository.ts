import { BaseRepository } from "./BaseRepository";
import type { ReviewSnapshot, StoredReviewSnapshot } from "../models/ReviewChanges";

interface SnapshotRow {
  month: string;
  snapshot: string;
  taken_at: string;
  previous: string | null;
  previous_taken_at: string | null;
}

/** A month in review's kept versions (#2633): the latest, and the one it replaced */
export class MonthReviewSnapshotRepository extends BaseRepository {
  async get(month: string): Promise<(StoredReviewSnapshot & { stored: string }) | null> {
    const row = await this.getAsync<SnapshotRow>(`SELECT * FROM month_review_snapshots WHERE month = ?;`, [month]);
    if (!row) return null;
    return {
      month: row.month,
      snapshot: JSON.parse(row.snapshot) as ReviewSnapshot,
      takenAt: row.taken_at,
      previous: row.previous === null ? null : (JSON.parse(row.previous) as ReviewSnapshot),
      previousTakenAt: row.previous_taken_at,
      stored: row.snapshot,
    };
  }

  async has(month: string): Promise<boolean> {
    return (await this.getAsync(`SELECT 1 FROM month_review_snapshots WHERE month = ?;`, [month])) !== null;
  }

  // A second request keeping the same month's first version changes nothing.
  async keepFirst(month: string, snapshot: ReviewSnapshot): Promise<void> {
    await this.runAsync(`INSERT OR IGNORE INTO month_review_snapshots (month, snapshot) VALUES (?, ?);`, [month, JSON.stringify(snapshot)]);
  }

  // Only over the version that was read, so of two requests that saw it, one replaces it; false for the other.
  async replace(month: string, stored: string, snapshot: ReviewSnapshot): Promise<boolean> {
    const changed = await this.runAsync(
      `UPDATE month_review_snapshots
       SET previous = snapshot, previous_taken_at = taken_at, snapshot = ?, taken_at = CURRENT_TIMESTAMP
       WHERE month = ? AND snapshot = ?;`,
      [JSON.stringify(snapshot), month, stored],
    );
    return changed > 0;
  }
}
