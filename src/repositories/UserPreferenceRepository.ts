import { UserPreference } from "../models/UserPreference";
import { DatabaseManager } from "../database/DatabaseManager";
import { BaseRepository } from "./BaseRepository";

export class UserPreferenceRepository extends BaseRepository {
  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
  }

  /** Find a preference by its key */
  async findByKey(key: string): Promise<UserPreference | null> {
    const rows = await this.allAsync<UserPreference>(
      `SELECT id, preference_key, preference_value, display_name, description, created_at, updated_at
       FROM user_preferences
       WHERE preference_key = ?`,
      [key],
    );

    if (rows.length === 0) {
      return null;
    }

    return {
      ...rows[0],
      id: Number(rows[0].id),
    };
  }

  /** Create a new preference */
  async create(
    key: string,
    value: string,
    displayName?: string | null,
    description?: string | null,
  ): Promise<UserPreference> {
    await this.runAsync(
      `INSERT INTO user_preferences (preference_key, preference_value, display_name, description)
       VALUES (?, ?, ?, ?)`,
      [key, value, displayName || null, description || null],
    );

    const created = await this.findByKey(key);
    if (!created) {
      throw new Error(`Failed to create preference with key: ${key}`);
    }

    return created;
  }

  /** Update an existing preference value */
  async update(key: string, value: string): Promise<void> {
    await this.runAsync(
      `UPDATE user_preferences
       SET preference_value = ?, updated_at = CURRENT_TIMESTAMP
       WHERE preference_key = ?`,
      [value, key],
    );

    const updated = await this.findByKey(key);
    if (!updated) {
      throw new Error(
        `Preference key not found: ${key}. Cannot update non-existent preference.`,
      );
    }
  }

  /** Writes the key only when absent, in one statement, so concurrent first writes keep the first; true when it wrote */
  async insertIfAbsent(key: string, value: string): Promise<boolean> {
    const changes = await this.runAsync(
      "INSERT INTO user_preferences (preference_key, preference_value) VALUES (?, ?) ON CONFLICT(preference_key) DO NOTHING",
      [key, value],
    );
    return changes > 0;
  }

  async deleteByKey(key: string): Promise<void> {
    await this.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", [key]);
  }

  /** Get all preferences */
  async findAll(): Promise<UserPreference[]> {
    const rows = await this.allAsync<UserPreference>(
      `SELECT id, preference_key, preference_value, display_name, description, created_at, updated_at
       FROM user_preferences
       ORDER BY preference_key`,
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
    }));
  }

  // One statement, so a racing insert of the same key can't fail it; display name and description apply only on insert.
  async upsert(
    key: string,
    value: string,
    displayName?: string | null,
    description?: string | null,
  ): Promise<UserPreference> {
    await this.runAsync(
      `INSERT INTO user_preferences (preference_key, preference_value, display_name, description)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(preference_key) DO UPDATE SET preference_value = excluded.preference_value, updated_at = CURRENT_TIMESTAMP`,
      [key, value, displayName || null, description || null],
    );
    return (await this.findByKey(key))!;
  }
}
