import type { OwnedAsset, OwnedAssetFields } from "../models/OwnedAsset";
import { BaseRepository } from "./BaseRepository";

const COLUMNS = "id, kind, name, value, value_month, loan_account_id, growth_rate, purchase_month, address, vehicle_year, vehicle_make, vehicle_model";

export class OwnedAssetRepository extends BaseRepository {
  async inTransaction<T>(operations: () => Promise<T>): Promise<T> {
    return this.db.executeTransaction(operations);
  }

  async getAll(): Promise<OwnedAsset[]> {
    return this.allAsync<OwnedAsset>(`SELECT ${COLUMNS} FROM owned_assets ORDER BY id;`);
  }

  async getById(id: number): Promise<OwnedAsset | null> {
    return this.getAsync<OwnedAsset>(`SELECT ${COLUMNS} FROM owned_assets WHERE id = ?;`, [id]);
  }

  async create(fields: OwnedAssetFields, growthRate: number | null = null): Promise<number> {
    const [row] = await this.allAsync<{ id: number }>(
      `INSERT INTO owned_assets (kind, name, value, value_month, loan_account_id, growth_rate, purchase_month, address, vehicle_year, vehicle_make, vehicle_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id;`,
      [fields.kind, fields.name, fields.value, fields.value_month, fields.loan_account_id, growthRate, fields.purchase_month, fields.address, fields.vehicle_year, fields.vehicle_make, fields.vehicle_model],
    );
    return row.id;
  }

  async update(id: number, fields: OwnedAssetFields): Promise<void> {
    await this.runAsync(
      `UPDATE owned_assets SET kind = ?, name = ?, value = ?, value_month = ?, loan_account_id = ?, purchase_month = ?, address = ?, vehicle_year = ?, vehicle_make = ?, vehicle_model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`,
      [fields.kind, fields.name, fields.value, fields.value_month, fields.loan_account_id, fields.purchase_month, fields.address, fields.vehicle_year, fields.vehicle_make, fields.vehicle_model, id],
    );
  }

  async setGrowthRate(id: number, rate: number | null): Promise<void> {
    await this.runAsync(`UPDATE owned_assets SET growth_rate = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`, [rate, id]);
  }

  async setLoanAccountId(id: number, loanAccountId: number | null): Promise<void> {
    await this.runAsync(`UPDATE owned_assets SET loan_account_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`, [loanAccountId, id]);
  }

  async clearLoanAccountId(loanAccountId: number): Promise<void> {
    await this.runAsync(`UPDATE owned_assets SET loan_account_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE loan_account_id = ?;`, [loanAccountId]);
  }

  async findByLoanAccountId(loanAccountId: number): Promise<OwnedAsset | null> {
    return this.getAsync<OwnedAsset>(`SELECT ${COLUMNS} FROM owned_assets WHERE loan_account_id = ? LIMIT 1;`, [loanAccountId]);
  }

  async delete(id: number): Promise<void> {
    await this.runAsync(`DELETE FROM owned_assets WHERE id = ?;`, [id]);
  }
}
