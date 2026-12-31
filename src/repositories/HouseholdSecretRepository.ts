import { BaseRepository } from "./BaseRepository";

/** Ciphertext only; encryption is the SecretStore's job. */
export class HouseholdSecretRepository extends BaseRepository {
  async get(name: string): Promise<Buffer | null> {
    const row = await this.getAsync<{ ciphertext: Buffer }>(
      `SELECT ciphertext FROM household_secrets WHERE name = ?;`,
      [name],
    );
    return row ? Buffer.from(row.ciphertext) : null;
  }

  async set(name: string, ciphertext: Buffer): Promise<void> {
    await this.runAsync(
      `INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)
       ON CONFLICT(name) DO UPDATE SET ciphertext = excluded.ciphertext, created_at = CURRENT_TIMESTAMP;`,
      [name, ciphertext],
    );
  }

  /** Swaps in `next` only while the row still holds `current`, so a newer save isn't overwritten. */
  async replace(name: string, current: Buffer, next: Buffer): Promise<void> {
    await this.runAsync(
      `UPDATE household_secrets SET ciphertext = ? WHERE name = ? AND ciphertext = ?;`,
      [next, name, current],
    );
  }

  async delete(name: string): Promise<void> {
    await this.runAsync(`DELETE FROM household_secrets WHERE name = ?;`, [name]);
  }
}
