import { Bank } from "../models/Bank";
import { Account } from "../models/Account";
import { BaseRepository } from "./BaseRepository";

export class BankRepository extends BaseRepository {
  async create(bank: Pick<Bank, "name" | "url">): Promise<number> {
    await this.runAsync(
      `INSERT INTO banks (name, url) VALUES (?, ?);`,
      [bank.name, bank.url ?? null]
    );

    const result = await this.getAsync<{ id: number }>(
      `SELECT id FROM banks WHERE name = ? ORDER BY id DESC LIMIT 1;`,
      [bank.name]
    );

    if (!result) throw new Error("Failed to create bank");
    return Number(result.id);
  }

  async getById(id: number): Promise<Bank | null> {
    const row = await this.getAsync<Bank>(`SELECT * FROM banks WHERE id = ?;`, [id]);
    if (!row) return null;
    return this.toBank(row);
  }

  /** Case-insensitive; the oldest bank wins when several share the name. */
  async getByName(name: string): Promise<Bank | null> {
    const row = await this.getAsync<Bank>(`SELECT * FROM banks WHERE LOWER(name) = LOWER(?) ORDER BY id LIMIT 1;`, [name]);
    return row ? this.toBank(row) : null;
  }

  async getAll(): Promise<Bank[]> {
    const rows = await this.allAsync<Bank>(`SELECT * FROM banks ORDER BY name;`);
    return rows.map((r) => this.toBank(r));
  }

  async update(id: number, fields: Partial<Pick<Bank, "name" | "url">>): Promise<void> {
    const parts: string[] = [];
    const values: (string | null)[] = [];

    if (fields.name !== undefined) {
      parts.push("name = ?");
      values.push(fields.name);
    }
    if (fields.url !== undefined) {
      parts.push("url = ?");
      values.push(fields.url);
    }

    if (parts.length === 0) return;

    parts.push("updated_at = CURRENT_TIMESTAMP");
    values.push(String(id));

    await this.runAsync(
      `UPDATE banks SET ${parts.join(", ")} WHERE id = ?;`,
      values
    );
  }

  async delete(id: number): Promise<void> {
    // Unlink accounts before deleting
    await this.runAsync(`UPDATE accounts SET bank_id = NULL WHERE bank_id = ?;`, [id]);
    await this.runAsync(`DELETE FROM banks WHERE id = ?;`, [id]);
  }

  async getAccountsForBank(bankId: number): Promise<Account[]> {
    return this.allAsync<Account>(
      `SELECT * FROM accounts WHERE bank_id = ? ORDER BY name;`,
      [bankId]
    );
  }

  private toBank(row: Bank): Bank {
    return {
      ...row,
      id: Number(row.id),
    };
  }
}
