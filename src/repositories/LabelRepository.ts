import { BaseRepository } from "./BaseRepository";
import { Label, LabelWithUse, labelKey } from "../models/Label";
import { EFFECTIVE_TRANSACTION_LABELS_SQL } from "./labelSql";
import { accountNameSql } from "./accountJoinSql";
import type { LabelReportPlanItem, LabelReportRow } from "../models/LabelReport";
import { SCENARIO_PLAN_END_SQL, SCENARIO_PLAN_START_SQL } from "./ScenarioRepository";

export interface TransactionLabelRow {
  transaction_id: number;
  name: string;
}

export interface ForecastLabelRow {
  forecast_id: number;
  name: string;
}

export interface LabelNameRow {
  id: number;
  name: string;
}

const slots = (values: unknown[]): string => values.map(() => "?").join(", ");

export class LabelRepository extends BaseRepository {
  async listWithUse(): Promise<LabelWithUse[]> {
    return this.allAsync<LabelWithUse>(
      `SELECT l.id, l.name,
         (SELECT COUNT(*) FROM transaction_labels tl WHERE tl.label_id = l.id) AS transactionCount,
         (SELECT COUNT(*) FROM forecast_labels fl WHERE fl.label_id = l.id) AS forecastCount
       FROM labels l
       ORDER BY l.name_key`,
    );
  }

  async findById(id: number): Promise<Label | null> {
    return this.getAsync<Label>("SELECT id, name FROM labels WHERE id = ?", [id]);
  }

  async findByName(name: string): Promise<Label | null> {
    return this.getAsync<Label>("SELECT id, name FROM labels WHERE name_key = ?", [labelKey(name)]);
  }

  /** The labels for these clean names, created where missing; an existing label keeps its spelling. */
  async ensure(names: string[]): Promise<Label[]> {
    if (names.length === 0) return [];
    for (const name of names) {
      await this.runAsync("INSERT INTO labels (name, name_key) VALUES (?, ?) ON CONFLICT(name_key) DO NOTHING", [
        name,
        labelKey(name),
      ]);
    }
    const keys = names.map(labelKey);
    return this.allAsync<Label>(`SELECT id, name FROM labels WHERE name_key IN (${slots(keys)})`, keys);
  }

  async rename(id: number, name: string): Promise<void> {
    await this.runAsync("UPDATE labels SET name = ?, name_key = ? WHERE id = ?", [name, labelKey(name), id]);
  }

  async delete(id: number): Promise<void> {
    await this.runAsync("DELETE FROM labels WHERE id = ?", [id]);
  }

  /** Runs the writes as one unit: any throw leaves every row as it was. */
  async inTransaction<T>(operations: () => Promise<T>): Promise<T> {
    return this.db.executeTransaction(operations);
  }

  async existingTransactionIds(ids: number[]): Promise<Set<number>> {
    const rows = await this.allAsync<{ id: number }>(`SELECT id FROM transactions WHERE id IN (${slots(ids)})`, ids);
    return new Set(rows.map((row) => row.id));
  }

  async existingForecastIds(ids: number[]): Promise<Set<number>> {
    const rows = await this.allAsync<{ id: number }>(`SELECT id FROM forecasts WHERE id IN (${slots(ids)})`, ids);
    return new Set(rows.map((row) => row.id));
  }

  async forecastLabelRows(forecastIds: number[]): Promise<ForecastLabelRow[]> {
    return this.allAsync<ForecastLabelRow>(
      `SELECT fl.forecast_id, l.name FROM forecast_labels fl INNER JOIN labels l ON l.id = fl.label_id
       WHERE fl.forecast_id IN (${slots(forecastIds)}) ORDER BY l.name_key`,
      forecastIds,
    );
  }

  async transactionExists(id: number): Promise<boolean> {
    return Boolean(await this.getAsync("SELECT 1 FROM transactions WHERE id = ?", [id]));
  }

  async forecastExists(id: number): Promise<boolean> {
    return Boolean(await this.getAsync("SELECT 1 FROM forecasts WHERE id = ?", [id]));
  }

  /** The transaction's own set, which wins over its plan's labels even when empty. */
  async replaceTransactionLabels(transactionId: number, labelIds: number[]): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.runAsync("DELETE FROM transaction_labels WHERE transaction_id = ?", [transactionId]);
      for (const labelId of labelIds) {
        await this.runAsync("INSERT INTO transaction_labels (transaction_id, label_id) VALUES (?, ?)", [transactionId, labelId]);
      }
      await this.runAsync("INSERT OR IGNORE INTO transaction_label_sets (transaction_id) VALUES (?)", [transactionId]);
    });
  }

  /** Drops the transaction's own set, so it shows its plan's labels again. */
  async clearTransactionLabels(transactionId: number): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.runAsync("DELETE FROM transaction_labels WHERE transaction_id = ?", [transactionId]);
      await this.runAsync("DELETE FROM transaction_label_sets WHERE transaction_id = ?", [transactionId]);
    });
  }

  async replaceForecastLabels(forecastId: number, labelIds: number[]): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.runAsync("DELETE FROM forecast_labels WHERE forecast_id = ?", [forecastId]);
      for (const labelId of labelIds) {
        await this.runAsync("INSERT INTO forecast_labels (forecast_id, label_id) VALUES (?, ?)", [forecastId, labelId]);
      }
    });
  }

  async forecastLabelNames(forecastId: number): Promise<string[]> {
    const rows = await this.allAsync<{ name: string }>(
      `SELECT l.name FROM forecast_labels fl INNER JOIN labels l ON l.id = fl.label_id
       WHERE fl.forecast_id = ? ORDER BY l.name_key`,
      [forecastId],
    );
    return rows.map((row) => row.name);
  }

  /** Every transaction's labels as its row shows them, in one read: no id list to outgrow SQLite's parameter limit (#1302). */
  async allTransactionLabelNames(): Promise<LabelNameRow[]> {
    return this.allAsync<LabelNameRow>(
      `SELECT DISTINCT el.transaction_id AS id, l.name, l.name_key
       FROM (${EFFECTIVE_TRANSACTION_LABELS_SQL}) el INNER JOIN labels l ON l.id = el.label_id
       ORDER BY l.name_key`,
    );
  }

  async allForecastLabelNames(): Promise<LabelNameRow[]> {
    return this.allAsync<LabelNameRow>(
      `SELECT fl.forecast_id AS id, l.name FROM forecast_labels fl INNER JOIN labels l ON l.id = fl.label_id ORDER BY l.name_key`,
    );
  }

  async ownLabelRows(transactionIds: number[]): Promise<TransactionLabelRow[]> {
    if (transactionIds.length === 0) return [];
    return this.allAsync<TransactionLabelRow>(
      `SELECT tl.transaction_id, l.name FROM transaction_labels tl INNER JOIN labels l ON l.id = tl.label_id
       WHERE tl.transaction_id IN (${slots(transactionIds)}) ORDER BY l.name_key`,
      transactionIds,
    );
  }

  async ownSetIds(transactionIds: number[]): Promise<number[]> {
    if (transactionIds.length === 0) return [];
    const rows = await this.allAsync<{ transaction_id: number }>(
      `SELECT transaction_id FROM transaction_label_sets WHERE transaction_id IN (${slots(transactionIds)})`,
      transactionIds,
    );
    return rows.map((row) => row.transaction_id);
  }

  /** Labels of the plan items each transaction is matched to; a suggestion carries none. */
  async planLabelRows(transactionIds: number[]): Promise<TransactionLabelRow[]> {
    if (transactionIds.length === 0) return [];
    return this.allAsync<TransactionLabelRow>(
      `SELECT DISTINCT rm.transaction_id, l.name, l.name_key
       FROM reconciliation_matches rm
       INNER JOIN forecast_labels fl ON fl.forecast_id = rm.forecast_item_id
       INNER JOIN labels l ON l.id = fl.label_id
       WHERE rm.match_type != 'suggested' AND rm.transaction_id IN (${slots(transactionIds)})
       ORDER BY l.name_key`,
      transactionIds,
    );
  }

  /** Every transaction carrying the label in the range, transfers included, oldest first (#1143). */
  async reportTransactions(labelId: number | null, from: string, to: string): Promise<LabelReportRow[]> {
    const names = await this.storesAccountNames();
    return this.allAsync<LabelReportRow>(
      `SELECT t.id, t.date, ${accountNameSql(names)} AS account, t.account_id,
              COALESCE(t.description, '') AS description, t.amount, COALESCE(NULLIF(t.category, ''), 'Uncategorized') AS category,
              t.original_category, t.category_source, t.rule_category_override_id, t.transfer_id,
              a.account_type, a.default_rule_category_id AS account_default_rule_category_id,
              CASE WHEN t.transfer_id IS NULL THEN 0
                   WHEN a.account_type = 'cash' AND t.amount < 0 AND EXISTS (SELECT 1 FROM loans l WHERE l.account_id = other.id) THEN 0
                   ELSE 1 END AS left_out_transfer
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       LEFT JOIN transfers leg ON leg.id = t.transfer_id
       LEFT JOIN accounts other ON other.id = CASE t.account_id
         WHEN leg.from_account_id THEN leg.to_account_id
         WHEN leg.to_account_id THEN leg.from_account_id
       END
       WHERE t.date >= ? AND t.date <= ?
         AND (? IS NULL OR t.id IN (SELECT el.transaction_id FROM (${EFFECTIVE_TRANSACTION_LABELS_SQL}) el WHERE el.label_id = ?))
       ORDER BY t.date, t.id`,
      [from, to, labelId, labelId],
    );
  }

  /** The plan items carrying the label (every item for null), an active what-if's lines with the months it is in the plan. */
  async planItemsWithLabel(labelId: number | null): Promise<LabelReportPlanItem[]> {
    return this.allAsync<LabelReportPlanItem>(
      `SELECT f.*,
              CASE WHEN s.id IS NULL THEN NULL ELSE ${SCENARIO_PLAN_START_SQL} END AS scenario_start_month,
              CASE WHEN s.id IS NULL THEN NULL ELSE ${SCENARIO_PLAN_END_SQL} END AS scenario_end_month
       FROM forecasts f
       LEFT JOIN scenarios s ON s.id = f.scenario_id
       WHERE (? IS NULL OR f.id IN (SELECT fl.forecast_id FROM forecast_labels fl WHERE fl.label_id = ?))
         AND (f.scenario_id IS NULL OR s.is_active = true)
       ORDER BY f.scenario_id IS NOT NULL, f.id`,
      [labelId, labelId],
    );
  }
}
