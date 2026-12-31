import { BaseRepository, SqlParam } from "./BaseRepository";
import { ConflictError } from "../errors/AppError";
import { REMOVED_FORECAST_KEEP_HOURS, RemovedForecastRepository } from "./RemovedForecastRepository";
import type { DatabaseManager } from "../database/DatabaseManager";

type Row = Record<string, SqlParam>;

interface ScenarioSnapshot {
  scenario: Row;
  forecastIds: number[];
}

const NOUN = "what-if";

/** A deleted what-if and its lines, kept as long as a removed plan item so the notice's Undo can bring them back (#2466) */
export class RemovedScenarioRepository extends BaseRepository {
  constructor(
    db: DatabaseManager,
    private readonly forecasts: RemovedForecastRepository,
  ) {
    super(db);
  }

  /** Deletes the what-if and its lines in one transaction; false if no such what-if. */
  async removeKeepingSnapshot(id: number): Promise<boolean> {
    return this.db.executeTransaction(async () => {
      const scenario = await this.getAsync<Row>("SELECT * FROM scenarios WHERE id = ?", [id]);
      if (!scenario) return false;
      const lines = await this.allAsync<{ id: number }>("SELECT id FROM forecasts WHERE scenario_id = ?", [id]);
      for (const line of lines) await this.forecasts.removeInTransaction(line.id);
      const snapshot: ScenarioSnapshot = { scenario, forecastIds: lines.map((line) => line.id) };
      await this.runAsync("DELETE FROM removed_scenarios WHERE removed_at < datetime('now', ?)", [`-${REMOVED_FORECAST_KEEP_HOURS} hours`]);
      await this.runAsync("INSERT OR REPLACE INTO removed_scenarios (scenario_id, snapshot) VALUES (?, ?)", [id, JSON.stringify(snapshot)]);
      await this.runAsync("DELETE FROM scenarios WHERE id = ?", [id]);
      return true;
    });
  }

  /** Puts the what-if back with its id, then each line with its links, all or nothing. */
  async restore(id: number): Promise<void> {
    await this.db.executeTransaction(async () => {
      const kept = await this.getAsync<{ snapshot: string }>("SELECT snapshot FROM removed_scenarios WHERE scenario_id = ?", [id]);
      if (!kept) throw new ConflictError(`This ${NOUN} can no longer be restored`);
      if (await this.getAsync("SELECT 1 FROM scenarios WHERE id = ?", [id])) {
        throw new ConflictError(`This ${NOUN} can't be restored: another what-if now uses its place`);
      }
      const snapshot = JSON.parse(kept.snapshot) as ScenarioSnapshot;
      await this.forecasts.insertRow("scenarios", snapshot.scenario);
      for (const forecastId of snapshot.forecastIds) await this.forecasts.restoreInTransaction(forecastId, async () => {}, NOUN);
      await this.runAsync("DELETE FROM removed_scenarios WHERE scenario_id = ?", [id]);
    });
  }
}
