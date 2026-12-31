import {
  ReconciliationMatch,
  CategoryReconciliationNote,
  PastCharge,
  OccurrenceLink,
} from "../models/Reconciliation";
import { BaseRepository } from "./BaseRepository";
import { monthBounds } from "../utils/dateUtils";

export interface SuggestedMatchLink {
  forecastItemId: number;
  transactionId: number;
  confidence: number;
  forecastMonth: string;
  occurrenceMonth: string;
}

const SUGGESTED_MATCH_NOTE = "Accepted with Accept all suggested";

// A match's occurrence; legacy rows with neither month fall back to their transaction's month.
const MATCH_OCCURRENCE_SQL =
  "COALESCE(rm.occurrence_month, rm.forecast_month, (SELECT substr(t2.date, 1, 7) FROM transactions t2 WHERE t2.id = rm.transaction_id))";

export class ReconciliationRepository extends BaseRepository {
  /** Create a new match between a forecast item and a transaction */
  async createMatch(
    forecastItemId: number,
    transactionId: number,
    matchType: "manual" | "suggested",
    matchConfidence?: number,
    notes?: string,
    forecastMonth?: string,
    occurrenceMonth?: string,
  ): Promise<ReconciliationMatch> {
    const sql = `
      INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, match_confidence, notes, forecast_month, occurrence_month)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING *;
    `;

    const rows = await this.allAsync<ReconciliationMatch>(sql, [
      forecastItemId,
      transactionId,
      matchType,
      matchConfidence || null,
      notes || null,
      forecastMonth || null,
      occurrenceMonth || null,
    ]);

    return rows[0];
  }

  /** Get a match by ID */
  async getMatchById(id: number): Promise<ReconciliationMatch | null> {
    const sql = `SELECT * FROM reconciliation_matches WHERE id = ?;`;
    const rows = await this.allAsync<ReconciliationMatch>(sql, [id]);
    return rows.length > 0 ? rows[0] : null;
  }

  /** Get all matches for a specific forecast item */
  async getMatchesByForecastItem(
    forecastItemId: number
  ): Promise<ReconciliationMatch[]> {
    const sql = `
      SELECT * FROM reconciliation_matches 
      WHERE forecast_item_id = ?
      ORDER BY created_at DESC;
    `;
    return await this.allAsync<ReconciliationMatch>(sql, [forecastItemId]);
  }

  /** Get all matches for a specific transaction */
  async getMatchesByTransaction(
    transactionId: number
  ): Promise<ReconciliationMatch[]> {
    const sql = `
      SELECT * FROM reconciliation_matches 
      WHERE transaction_id = ?
      ORDER BY created_at DESC;
    `;
    return await this.allAsync<ReconciliationMatch>(sql, [transactionId]);
  }

  // A month's matches by forecast_month; legacy rows without one fall back to the transaction's month.
  async getMatchesByMonth(month: string): Promise<ReconciliationMatch[]> {
    const sql = `
      SELECT rm.* 
      FROM reconciliation_matches rm
      JOIN transactions t ON rm.transaction_id = t.id
      WHERE rm.forecast_month = ? OR (rm.forecast_month IS NULL AND t.date >= ? AND t.date < ?)
      ORDER BY t.date DESC;
    `;
    return await this.allAsync<ReconciliationMatch>(sql, [month, ...monthBounds(month)]);
  }

  /** Matches on this month's transactions that belong to another month's forecast */
  async getMatchesToOtherMonthsForTransactionsIn(month: string): Promise<ReconciliationMatch[]> {
    const sql = `
      SELECT rm.*
      FROM reconciliation_matches rm
      JOIN transactions t ON rm.transaction_id = t.id
      WHERE t.date >= ? AND t.date < ? AND rm.forecast_month IS NOT NULL AND rm.forecast_month != ?
      ORDER BY rm.id;
    `;
    return await this.allAsync<ReconciliationMatch>(sql, [...monthBounds(month), month]);
  }

  /** The transactions on one occurrence of a forecast, other than the one being linked */
  async getOccurrenceLinks(
    forecastItemId: number,
    occurrenceMonth: string,
    excludeTransactionId: number,
  ): Promise<OccurrenceLink[]> {
    return this.allAsync<OccurrenceLink>(
      `SELECT t.id AS transactionId, t.description, t.date, t.amount
       FROM reconciliation_matches rm
       JOIN transactions t ON t.id = rm.transaction_id
       WHERE rm.forecast_item_id = ? AND ${MATCH_OCCURRENCE_SQL} = ? AND rm.transaction_id != ?
       ORDER BY t.date, t.id;`,
      [forecastItemId, occurrenceMonth, excludeTransactionId],
    );
  }

  /** Delete a match */
  async deleteMatch(id: number): Promise<void> {
    const sql = `DELETE FROM reconciliation_matches WHERE id = ?;`;
    await this.runAsync(sql, [id]);
  }

  // One DB transaction: no UNIQUE(transaction_id) backs this (migration 045), so concurrent moves must not interleave.
  async replaceMatchesForTransaction(
    forecastItemId: number,
    transactionId: number,
    matchType: "manual" | "suggested" = "manual",
    matchConfidence?: number,
    notes?: string,
    forecastMonth?: string,
    occurrenceMonth?: string,
    replaceOccurrence = false,
  ): Promise<ReconciliationMatch> {
    const fields = [
      matchType,
      matchConfidence || null,
      notes || null,
      forecastMonth || null,
      occurrenceMonth || null,
    ];
    return this.db.executeTransaction(async (db) => {
      const [updated] = await db.allAsync<ReconciliationMatch>(
        `UPDATE reconciliation_matches
         SET match_type = ?, match_confidence = COALESCE(?, match_confidence), notes = COALESCE(?, notes),
             forecast_month = COALESCE(?, forecast_month), occurrence_month = COALESCE(?, occurrence_month), updated_at = CURRENT_TIMESTAMP
         WHERE id = (SELECT id FROM reconciliation_matches WHERE transaction_id = ? AND forecast_item_id = ? LIMIT 1)
         RETURNING *;`,
        [...fields, transactionId, forecastItemId],
      );
      const match =
        updated ??
        (await this.createMatch(forecastItemId, transactionId, matchType, matchConfidence, notes, forecastMonth, occurrenceMonth));
      await db.runAsync(
        `DELETE FROM reconciliation_matches WHERE transaction_id = ? AND id != ?;`,
        [transactionId, match.id],
      );
      if (replaceOccurrence) {
        await db.runAsync(
          `DELETE FROM reconciliation_matches AS rm WHERE forecast_item_id = ? AND id != ? AND ${MATCH_OCCURRENCE_SQL} = ?;`,
          [forecastItemId, match.id, match.occurrence_month ?? match.forecast_month ?? null],
        );
      }
      return match;
    });
  }

  /** Accept all (#506): one DB transaction, skipping a pair whose transaction or occurrence got matched meanwhile */
  async createSuggestedMatches(links: SuggestedMatchLink[]): Promise<number[]> {
    return this.db.executeTransaction(async (db) => {
      const ids: number[] = [];
      for (const link of links) {
        const [row] = await db.allAsync<{ id: number }>(
          `INSERT INTO reconciliation_matches
             (forecast_item_id, transaction_id, match_type, match_confidence, notes, forecast_month, occurrence_month)
           SELECT ?, ?, 'suggested', ?, ?, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM reconciliation_matches WHERE transaction_id = ?)
             AND NOT EXISTS (SELECT 1 FROM reconciliation_matches
                             WHERE forecast_item_id = ? AND COALESCE(occurrence_month, forecast_month) = ?)
           RETURNING id;`,
          [
            link.forecastItemId,
            link.transactionId,
            link.confidence,
            SUGGESTED_MATCH_NOTE,
            link.forecastMonth,
            link.occurrenceMonth,
            link.transactionId,
            link.forecastItemId,
            link.occurrenceMonth,
          ],
        );
        if (row) ids.push(row.id);
      }
      return ids;
    });
  }

  /** Undo of Accept all: a match since re-confirmed by hand is no longer 'suggested' and stays */
  async deleteSuggestedMatches(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    return this.runAsync(
      `DELETE FROM reconciliation_matches WHERE match_type = 'suggested' AND id IN (${ids.map(() => "?").join(", ")});`,
      ids,
    );
  }

  /** Update match notes */
  async updateMatchNotes(id: number, notes: string): Promise<void> {
    const sql = `
      UPDATE reconciliation_matches 
      SET notes = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?;
    `;
    await this.runAsync(sql, [notes, id]);
  }

  /** Check if a forecast item is already matched */
  async isForecastItemMatched(forecastItemId: number): Promise<boolean> {
    const sql = `
      SELECT COUNT(*) as count 
      FROM reconciliation_matches 
      WHERE forecast_item_id = ?;
    `;
    const rows = await this.allAsync<{ count: number }>(sql, [forecastItemId]);
    return rows[0].count > 0;
  }

  /** Check if a transaction is already matched */
  async isTransactionMatched(transactionId: number): Promise<boolean> {
    const sql = `
      SELECT COUNT(*) as count 
      FROM reconciliation_matches 
      WHERE transaction_id = ?;
    `;
    const rows = await this.allAsync<{ count: number }>(sql, [transactionId]);
    return rows[0].count > 0;
  }

  /** Get all matched forecast IDs for a month */
  async getMatchedForecastIds(month: string): Promise<number[]> {
    const sql = `
      SELECT DISTINCT rm.forecast_item_id
      FROM reconciliation_matches rm
      JOIN transactions t ON rm.transaction_id = t.id
      WHERE t.date >= ? AND t.date < ?;
    `;
    const rows = await this.allAsync<{ forecast_item_id: number }>(sql, monthBounds(month));
    return rows.map((row) => row.forecast_item_id);
  }

  async getPastMatchedCharges(
    forecastIds: number[],
    beforeMonth: string,
    perForecast: number,
  ): Promise<Map<number, PastCharge[]>> {
    if (forecastIds.length === 0) return new Map();
    const rows = await this.allAsync<PastCharge & { forecast_item_id: number }>(
      `SELECT forecast_item_id, date, description, amount FROM (
         SELECT rm.forecast_item_id, t.date, t.description, t.amount,
                ROW_NUMBER() OVER (PARTITION BY rm.forecast_item_id ORDER BY t.date DESC, t.id DESC) AS position
         FROM reconciliation_matches rm
         JOIN transactions t ON rm.transaction_id = t.id
         WHERE rm.forecast_item_id IN (${forecastIds.map(() => "?").join(", ")}) AND t.date < ?
       ) WHERE position <= ?
       ORDER BY forecast_item_id, position;`,
      [...forecastIds, `${beforeMonth}-01`, perForecast],
    );
    const charges = new Map<number, PastCharge[]>();
    for (const { forecast_item_id, ...charge } of rows) {
      const id = Number(forecast_item_id);
      charges.set(id, [...(charges.get(id) ?? []), charge]);
    }
    return charges;
  }

  /** Get all matched transaction IDs for a month */
  async getMatchedTransactionIds(month: string): Promise<number[]> {
    const sql = `
      SELECT DISTINCT rm.transaction_id
      FROM reconciliation_matches rm
      JOIN transactions t ON rm.transaction_id = t.id
      WHERE t.date >= ? AND t.date < ?;
    `;
    const rows = await this.allAsync<{ transaction_id: number }>(sql, monthBounds(month));
    return rows.map((row) => row.transaction_id);
  }

  /** Get category reconciliation note for a specific month and category */
  async getCategoryNote(
    month: string,
    category: string
  ): Promise<CategoryReconciliationNote | null> {
    const sql = `
      SELECT * FROM category_reconciliation_notes
      WHERE month = ? AND category = ?;
    `;
    const rows = await this.allAsync<CategoryReconciliationNote>(sql, [
      month,
      category,
    ]);
    return rows.length > 0 ? rows[0] : null;
  }

  /** Get all category reconciliation notes for a specific month */
  async getCategoryNotesByMonth(
    month: string
  ): Promise<CategoryReconciliationNote[]> {
    const sql = `
      SELECT * FROM category_reconciliation_notes
      WHERE month = ?
      ORDER BY category ASC;
    `;
    return await this.allAsync<CategoryReconciliationNote>(sql, [month]);
  }

  /** Create or update a category reconciliation note */
  async upsertCategoryNote(
    month: string,
    category: string,
    notes: string
  ): Promise<CategoryReconciliationNote> {
    const sql = `
      INSERT INTO category_reconciliation_notes (month, category, notes, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT (month, category)
      DO UPDATE SET
        notes = EXCLUDED.notes,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *;
    `;

    const rows = await this.allAsync<CategoryReconciliationNote>(sql, [
      month,
      category,
      notes,
    ]);

    return rows[0];
  }

  /** Delete a category reconciliation note */
  async deleteCategoryNote(month: string, category: string): Promise<void> {
    const sql = `
      DELETE FROM category_reconciliation_notes
      WHERE month = ? AND category = ?;
    `;
    await this.runAsync(sql, [month, category]);
  }
}
