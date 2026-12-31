import type { SimpleFinRequestKind } from "../models/SimpleFinUsage";
import { BaseRepository } from "./BaseRepository";

export interface SimpleFinRequestRow {
  requested_at: string;
  kind: SimpleFinRequestKind;
  http_status: number | null;
  warned: number;
}

export class SimpleFinRequestRepository extends BaseRepository {
  /** Names the household's log: every container built for one household reads the same database file. */
  ledger(): string {
    return this.db.getDatabasePath();
  }

  async add(row: SimpleFinRequestRow): Promise<void> {
    await this.runAsync(
      `INSERT INTO simplefin_requests (requested_at, kind, http_status, warned) VALUES (?, ?, ?, ?);`,
      [row.requested_at, row.kind, row.http_status, row.warned],
    );
  }

  /** Requests strictly after `since`, oldest first. */
  async listAfter(since: string): Promise<SimpleFinRequestRow[]> {
    return this.allAsync<SimpleFinRequestRow>(
      `SELECT requested_at, kind, http_status, warned FROM simplefin_requests WHERE requested_at > ? ORDER BY requested_at, id;`,
      [since],
    );
  }

  async deleteAll(): Promise<void> {
    await this.runAsync(`DELETE FROM simplefin_requests;`);
  }

  async deleteBefore(before: string): Promise<void> {
    await this.runAsync(`DELETE FROM simplefin_requests WHERE requested_at < ?;`, [before]);
  }
}
