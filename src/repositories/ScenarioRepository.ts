import { Scenario, ScenarioPlanState } from "../models/Scenario";
import { ForecastItem } from "../models/Forecast";
import { BaseRepository } from "./BaseRepository";

// A what-if in the plan counts from the later of its start and plan_from, to the earlier of its end and plan_until (#2467).
export const SCENARIO_PLAN_START_SQL = "MAX(s.start_month, COALESCE(s.plan_from, s.start_month))";
export const SCENARIO_PLAN_END_SQL =
  "CASE WHEN s.plan_until IS NULL THEN s.end_month WHEN s.end_month IS NULL THEN s.plan_until ELSE MIN(s.end_month, s.plan_until) END";

const SCENARIO_COLUMNS = "id, name, description, is_active, start_month, end_month, plan_from, plan_until, created_at, updated_at";

const SCENARIO_FORECAST_COLUMNS = `
  f.id,
  f.category,
  f.amount,
  f.frequency,
  f.forecast_type,
  f.target_month,
  f.end_month,
  f.interval_months,
  f.account_type,
  f.notes,
  f.title,
  f.card_account_id,
  f.card_chosen,
  f.scenario_id,
  s.name as scenario_name,
  f.created_at,
  f.updated_at`;

export class ScenarioRepository extends BaseRepository {
  // ==================== Scenario CRUD Operations ====================

  /** Get all scenarios */
  async getAllScenarios(): Promise<Scenario[]> {
    const query = `
      SELECT ${SCENARIO_COLUMNS}
      FROM scenarios
      ORDER BY is_active DESC, start_month DESC, name ASC
    `;
    return await this.allAsync<Scenario>(query);
  }

  /** Get active scenarios only */
  async getActiveScenarios(): Promise<Scenario[]> {
    const query = `
      SELECT ${SCENARIO_COLUMNS}
      FROM scenarios
      WHERE is_active = true
      ORDER BY start_month DESC, name ASC
    `;
    return await this.allAsync<Scenario>(query);
  }

  /** Get a specific scenario by ID */
  async getScenarioById(id: number): Promise<Scenario | null> {
    const query = `
      SELECT ${SCENARIO_COLUMNS}
      FROM scenarios
      WHERE id = ?
    `;
    const result = await this.allAsync<Scenario>(query, [id]);
    return result.length > 0 ? result[0] : null;
  }

  /** Create a new scenario */
  async createScenario(
    name: string,
    description: string | undefined,
    is_active: boolean,
    start_month: string,
    end_month: string | undefined
  ): Promise<Scenario> {
    const query = `
      INSERT INTO scenarios (name, description, is_active, start_month, end_month)
      VALUES (?, ?, ?, ?, ?)
      RETURNING ${SCENARIO_COLUMNS}
    `;
    const result = await this.allAsync<Scenario>(query, [
      name,
      description || null,
      is_active,
      start_month,
      end_month || null,
    ]);
    return result[0];
  }

  /** Update an existing scenario */
  async updateScenario(
    id: number,
    name: string,
    description: string | undefined,
    is_active: boolean,
    start_month: string,
    end_month: string | undefined
  ): Promise<Scenario | null> {
    const query = `
      UPDATE scenarios
      SET name = ?, description = ?, is_active = ?, start_month = ?, end_month = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
      RETURNING ${SCENARIO_COLUMNS}
    `;
    const result = await this.allAsync<Scenario>(query, [
      name,
      description || null,
      is_active,
      start_month,
      end_month || null,
      id,
    ]);
    return result.length > 0 ? result[0] : null;
  }

  /** Puts each what-if's place in the plan as given, all or none */
  async setPlanStates(states: ScenarioPlanState[]): Promise<void> {
    await this.db.executeTransaction(async () => {
      for (const state of states) {
        await this.runAsync("UPDATE scenarios SET is_active = ?, plan_from = ?, plan_until = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [
          state.is_active ? 1 : 0,
          state.plan_from,
          state.plan_until,
          state.id,
        ]);
      }
    });
  }

  /** Delete a scenario and its associated forecast items */
  async deleteScenario(id: number): Promise<boolean> {
    // First delete all associated forecast items
    await this.runAsync(`DELETE FROM forecasts WHERE scenario_id = ?`, [id]);
    // Then delete the scenario
    await this.runAsync(`DELETE FROM scenarios WHERE id = ?`, [id]);
    return true;
  }

  // ==================== Forecast Item Queries for Scenarios ====================

  /** Get all forecast items for a specific scenario */
  async getScenarioForecasts(scenarioId: number): Promise<ForecastItem[]> {
    const query = `
      SELECT ${SCENARIO_FORECAST_COLUMNS}
      FROM forecasts f
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      WHERE f.scenario_id = ?
      ORDER BY f.target_month ASC, f.category ASC
    `;
    return await this.allAsync<ForecastItem>(query, [scenarioId]);
  }

  // Every active what-if's lines; the caller filters by month.
  async getActiveScenarioForecastsForMonth(_month: string): Promise<
    Array<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >
  > {
    const query = `
      SELECT ${SCENARIO_FORECAST_COLUMNS},
        ${SCENARIO_PLAN_START_SQL} as scenario_start_month,
        ${SCENARIO_PLAN_END_SQL} as scenario_end_month
      FROM forecasts f
      INNER JOIN scenarios s ON f.scenario_id = s.id
      WHERE s.is_active = true
        AND f.scenario_id IS NOT NULL
      ORDER BY f.category ASC
    `;
    return await this.allAsync<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >(query);
  }

  // Every active what-if's lines; the service filters by the range.
  async getActiveScenarioForecastsInRange(
    _startMonth: string,
    _endMonth: string
  ): Promise<
    Array<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >
  > {
    const query = `
      SELECT ${SCENARIO_FORECAST_COLUMNS},
        ${SCENARIO_PLAN_START_SQL} as scenario_start_month,
        ${SCENARIO_PLAN_END_SQL} as scenario_end_month
      FROM forecasts f
      INNER JOIN scenarios s ON f.scenario_id = s.id
      WHERE s.is_active = true
        AND f.scenario_id IS NOT NULL
      ORDER BY f.category ASC
    `;
    return await this.allAsync<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >(query);
  }

  /** Get all active scenario forecasts with their scenario details (for expanding recurring items) */
  async getAllActiveScenarioForecastsWithScenarios(): Promise<
    Array<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >
  > {
    const query = `
      SELECT ${SCENARIO_FORECAST_COLUMNS},
        ${SCENARIO_PLAN_START_SQL} as scenario_start_month,
        ${SCENARIO_PLAN_END_SQL} as scenario_end_month
      FROM forecasts f
      INNER JOIN scenarios s ON f.scenario_id = s.id
      WHERE s.is_active = true
        AND f.scenario_id IS NOT NULL
      ORDER BY f.target_month ASC, f.category ASC
    `;
    return await this.allAsync<
      ForecastItem & {
        scenario_start_month: string;
        scenario_end_month: string | null;
      }
    >(query);
  }
}
