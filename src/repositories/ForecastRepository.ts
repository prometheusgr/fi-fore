import { ForecastItem, ForecastDelay, ForecastCancellation, ForecastInput, ForecastOccurrence, titleOf } from "../models/Forecast";
import { BaseRepository, SqlParam } from "./BaseRepository";
import { SCENARIO_PLAN_END_SQL } from "./ScenarioRepository";
import { INCOME_CATEGORIES_CTE, countsAsIncomeSql } from "../utils/CategoryClassificationUtils";

import { accountTypeOf } from "../models/Account";

// undefined keeps the stored choice of card (#2731).
const chosenFlag = (chosen: boolean | undefined): number | null => (chosen === undefined ? null : chosen ? 1 : 0);
const FORECAST_IS_INCOME = countsAsIncomeSql("c.id", "f.category", "f.amount");

// Delayed or cancelled occurrences matched where they sit: the money happened there (#447, #1062, #1136).
export const PINNED_OCCURRENCES_SQL = `
  SELECT DISTINCT m.forecast_id, m.month, m.occurrence_month
  FROM (
    SELECT rm.forecast_item_id AS forecast_id,
      COALESCE(rm.forecast_month, substr(t.date, 1, 7)) AS month,
      COALESCE(rm.occurrence_month, rm.forecast_month, substr(t.date, 1, 7)) AS occurrence_month
    FROM reconciliation_matches rm
    JOIN transactions t ON t.id = rm.transaction_id
  ) m
  WHERE (
      m.occurrence_month = m.month
      AND (
        EXISTS (
          SELECT 1 FROM forecast_delays d
          WHERE d.forecast_id = m.forecast_id AND d.from_month = m.month
        )
        OR EXISTS (
          SELECT 1 FROM forecast_cancellations c
          WHERE c.forecast_id = m.forecast_id
            AND (c.cancelled_month = m.month OR (c.is_permanent = TRUE AND c.cancelled_month <= m.month))
        )
      )
    )
    OR (
      m.occurrence_month <> m.month
      AND EXISTS (
        SELECT 1 FROM forecast_delays d
        WHERE d.forecast_id = m.forecast_id AND d.from_month = m.occurrence_month AND d.to_month = m.month
      )
      AND EXISTS (
        SELECT 1 FROM forecast_cancellations c
        WHERE c.forecast_id = m.forecast_id
          AND (c.cancelled_month = m.occurrence_month OR (c.is_permanent = TRUE AND c.cancelled_month <= m.occurrence_month))
      )
    )
`;

export type PinnedOccurrence = {
  forecast_id: number;
  month: string;
  occurrence_month: string;
};

export type MatchedAmount = { forecast_id: number; amount: number };

export type MatchedCharge = { date: string; amount: number };

export class ForecastRepository extends BaseRepository {
  /** Confirmed matched transaction amounts, newest first, at most `perForecast` for each forecast */
  async getRecentMatchedAmounts(forecastIds: number[], perForecast: number): Promise<MatchedAmount[]> {
    if (forecastIds.length === 0) return [];
    const placeholders = forecastIds.map(() => "?").join(", ");
    return await this.allAsync<MatchedAmount>(
      `SELECT forecast_id, amount FROM (
         SELECT rm.forecast_item_id AS forecast_id, t.amount AS amount,
           ROW_NUMBER() OVER (
             PARTITION BY rm.forecast_item_id ORDER BY t.date DESC, t.id DESC
           ) AS recency
         FROM reconciliation_matches rm
         JOIN transactions t ON t.id = rm.transaction_id
         WHERE rm.match_type = 'manual' AND rm.forecast_item_id IN (${placeholders})
       )
       WHERE recency <= ?
       ORDER BY forecast_id, recency`,
      [...forecastIds, perForecast],
    );
  }

  async getRecentMatchedCharges(forecastId: number, limit: number): Promise<MatchedCharge[]> {
    return await this.allAsync<MatchedCharge>(
      `SELECT t.date AS date, t.amount AS amount
       FROM reconciliation_matches rm
       JOIN transactions t ON t.id = rm.transaction_id
       WHERE rm.match_type = 'manual' AND rm.forecast_item_id = ?
       ORDER BY t.date DESC, t.id DESC
       LIMIT ?`,
      [forecastId, limit],
    );
  }

  async getFirstMatchedDate(forecastId: number): Promise<string | null> {
    const row = await this.getAsync<{ first: string | null }>(
      `SELECT MIN(t.date) AS first
       FROM reconciliation_matches rm
       JOIN transactions t ON t.id = rm.transaction_id
       WHERE rm.match_type = 'manual' AND rm.forecast_item_id = ?`,
      [forecastId],
    );
    return row?.first ?? null;
  }

  async getTransactionIdsMatchedElsewhere(forecastId: number, transactionIds: number[]): Promise<Set<number>> {
    if (transactionIds.length === 0) return new Set();
    const placeholders = transactionIds.map(() => "?").join(", ");
    const rows = await this.allAsync<{ transaction_id: number }>(
      `SELECT DISTINCT transaction_id FROM reconciliation_matches
       WHERE match_type != 'suggested' AND forecast_item_id != ? AND transaction_id IN (${placeholders})`,
      [forecastId, ...transactionIds],
    );
    return new Set(rows.map((row) => Number(row.transaction_id)));
  }

  /** Get all forecast items */
  async getAll(): Promise<ForecastItem[]> {
    const query = `
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      ORDER BY
        CASE WHEN f.amount > 0 THEN 0 ELSE 1 END,
        f.category ASC
    `;
    return await this.allAsync<ForecastItem>(query);
  }

  /** Categories a live forecast covers from fromMonth on; a category forecast covers its subcategories too */
  async getPlannedCategories(fromMonth: string, accountTypes: string[]): Promise<string[]> {
    if (accountTypes.length === 0) return [];
    const typeSlots = accountTypes.map(() => "?").join(", ");
    const rows = await this.allAsync<{ category: string }>(
      `
      WITH RECURSIVE live AS (
        SELECT f.category, f.forecast_type
        FROM forecasts f
        LEFT JOIN scenarios s ON f.scenario_id = s.id
        WHERE (f.scenario_id IS NULL OR (s.is_active = true AND (${SCENARIO_PLAN_END_SQL} IS NULL OR ${SCENARIO_PLAN_END_SQL} >= ?)))
          AND COALESCE(f.account_type, 'cash') IN (${typeSlots})
          AND CASE WHEN f.frequency = 'once' THEN f.target_month >= ?
                   ELSE f.end_month IS NULL OR f.end_month >= ? END
          AND NOT EXISTS (
            SELECT 1 FROM forecast_cancellations fc
            WHERE fc.forecast_id = f.id AND fc.is_permanent = TRUE AND fc.cancelled_month <= ?
          )
      ),
      covered(id) AS (
        SELECT c.id FROM categories c JOIN live ON live.category = c.name AND live.forecast_type = 'category'
        UNION
        SELECT c.id FROM categories c JOIN covered ON c.parent_id = covered.id
      )
      SELECT category FROM live
      UNION
      SELECT c.name FROM categories c JOIN covered ON covered.id = c.id
      `,
      [fromMonth, ...accountTypes, fromMonth, fromMonth, fromMonth],
    );
    return rows.map((row) => row.category);
  }

  /** Get a specific forecast item by ID */
  async getById(id: number): Promise<ForecastItem | null> {
    const query = `
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      WHERE f.id = ?
    `;
    const result = await this.allAsync<ForecastItem>(query, [id]);
    return result.length > 0 ? result[0] : null;
  }

  /** Get forecast items by category */
  async getByCategory(category: string): Promise<ForecastItem[]> {
    const query = `
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      WHERE f.category = ?
      ORDER BY f.frequency, f.amount DESC
    `;
    return await this.allAsync<ForecastItem>(query, [category]);
  }

  /** Get category forecast for a specific category and month */
  async getCategoryForecast(
    category: string,
    month: string,
  ): Promise<ForecastItem | null> {
    const query = `
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      WHERE f.category = ?
        AND f.forecast_type = 'category'
        AND f.target_month = ?
      LIMIT 1
    `;
    const result = await this.allAsync<ForecastItem>(query, [category, month]);
    return result.length > 0 ? result[0] : null;
  }

  /** Create a new forecast item */
  async create(
    category: string,
    amount: number,
    frequency: string,
    notes?: string,
    target_month?: string,
    scenario_id?: number,
    forecast_type?: string,
    account_type?: string,
    end_month?: string,
    interval_months?: number | null,
    title?: string | null,
    card_account_id?: number | null,
  ): Promise<ForecastItem> {
    const query = `
      INSERT INTO forecasts (category, amount, frequency, target_month, end_month, notes, scenario_id, forecast_type, account_type, interval_months, title, card_account_id, card_chosen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id, category, amount, frequency, forecast_type, account_type, target_month, end_month, interval_months, notes, title, card_account_id, card_chosen, scenario_id, created_at, updated_at
    `;
    const result = await this.allAsync<ForecastItem>(query, [
      await this.canonicalCategory(category),
      amount,
      frequency,
      target_month || null,
      end_month || null,
      notes || null,
      scenario_id || null,
      forecast_type || "transaction",
      accountTypeOf(account_type),
      interval_months ?? null,
      titleOf(title),
      card_account_id ?? null,
      card_account_id === undefined ? 0 : 1,
    ]);

    // If a scenario_id was provided, fetch the scenario name
    if (result[0].scenario_id) {
      const withScenario = await this.getById(result[0].id);
      return withScenario!;
    }

    return result[0];
  }

  /** Update an existing forecast item */
  async update(
    id: number,
    category: string,
    amount: number,
    frequency: string,
    notes?: string,
    target_month?: string,
    scenario_id?: number,
    forecast_type?: string,
    account_type?: string,
    end_month?: string,
    interval_months?: number | null,
    title?: string | null,
    card_account_id?: number | null,
    card_chosen: boolean | undefined = card_account_id === undefined ? undefined : true,
  ): Promise<ForecastItem | null> {
    // undefined keeps the stored interval, title and card, so callers that only realign a month leave them alone.
    const keepInterval = interval_months === undefined ? 1 : 0;
    const keepTitle = title === undefined ? 1 : 0;
    const keepCard = card_account_id === undefined ? 1 : 0;
    const query = `
      UPDATE forecasts
      SET category = ?, amount = ?, frequency = ?, target_month = ?, end_month = ?, notes = ?, scenario_id = ?, forecast_type = ?, account_type = ?,
          interval_months = CASE WHEN ? = 1 THEN interval_months ELSE ? END,
          title = CASE WHEN ? = 1 THEN title ELSE ? END,
          card_account_id = CASE WHEN ? = 1 THEN card_account_id ELSE ? END,
          card_chosen = CASE WHEN ? IS NULL THEN card_chosen ELSE ? END, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
      RETURNING id
    `;
    const result = await this.allAsync<ForecastItem>(query, [
      await this.canonicalCategory(category),
      amount,
      frequency,
      target_month || null,
      end_month || null,
      notes || null,
      scenario_id || null,
      forecast_type || "transaction",
      accountTypeOf(account_type),
      keepInterval,
      interval_months ?? null,
      keepTitle,
      titleOf(title),
      keepCard,
      card_account_id ?? null,
      chosenFlag(card_chosen),
      chosenFlag(card_chosen),
      id,
    ]);

    if (result.length === 0) return null;

    // Fetch with scenario name if applicable
    return await this.getById(id);
  }

  /** Change only a forecast's category */
  async updateCategory(id: number, category: string): Promise<ForecastItem | null> {
    const result = await this.allAsync<{ id: number }>(
      `UPDATE forecasts SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? RETURNING id`,
      [await this.canonicalCategory(category), id],
    );
    return result.length === 0 ? null : await this.getById(id);
  }

  /** Delete a forecast item */
  async delete(id: number): Promise<boolean> {
    const query = `DELETE FROM forecasts WHERE id = ?`;
    await this.runAsync(query, [id]);
    return true;
  }

  async updateAmountAndStart(id: number, amount: number, targetMonth: string | null): Promise<void> {
    await this.runAsync(`UPDATE forecasts SET amount = ?, target_month = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [amount, targetMonth, id]);
  }

  async updateEndMonth(id: number, endMonth: string | null): Promise<void> {
    await this.runAsync(`UPDATE forecasts SET end_month = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [endMonth, id]);
  }

  /** Moves a line's matches, delays, skips and reviews for months before `before` to another line */
  async moveMonthRows(fromId: number, toId: number, before: string): Promise<void> {
    await this.runAsync(
      `UPDATE reconciliation_matches SET forecast_item_id = ?
       WHERE id IN (SELECT rm.id FROM reconciliation_matches rm LEFT JOIN transactions t ON t.id = rm.transaction_id
                    WHERE rm.forecast_item_id = ? AND COALESCE(rm.occurrence_month, rm.forecast_month, substr(t.date, 1, 7)) < ?)`,
      [toId, fromId, before],
    );
    await this.runAsync(`UPDATE forecast_delays SET forecast_id = ? WHERE forecast_id = ? AND from_month < ?`, [toId, fromId, before]);
    await this.runAsync(`UPDATE forecast_cancellations SET forecast_id = ? WHERE forecast_id = ? AND cancelled_month < ?`, [toId, fromId, before]);
    await this.runAsync(`UPDATE forecast_reviews SET forecast_id = ? WHERE forecast_id = ? AND occurrence_month < ?`, [toId, fromId, before]);
  }

  async hasSavingsGoal(id: number): Promise<boolean> {
    return !!(await this.getAsync(`SELECT 1 FROM savings_goals WHERE forecast_id = ?`, [id]));
  }

  async copyLabels(fromId: number, toId: number): Promise<void> {
    await this.runAsync(`INSERT OR IGNORE INTO forecast_labels (forecast_id, label_id) SELECT ?, label_id FROM forecast_labels WHERE forecast_id = ?`, [
      toId,
      fromId,
    ]);
  }

  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return this.db.executeTransaction(work);
  }

  /** Creates every item or none, in one transaction (#1039) */
  async createMany(items: ForecastInput[]): Promise<ForecastItem[]> {
    return this.db.executeTransaction(async () => {
      const created: ForecastItem[] = [];
      for (const item of items) {
        created.push(
          await this.create(
            item.category,
            item.amount,
            item.frequency,
            item.notes,
            item.target_month,
            item.scenario_id,
            item.forecast_type,
            item.account_type,
            item.end_month,
            item.interval_months,
            item.title,
            item.card_account_id,
          ),
        );
      }
      return created;
    });
  }

  /** Deletes the forecasts with these ids, in one transaction; how many there were */
  async deleteMany(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const slots = ids.map(() => "?").join(", ");
    return this.db.executeTransaction(async () => {
      const rows = await this.allAsync<{ id: number }>(`DELETE FROM forecasts WHERE id IN (${slots}) RETURNING id`, ids);
      return rows.length;
    });
  }

  /** Get income forecast items */
  async getIncome(accountType?: string): Promise<ForecastItem[]> {
    let query = `
      WITH RECURSIVE ${INCOME_CATEGORIES_CTE}
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      LEFT JOIN categories c ON f.category = c.name
      WHERE ${FORECAST_IS_INCOME}
    `;
    const params: SqlParam[] = [];
    if (accountType) {
      query += ` AND f.account_type = ?`;
      params.push(accountType);
    }
    query += ` ORDER BY f.category ASC`;
    return await this.allAsync<ForecastItem>(query, params);
  }

  /** Get expense forecast items (includes forecasts with unknown categories) */
  async getExpenses(accountType?: string): Promise<ForecastItem[]> {
    let query = `
      WITH RECURSIVE ${INCOME_CATEGORIES_CTE}
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      LEFT JOIN categories c ON f.category = c.name
      WHERE NOT ${FORECAST_IS_INCOME}
    `;
    const params: SqlParam[] = [];
    if (accountType) {
      query += ` AND f.account_type = ?`;
      params.push(accountType);
    }
    query += ` ORDER BY f.category ASC`;
    return await this.allAsync<ForecastItem>(query, params);
  }

  /** Get total forecasted income */
  async getTotalIncome(): Promise<number> {
    const query = `
      WITH RECURSIVE ${INCOME_CATEGORIES_CTE}
      SELECT COALESCE(SUM(f.amount), 0) as total
      FROM forecasts f
      LEFT JOIN categories c ON f.category = c.name
      WHERE ${FORECAST_IS_INCOME}
    `;
    const result = await this.allAsync<{ total: number }>(query);
    return result[0].total;
  }

  /** Get total forecasted expenses */
  async getTotalExpenses(): Promise<number> {
    const query = `
      WITH RECURSIVE ${INCOME_CATEGORIES_CTE}
      SELECT COALESCE(SUM(f.amount), 0) as total
      FROM forecasts f
      LEFT JOIN categories c ON f.category = c.name
      WHERE NOT ${FORECAST_IS_INCOME}
    `;
    const result = await this.allAsync<{ total: number }>(query);
    return result[0].total;
  }

  /** Link a forecast item to a scenario */
  async linkToScenario(
    forecastId: number,
    scenarioId: number,
  ): Promise<ForecastItem | null> {
    const query = `
      UPDATE forecasts
      SET scenario_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
      RETURNING id, category, amount, frequency, target_month, notes, title, card_account_id, card_chosen, scenario_id, created_at, updated_at
    `;
    const result = await this.allAsync<ForecastItem>(query, [
      scenarioId,
      forecastId,
    ]);

    if (result.length === 0) return null;

    // Fetch with scenario name
    return await this.getById(forecastId);
  }

  /** Unlink a forecast item from a scenario */
  async unlinkFromScenario(forecastId: number): Promise<ForecastItem | null> {
    const query = `
      UPDATE forecasts
      SET scenario_id = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
      RETURNING id, category, amount, frequency, target_month, notes, title, card_account_id, card_chosen, scenario_id, created_at, updated_at
    `;
    const result = await this.allAsync<ForecastItem>(query, [forecastId]);

    if (result.length === 0) return null;

    return result[0];
  }

  /** Get all forecast items linked to a specific scenario */
  async getByScenario(scenarioId: number): Promise<ForecastItem[]> {
    const query = `
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, s.name as scenario_name,
        f.created_at, f.updated_at
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      WHERE f.scenario_id = ?
      ORDER BY
        CASE WHEN f.amount > 0 THEN 0 ELSE 1 END,
        f.category ASC
    `;
    return await this.allAsync<ForecastItem>(query, [scenarioId]);
  }

  /** Get all forecast items that are not linked to any scenario */
  async getUnlinked(): Promise<ForecastItem[]> {
    const query = `
      SELECT
        f.id, f.category, f.amount, f.frequency, f.forecast_type, f.account_type, f.target_month, f.end_month, f.interval_months, f.notes, f.title, f.card_account_id, f.card_chosen,
        f.scenario_id, f.created_at, f.updated_at
      FROM forecasts f
      WHERE f.scenario_id IS NULL
      ORDER BY
        CASE WHEN f.amount > 0 THEN 0 ELSE 1 END,
        f.category ASC
    `;
    return await this.allAsync<ForecastItem>(query);
  }

  // ============================================
  // Forecast Delay Methods
  // ============================================

  /** Create a forecast delay record */
  async createDelay(
    forecastId: number,
    fromMonth: string,
    toMonth: string,
    reason?: string,
  ): Promise<ForecastDelay> {
    const query = `
      INSERT INTO forecast_delays (forecast_id, from_month, to_month, reason)
      VALUES (?, ?, ?, ?)
      RETURNING id, forecast_id, from_month, to_month, reason, created_at, updated_at
    `;
    const result = await this.allAsync<ForecastDelay>(query, [
      forecastId,
      fromMonth,
      toMonth,
      reason || null,
    ]);
    return result[0];
  }

  /** Get all delays for a specific forecast */
  async getDelaysByForecast(forecastId: number): Promise<ForecastDelay[]> {
    const query = `
      SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
      FROM forecast_delays
      WHERE forecast_id = ?
      ORDER BY from_month DESC
    `;
    return await this.allAsync<ForecastDelay>(query, [forecastId]);
  }

  async getAllDelays(): Promise<ForecastDelay[]> {
    return await this.allAsync<ForecastDelay>(`
      SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
      FROM forecast_delays
    `);
  }

  /** Get all delays from a specific month (forecasts that were delayed FROM this month) */
  async getDelaysFromMonth(month: string): Promise<ForecastDelay[]> {
    const query = `
      SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
      FROM forecast_delays
      WHERE from_month = ?
      ORDER BY forecast_id
    `;
    return await this.allAsync<ForecastDelay>(query, [month]);
  }

  /** Get all delays to a specific month (forecasts that were delayed TO this month) */
  async getDelaysToMonth(month: string): Promise<ForecastDelay[]> {
    const query = `
      SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
      FROM forecast_delays
      WHERE to_month = ?
      ORDER BY forecast_id
    `;
    return await this.allAsync<ForecastDelay>(query, [month]);
  }

  async getPinnedOccurrences(): Promise<PinnedOccurrence[]> {
    return await this.allAsync<PinnedOccurrence>(PINNED_OCCURRENCES_SQL, []);
  }

  /** Check if a forecast is delayed from a specific month */
  async isDelayedFromMonth(
    forecastId: number,
    month: string,
  ): Promise<boolean> {
    const query = `
      SELECT COUNT(*) as count
      FROM forecast_delays
      WHERE forecast_id = ? AND from_month = ?
    `;
    const result = await this.allAsync<{ count: number }>(query, [
      forecastId,
      month,
    ]);
    return result[0].count > 0;
  }

  /** Get delay record for a specific forecast and month */
  async getDelay(
    forecastId: number,
    fromMonth: string,
  ): Promise<ForecastDelay | null> {
    const query = `
      SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
      FROM forecast_delays
      WHERE forecast_id = ? AND from_month = ?
    `;
    const result = await this.allAsync<ForecastDelay>(query, [
      forecastId,
      fromMonth,
    ]);
    return result.length > 0 ? result[0] : null;
  }

  async getDelayById(id: number): Promise<ForecastDelay | null> {
    const rows = await this.allAsync<ForecastDelay>(
      `SELECT id, forecast_id, from_month, to_month, reason, created_at, updated_at
       FROM forecast_delays WHERE id = ?`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Delete a delay record */
  async deleteDelay(id: number): Promise<boolean> {
    await this.releaseDelayedOccurrence(id);
    await this.runAsync(`DELETE FROM forecast_delays WHERE id = ?`, [id]);
    return true;
  }

  /** Delay an occurrence again: it leaves the month it was delayed into for a later one (#1006) */
  async moveDelay(id: number, toMonth: string, reason?: string): Promise<ForecastDelay | null> {
    await this.releaseDelayedOccurrence(id);
    return this.updateDelay(id, toMonth, reason);
  }

  // The occurrence leaves the to-month, so the transaction and review it held there go (#447, #1004).
  private async releaseDelayedOccurrence(id: number): Promise<void> {
    await this.runAsync(
      `DELETE FROM reconciliation_matches
       WHERE EXISTS (
         SELECT 1 FROM forecast_delays d
         WHERE d.id = ?
           AND d.forecast_id = reconciliation_matches.forecast_item_id
           AND reconciliation_matches.occurrence_month = d.from_month
           AND reconciliation_matches.forecast_month = d.to_month
       )`,
      [id],
    );
    await this.runAsync(
      `DELETE FROM forecast_reviews
       WHERE EXISTS (
         SELECT 1 FROM forecast_delays d
         WHERE d.id = ?
           AND d.forecast_id = forecast_reviews.forecast_id
           AND forecast_reviews.occurrence_month = d.from_month
           AND forecast_reviews.month = d.to_month
       )`,
      [id],
    );
  }

  /** Update a delay record */
  async updateDelay(
    id: number,
    toMonth: string,
    reason?: string,
  ): Promise<ForecastDelay | null> {
    const query = `
      UPDATE forecast_delays
      SET to_month = ?, reason = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
      RETURNING id, forecast_id, from_month, to_month, reason, created_at, updated_at
    `;
    const result = await this.allAsync<ForecastDelay>(query, [
      toMonth,
      reason || null,
      id,
    ]);
    return result.length > 0 ? result[0] : null;
  }

  /** Returns the occurrences this call reviewed, not ones already reviewed */
  async markReviewedForMonth(
    occurrences: ForecastOccurrence[],
    month: string,
  ): Promise<ForecastOccurrence[]> {
    if (occurrences.length === 0) {
      return [];
    }

    // Joining forecasts skips ids deleted since the page loaded (FK would fail).
    const rows = await this.allAsync<{ forecast_id: number; occurrence_month: string }>(
      `INSERT OR IGNORE INTO forecast_reviews (forecast_id, month, occurrence_month)
       SELECT f.id, ?, o.column2
       FROM forecasts f JOIN (VALUES ${occurrenceRows(occurrences)}) o ON o.column1 = f.id
       RETURNING forecast_id, occurrence_month`,
      [month, ...occurrenceParams(occurrences)],
    );
    return rows.map((row) => ({
      forecastId: Number(row.forecast_id),
      occurrenceMonth: row.occurrence_month,
    }));
  }

  /** Returns how many reviews this call removed */
  async unmarkReviewedForMonth(occurrences: ForecastOccurrence[], month: string): Promise<number> {
    if (occurrences.length === 0) {
      return 0;
    }

    return this.runAsync(
      `DELETE FROM forecast_reviews
       WHERE month = ? AND (forecast_id, occurrence_month) IN (VALUES ${occurrenceRows(occurrences)})`,
      [month, ...occurrenceParams(occurrences)],
    );
  }

  async getReviewedOccurrencesForMonth(month: string): Promise<ForecastOccurrence[]> {
    const rows = await this.allAsync<{ forecast_id: number; occurrence_month: string }>(
      `SELECT forecast_id, occurrence_month FROM forecast_reviews WHERE month = ?`,
      [month],
    );
    return rows.map((row) => ({
      forecastId: Number(row.forecast_id),
      occurrenceMonth: row.occurrence_month,
    }));
  }

  // ============================================
  // Forecast Cancellation Methods
  // ============================================

  /** Create a forecast cancellation record */
  async createCancellation(
    forecastId: number,
    cancelledMonth: string,
    isPermanent: boolean,
    reason?: string,
  ): Promise<ForecastCancellation> {
    const query = `
      INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent, reason)
      VALUES (?, ?, ?, ?)
      RETURNING id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at
    `;
    const result = await this.allAsync<ForecastCancellation>(query, [
      forecastId,
      cancelledMonth,
      isPermanent,
      reason || null,
    ]);
    return result[0];
  }

  /** Get all cancellations for a specific forecast */
  async getCancellationsByForecast(
    forecastId: number,
  ): Promise<ForecastCancellation[]> {
    const query = `
      SELECT id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at
      FROM forecast_cancellations
      WHERE forecast_id = ?
      ORDER BY cancelled_month DESC
    `;
    return await this.allAsync<ForecastCancellation>(query, [forecastId]);
  }

  /** Check if a forecast is cancelled for a specific month */
  async isCancelledForMonth(
    forecastId: number,
    month: string,
  ): Promise<boolean> {
    const query = `
      SELECT COUNT(*) as count
      FROM forecast_cancellations
      WHERE forecast_id = ?
        AND (
          cancelled_month = ?
          OR (is_permanent = TRUE AND cancelled_month <= ?)
        )
    `;
    const result = await this.allAsync<{ count: number }>(query, [
      forecastId,
      month,
      month,
    ]);
    return result[0].count > 0;
  }

  async getAllCancellations(): Promise<ForecastCancellation[]> {
    return await this.allAsync<ForecastCancellation>(`
      SELECT id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at
      FROM forecast_cancellations
    `);
  }

  /** Get all cancellations for a specific month */
  async getCancellationsForMonth(
    month: string,
  ): Promise<ForecastCancellation[]> {
    const query = `
      SELECT id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at
      FROM forecast_cancellations
      WHERE cancelled_month = ?
        OR (is_permanent = TRUE AND cancelled_month <= ?)
      ORDER BY forecast_id
    `;
    return await this.allAsync<ForecastCancellation>(query, [month, month]);
  }

  /** Delete a cancellation record */
  async deleteCancellation(id: number): Promise<boolean> {
    const query = `DELETE FROM forecast_cancellations WHERE id = ?`;
    await this.runAsync(query, [id]);
    return true;
  }

  /** Get cancellation record for a specific forecast and month */
  async getCancellation(
    forecastId: number,
    cancelledMonth: string,
  ): Promise<ForecastCancellation | null> {
    const query = `
      SELECT id, forecast_id, cancelled_month, is_permanent, reason, created_at, updated_at
      FROM forecast_cancellations
      WHERE forecast_id = ? AND cancelled_month = ?
    `;
    const result = await this.allAsync<ForecastCancellation>(query, [
      forecastId,
      cancelledMonth,
    ]);
    return result.length > 0 ? result[0] : null;
  }
}

function occurrenceRows(occurrences: ForecastOccurrence[]): string {
  return occurrences.map(() => "(?, ?)").join(", ");
}

function occurrenceParams(occurrences: ForecastOccurrence[]): SqlParam[] {
  return occurrences.flatMap(({ forecastId, occurrenceMonth }) => [forecastId, occurrenceMonth]);
}
