import type { SavingsGoal } from "../models/SavingsGoal";
import { BaseRepository } from "./BaseRepository";

export type SavingsGoalFields = Omit<SavingsGoal, "id">;

export interface GoalSavings {
  saved: number;
  contributedThisMonth: boolean;
}

const COLUMNS = "id, name, amount, target_month, account_id, forecast_id";

export class SavingsGoalRepository extends BaseRepository {
  async getAll(): Promise<SavingsGoal[]> {
    return this.allAsync<SavingsGoal>(`SELECT ${COLUMNS} FROM savings_goals ORDER BY target_month, id;`);
  }

  async getById(id: number): Promise<SavingsGoal | null> {
    return this.getAsync<SavingsGoal>(`SELECT ${COLUMNS} FROM savings_goals WHERE id = ?;`, [id]);
  }

  async create(goal: SavingsGoalFields): Promise<number> {
    const [row] = await this.allAsync<{ id: number }>(
      `INSERT INTO savings_goals (name, amount, target_month, account_id, forecast_id) VALUES (?, ?, ?, ?, ?) RETURNING id;`,
      [goal.name, goal.amount, goal.target_month, goal.account_id, goal.forecast_id],
    );
    return row.id;
  }

  async update(id: number, goal: SavingsGoalFields): Promise<void> {
    await this.runAsync(
      `UPDATE savings_goals SET name = ?, amount = ?, target_month = ?, account_id = ?, forecast_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?;`,
      [goal.name, goal.amount, goal.target_month, goal.account_id, goal.forecast_id, id],
    );
  }

  async delete(id: number): Promise<void> {
    await this.runAsync(`DELETE FROM savings_goals WHERE id = ?;`, [id]);
  }

  /** What each outgoing plan item's confirmed charges add up to, money taken back netted out, and whether one is `month`'s occurrence */
  async savingsByForecast(forecastIds: number[], month: string): Promise<Map<number, GoalSavings>> {
    if (forecastIds.length === 0) return new Map();
    const rows = await this.allAsync<{ forecast_item_id: number; saved: number; this_month: number }>(
      `SELECT rm.forecast_item_id, SUM(-t.amount) AS saved,
              MAX(COALESCE(rm.occurrence_month, rm.forecast_month, substr(t.date, 1, 7)) = ?) AS this_month
       FROM reconciliation_matches rm
       JOIN transactions t ON t.id = rm.transaction_id
       WHERE rm.match_type != 'suggested' AND rm.forecast_item_id IN (${forecastIds.map(() => "?").join(", ")})
       GROUP BY rm.forecast_item_id;`,
      [month, ...forecastIds],
    );
    return new Map(rows.map((row) => [Number(row.forecast_item_id), { saved: Number(row.saved), contributedThisMonth: row.this_month === 1 }]));
  }
}
