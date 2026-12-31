import {
  CsvColumnMapping,
  CsvColumnMappingRow,
} from "../models/CsvColumnMapping";
import { BaseRepository } from "./BaseRepository";

export class CsvColumnMappingRepository extends BaseRepository {
  async getByAccountId(accountId: number): Promise<CsvColumnMapping | null> {
    const row = await this.getAsync<CsvColumnMappingRow>(
      `SELECT *
       FROM csv_column_mappings
       WHERE account_id = ?
       ORDER BY updated_at DESC, created_at DESC, id DESC
       LIMIT 1;`,
      [accountId],
    );

    if (!row) return null;
    return this.toMapping(row);
  }

  async getById(id: number): Promise<CsvColumnMapping | null> {
    const row = await this.getAsync<CsvColumnMappingRow>(
      `SELECT * FROM csv_column_mappings WHERE id = ?;`,
      [id],
    );

    if (!row) return null;
    return this.toMapping(row);
  }

  async getMultiAccountMappings(): Promise<CsvColumnMapping[]> {
    const rows = await this.allAsync<CsvColumnMappingRow>(
      `SELECT * FROM csv_column_mappings
       WHERE account_column IS NOT NULL
       ORDER BY updated_at DESC, id DESC;`,
    );
    return rows.map((row) => this.toMapping(row));
  }

  async getAll(): Promise<CsvColumnMapping[]> {
    const rows = await this.allAsync<CsvColumnMappingRow>(
      `SELECT m.*, a.name as account_name
       FROM csv_column_mappings m
       LEFT JOIN accounts a ON m.account_id = a.id
       WHERE m.account_id IS NULL OR a.id IS NOT NULL
       ORDER BY a.name, m.mapping_name, m.updated_at DESC, m.created_at DESC, m.id DESC;`,
    );

    return rows.map((row) => this.toMapping(row));
  }

  async save(
    mapping: Omit<CsvColumnMapping, "id" | "created_at" | "updated_at">,
  ): Promise<number> {
    const result = await this.getAsync<{ id: number }>(
      `INSERT INTO csv_column_mappings
        (account_id, mapping_name, date_column, date_format, description_columns,
         amount_column, debit_column, credit_column, type_indicator_column,
         invert_sign, category_column, balance_column, skip_header_rows,
         account_column, account_value_matches)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id;`,
      [
        mapping.account_id,
        mapping.mapping_name,
        mapping.date_column,
        mapping.date_format,
        JSON.stringify(mapping.description_columns),
        mapping.amount_column,
        mapping.debit_column,
        mapping.credit_column,
        mapping.type_indicator_column,
        mapping.invert_sign,
        mapping.category_column,
        mapping.balance_column,
        mapping.skip_header_rows,
        mapping.account_column ?? null,
        JSON.stringify(mapping.account_value_matches ?? {}),
      ],
    );

    if (!result) throw new Error("Failed to save CSV column mapping");
    return Number(result.id);
  }

  async update(
    id: number,
    mapping: Partial<
      Omit<CsvColumnMapping, "id" | "created_at" | "updated_at">
    >,
  ): Promise<void> {
    const fields: string[] = [];
    const values: (string | number | boolean | null)[] = [];

    if (mapping.mapping_name !== undefined) {
      fields.push("mapping_name = ?");
      values.push(mapping.mapping_name);
    }
    if (mapping.date_column !== undefined) {
      fields.push("date_column = ?");
      values.push(mapping.date_column);
    }
    if (mapping.date_format !== undefined) {
      fields.push("date_format = ?");
      values.push(mapping.date_format);
    }
    if (mapping.description_columns !== undefined) {
      fields.push("description_columns = ?");
      values.push(JSON.stringify(mapping.description_columns));
    }
    if (mapping.amount_column !== undefined) {
      fields.push("amount_column = ?");
      values.push(mapping.amount_column);
    }
    if (mapping.debit_column !== undefined) {
      fields.push("debit_column = ?");
      values.push(mapping.debit_column);
    }
    if (mapping.credit_column !== undefined) {
      fields.push("credit_column = ?");
      values.push(mapping.credit_column);
    }
    if (mapping.type_indicator_column !== undefined) {
      fields.push("type_indicator_column = ?");
      values.push(mapping.type_indicator_column);
    }
    if (mapping.invert_sign !== undefined) {
      fields.push("invert_sign = ?");
      values.push(mapping.invert_sign);
    }
    if (mapping.category_column !== undefined) {
      fields.push("category_column = ?");
      values.push(mapping.category_column);
    }
    if (mapping.balance_column !== undefined) {
      fields.push("balance_column = ?");
      values.push(mapping.balance_column);
    }
    if (mapping.skip_header_rows !== undefined) {
      fields.push("skip_header_rows = ?");
      values.push(mapping.skip_header_rows);
    }

    if (mapping.account_column !== undefined) {
      fields.push("account_column = ?");
      values.push(mapping.account_column);
    }
    if (mapping.account_value_matches !== undefined) {
      fields.push("account_value_matches = ?");
      values.push(JSON.stringify(mapping.account_value_matches));
    }

    if (fields.length === 0) return;

    fields.push("updated_at = CURRENT_TIMESTAMP");
    values.push(id);

    await this.runAsync(
      `UPDATE csv_column_mappings SET ${fields.join(", ")} WHERE id = ?;`,
      values,
    );
  }

  async delete(id: number): Promise<void> {
    await this.runAsync(`DELETE FROM csv_column_mappings WHERE id = ?;`, [id]);
  }

  private toMapping(row: CsvColumnMappingRow): CsvColumnMapping {
    return {
      ...row,
      id: Number(row.id),
      account_id: row.account_id !== null ? Number(row.account_id) : null,
      date_column: Number(row.date_column),
      description_columns: JSON.parse(row.description_columns),
      amount_column:
        row.amount_column !== null ? Number(row.amount_column) : null,
      debit_column: row.debit_column !== null ? Number(row.debit_column) : null,
      credit_column:
        row.credit_column !== null ? Number(row.credit_column) : null,
      type_indicator_column:
        row.type_indicator_column !== null
          ? Number(row.type_indicator_column)
          : null,
      invert_sign: Boolean(row.invert_sign),
      category_column:
        row.category_column !== null ? Number(row.category_column) : null,
      balance_column:
        row.balance_column !== null ? Number(row.balance_column) : null,
      skip_header_rows: Number(row.skip_header_rows),
      account_column:
        row.account_column != null ? Number(row.account_column) : null,
      account_value_matches: JSON.parse(row.account_value_matches || "{}"),
    };
  }
}
