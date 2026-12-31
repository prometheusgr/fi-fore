import { BaseRepository, SqlParam } from "./BaseRepository";
import { ConflictError } from "../errors/AppError";

type Row = Record<string, SqlParam>;

interface ForecastSnapshot {
  forecast: Row;
  links: Record<string, Row[]>;
  // Snapshots from before pointers were kept name transfers only.
  transferIds?: number[];
  pointers?: Record<string, SqlParam[]>;
}

// The rows a forecast's delete cascades away, keyed by the column that points at it.
const CASCADED_LINKS = [
  { table: "reconciliation_matches", key: "forecast_item_id" },
  { table: "forecast_delays", key: "forecast_id" },
  { table: "forecast_cancellations", key: "forecast_id" },
  { table: "forecast_reviews", key: "forecast_id" },
  { table: "forecast_labels", key: "forecast_id" },
] as const;

// Rows whose delete sets their pointer to NULL; restore points them back at the forecast.
const SET_NULL_POINTERS = [
  { table: "transfers", key: "id", column: "forecast_item_id" },
  { table: "loans", key: "account_id", column: "payment_forecast_id" },
  { table: "savings_goals", key: "id", column: "forecast_id" },
] as const;

// Undo lives in a notice of seconds; a day outlasts any page left open, then the snapshot is dropped.
export const REMOVED_FORECAST_KEEP_HOURS = 24;

const isConstraintError = (err: unknown): boolean =>
  typeof (err as { code?: unknown })?.code === "string" &&
  (err as { code: string }).code.startsWith("SQLITE_CONSTRAINT");

export class RemovedForecastRepository extends BaseRepository {
  /** Deletes the forecast and keeps what the delete takes with it, in one transaction; false if no such forecast. */
  async removeKeepingSnapshot(id: number): Promise<boolean> {
    return this.db.executeTransaction(() => this.removeInTransaction(id));
  }

  /** removeKeepingSnapshot's work, for a caller already inside a transaction */
  async removeInTransaction(id: number): Promise<boolean> {
    const forecast = await this.getAsync<Row>("SELECT * FROM forecasts WHERE id = ?", [id]);
    if (!forecast) return false;
    const links: Record<string, Row[]> = {};
    for (const { table, key } of CASCADED_LINKS) {
      links[table] = await this.allAsync<Row>(`SELECT * FROM ${table} WHERE ${key} = ?`, [id]);
    }
    const pointers: Record<string, SqlParam[]> = {};
    for (const { table, key, column } of SET_NULL_POINTERS) {
      const rows = await this.allAsync<Row>(`SELECT ${key} FROM ${table} WHERE ${column} = ?`, [id]);
      pointers[table] = rows.map((row) => row[key]);
    }
    const snapshot: ForecastSnapshot = { forecast, links, pointers };
    await this.runAsync("DELETE FROM removed_forecasts WHERE removed_at < datetime('now', ?)", [
      `-${REMOVED_FORECAST_KEEP_HOURS} hours`,
    ]);
    await this.runAsync("INSERT OR REPLACE INTO removed_forecasts (forecast_id, snapshot) VALUES (?, ?)", [
      id,
      JSON.stringify(snapshot),
    ]);
    await this.runAsync("DELETE FROM forecasts WHERE id = ?", [id]);
    return true;
  }

  /** Puts the forecast back with its id and links, all or nothing; guard runs first inside the transaction. */
  async restore(id: number, guard: (forecast: Row) => Promise<void>, noun = "budget"): Promise<void> {
    await this.db.executeTransaction(() => this.restoreInTransaction(id, guard, noun));
  }

  /** restore's work, for a caller already inside a transaction */
  async restoreInTransaction(id: number, guard: (forecast: Row) => Promise<void>, noun = "budget"): Promise<void> {
    const kept = await this.getAsync<{ snapshot: string }>(
      "SELECT snapshot FROM removed_forecasts WHERE forecast_id = ?",
      [id],
    );
    if (!kept) throw new ConflictError(`This ${noun} can no longer be restored`);
    const snapshot = JSON.parse(kept.snapshot) as ForecastSnapshot;
    await guard(snapshot.forecast);
    await this.refuseTakenLinks(id, snapshot, noun);
    try {
      await this.insertRow("forecasts", await this.withLiveCard(id, snapshot.forecast));
      for (const { table } of CASCADED_LINKS) {
        for (const row of snapshot.links[table] ?? []) await this.insertRow(table, row);
      }
    } catch (err) {
      if (isConstraintError(err)) {
        throw new ConflictError(`This ${noun} can't be restored: data it was linked to has changed since`);
      }
      throw err;
    }
    const pointers = snapshot.pointers ?? { transfers: snapshot.transferIds ?? [] };
    for (const { table, key, column } of SET_NULL_POINTERS) {
      for (const value of pointers[table] ?? []) {
        await this.runAsync(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ? AND ${column} IS NULL`, [id, value]);
      }
    }
    await this.runAsync("DELETE FROM removed_forecasts WHERE forecast_id = ?", [id]);
  }

  private async refuseTakenLinks(id: number, snapshot: ForecastSnapshot, noun: string): Promise<void> {
    if (await this.getAsync("SELECT 1 FROM forecasts WHERE id = ?", [id])) {
      throw new ConflictError(`This ${noun} can't be restored: another plan item now uses its place`);
    }
    const matched = (snapshot.links.reconciliation_matches ?? []).map((m) => Number(m.transaction_id));
    if (matched.length === 0) return;
    const elsewhere = await this.getAsync(
      `SELECT 1 FROM reconciliation_matches WHERE transaction_id IN (${matched.map(() => "?").join(", ")})`,
      matched,
    );
    if (elsewhere) {
      throw new ConflictError(`This ${noun} can't be restored: a charge it covered is now matched elsewhere`);
    }
  }

  // A card deleted since leaves the item with no card, as ON DELETE SET NULL would have; a newer account may reuse its id (#1908).
  private async withLiveCard(id: number, forecast: Row): Promise<Row> {
    if (forecast.card_account_id == null) return forecast;
    const live = await this.getAsync(
      `SELECT 1 FROM accounts a JOIN removed_forecasts r ON r.forecast_id = ?
       WHERE a.id = ? AND a.account_type = 'credit' AND a.created_at <= r.removed_at`,
      [id, forecast.card_account_id],
    );
    return live ? forecast : { ...forecast, card_account_id: null };
  }

  // Columns come from the live table, so a snapshot can't name one that doesn't exist.
  async insertRow(table: string, row: Row): Promise<void> {
    const live = await this.allAsync<{ name: string }>(`PRAGMA table_info(${table})`);
    const columns = live.map((c) => c.name).filter((name) => name in row);
    await this.runAsync(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      columns.map((name) => row[name]),
    );
  }
}
