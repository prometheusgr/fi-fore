import { DatabaseManager } from "../database/DatabaseManager";

/** SQL parameter types - values that can be bound to SQL queries */
export type SqlParam = string | number | boolean | null | Buffer;

/** Base repository class providing common database operations */
export abstract class BaseRepository {
  protected db: DatabaseManager;

  constructor(dbManager?: DatabaseManager) {
    if (!dbManager && !process.versions.electron) {
      throw new Error(
        "BaseRepository requires an explicit DatabaseManager in server mode — " +
          "defaulting to the singleton would silently read/write the wrong household's data.",
      );
    }
    this.db = dbManager || DatabaseManager.getInstance();
  }

  protected async runAsync(sql: string, params?: SqlParam[]): Promise<number> {
    return this.db.runAsync(sql, params);
  }

  protected async allAsync<T>(sql: string, params?: SqlParam[]): Promise<T[]> {
    return this.db.allAsync<T>(sql, params);
  }

  /** The stored spelling of a category, or the text as given when no category matches (#675) */
  protected async canonicalCategory(name: string): Promise<string> {
    const [row] = await this.allAsync<{ name: string }>(
      `SELECT name FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY name = ? DESC, id LIMIT 1;`,
      [name, name],
    );
    return row?.name ?? name;
  }

  protected async storesAccountNames(): Promise<boolean> {
    return this.db.storesAccountNames();
  }

  protected async getAsync<T>(sql: string, params?: SqlParam[]): Promise<T | null> {
    const rows = await this.db.allAsync<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }
}
