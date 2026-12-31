import { BaseRepository } from "./BaseRepository";
import type { DatabaseManager } from "../database/DatabaseManager";
import { ConflictError } from "../errors/AppError";

export interface ImportBatch {
  id: number;
}

export interface ImportUndoResult {
  removed: number;
  kept: number;
}

// Anything the user did to a row after the import: an edit, a review, a label, a match, a pairing of their own.
const TOUCHED_SQL = `NOT (
  t.date IS r.date AND t.description IS r.description AND t.amount IS r.amount
  AND t.category IS r.category AND t.account_id IS r.account_id AND t.category_source IS NOT 'user'
  AND COALESCE(t.reviewed, 0) = 0 AND t.rule_category_override_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM transaction_labels l WHERE l.transaction_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM transaction_label_sets s WHERE s.transaction_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM reconciliation_matches m WHERE m.transaction_id = t.id AND m.match_type != 'suggested')
  AND (t.transfer_id IS NULL OR EXISTS (SELECT 1 FROM transfers x WHERE x.id = t.transfer_id AND x.auto_paired = 1))
)`;

/** Records the rows stored after `afterId` as one import batch, inside the caller's DB transaction; null when none landed. */
export async function recordImportBatch(db: DatabaseManager, afterId: number): Promise<number | null> {
  const landed = await db.getAsync<{ n: number }>("SELECT COUNT(*) AS n FROM transactions WHERE id > ?", [afterId]);
  if (Number(landed?.n ?? 0) === 0) return null;
  const batch = await db.getAsync<{ id: number }>("INSERT INTO import_batches DEFAULT VALUES RETURNING id");
  const batchId = Number(batch!.id);
  await db.runAsync(
    `INSERT INTO import_batch_rows (transaction_id, batch_id, date, description, amount, category, account_id)
     SELECT id, ?, date, description, amount, category, account_id FROM transactions WHERE id > ?`,
    [batchId, afterId],
  );
  return batchId;
}

export class ImportBatchRepository extends BaseRepository {
  async getBatch(batchId: number): Promise<ImportBatch | null> {
    return this.getAsync<ImportBatch>("SELECT id FROM import_batches WHERE id = ?", [batchId]);
  }

  /** Moves the other batches' rows into `target`, so one Undo takes them all back (#2476). */
  async mergeInto(target: number, others: number[]): Promise<void> {
    if (others.length === 0) return;
    const marks = others.map(() => "?").join(",");
    await this.db.executeTransaction(async (db) => {
      await db.runAsync(`UPDATE import_batch_rows SET batch_id = ? WHERE batch_id IN (${marks})`, [target, ...others]);
      await db.runAsync(`DELETE FROM import_batches WHERE id IN (${marks})`, others);
    });
  }

  /** Removes the batch's rows nobody touched since, and the transfers the import paired for them; touched rows stay. */
  async removeUntouched(batchId: number): Promise<ImportUndoResult> {
    return this.db.executeTransaction(async (db) => {
      const claimed = await db.runAsync("UPDATE import_batches SET undone_at = CURRENT_TIMESTAMP WHERE id = ? AND undone_at IS NULL", [batchId]);
      if (claimed === 0) throw new ConflictError("This import was already undone.");
      const rows = await db.allAsync<{ id: number; transfer_id: number | null; touched: number }>(
        `SELECT t.id, t.transfer_id, ${TOUCHED_SQL} AS touched
         FROM import_batch_rows r JOIN transactions t ON t.id = r.transaction_id
         WHERE r.batch_id = ?`,
        [batchId],
      );
      const untouched = rows.filter((row) => !row.touched);
      for (const transferId of new Set(untouched.map((row) => row.transfer_id).filter((id): id is number => id !== null))) {
        await db.runAsync("DELETE FROM transfers WHERE id = ?", [transferId]);
      }
      for (const row of untouched) {
        await db.runAsync("DELETE FROM transactions WHERE id = ?", [row.id]);
      }
      return { removed: untouched.length, kept: rows.length - untouched.length };
    });
  }
}
