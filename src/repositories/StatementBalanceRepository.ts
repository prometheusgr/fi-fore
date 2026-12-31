import {
  StatementBalance,
  StatementBalanceWithAccount,
  StatementBalanceInput,
} from "../models/StatementBalance";
import { BaseRepository, SqlParam } from "./BaseRepository";

type StatementBalanceRow = {
  id: number;
  account_id: number;
  statement_date: string;
  balance: number;
  notes?: string;
  created_at?: string;
  updated_at?: string;
};

type StatementBalanceWithAccountRow = StatementBalanceRow & {
  account_name?: string;
  account_type?: string;
};

export class StatementBalanceRepository extends BaseRepository {
  /** Get all statement balances */
  async getAllStatementBalances(): Promise<StatementBalanceWithAccount[]> {
    const rows = await this.allAsync<StatementBalanceWithAccountRow>(`
      SELECT 
        sb.id,
        sb.account_id,
        sb.statement_date,
        sb.balance,
        sb.notes,
        sb.created_at,
        sb.updated_at,
        a.name as account_name,
        a.account_type
      FROM statement_balances sb
      LEFT JOIN accounts a ON a.id = sb.account_id
      ORDER BY sb.statement_date DESC, a.name;
    `);

    return rows.map((row) => ({
      id: Number(row.id),
      account_id: Number(row.account_id),
      statement_date: row.statement_date,
      balance: Number(row.balance),
      notes: row.notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
      account_name: row.account_name,
      account_type: row.account_type,
    }));
  }

  /** Get statement balances for a specific account */
  async getStatementBalancesByAccount(
    accountId: number
  ): Promise<StatementBalance[]> {
    const rows = await this.allAsync<StatementBalanceRow>(
      `
      SELECT 
        id, account_id, statement_date, balance, notes, created_at, updated_at
      FROM statement_balances
      WHERE account_id = ?
      ORDER BY statement_date DESC;
    `,
      [accountId]
    );

    return rows.map((row) => ({
      id: Number(row.id),
      account_id: Number(row.account_id),
      statement_date: row.statement_date,
      balance: Number(row.balance),
      notes: row.notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  /** Get a single statement balance by ID */
  async getStatementBalanceById(id: number): Promise<StatementBalance | null> {
    const row = await this.getAsync<StatementBalanceRow>(
      `
      SELECT 
        id, account_id, statement_date, balance, notes, created_at, updated_at
      FROM statement_balances
      WHERE id = ?;
    `,
      [id]
    );

    if (!row) return null;

    return {
      id: Number(row.id),
      account_id: Number(row.account_id),
      statement_date: row.statement_date,
      balance: Number(row.balance),
      notes: row.notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  /** Get the most recent statement balance for an account */
  async getLatestStatementBalance(
    accountId: number
  ): Promise<StatementBalance | null> {
    const row = await this.getAsync<StatementBalanceRow>(
      `
      SELECT 
        id, account_id, statement_date, balance, notes, created_at, updated_at
      FROM statement_balances
      WHERE account_id = ?
      ORDER BY statement_date DESC
      LIMIT 1;
    `,
      [accountId]
    );

    if (!row) return null;

    return {
      id: Number(row.id),
      account_id: Number(row.account_id),
      statement_date: row.statement_date,
      balance: Number(row.balance),
      notes: row.notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  /** Create a new statement balance */
  async createStatementBalance(data: StatementBalanceInput): Promise<number> {
    await this.runAsync(
      `
      INSERT INTO statement_balances (account_id, statement_date, balance, notes, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP);
    `,
      [data.account_id, data.statement_date, data.balance, data.notes || null]
    );

    const result = await this.getAsync<{ id: number }>(
      `SELECT id FROM statement_balances WHERE account_id = ? AND statement_date = ?;`,
      [data.account_id, data.statement_date]
    );

    return Number(result!.id);
  }

  /** Update an existing statement balance */
  async updateStatementBalance(
    id: number,
    data: Partial<StatementBalanceInput>
  ): Promise<void> {
    const updates: string[] = [];
    const params: SqlParam[] = [];

    if (data.statement_date !== undefined) {
      updates.push("statement_date = ?");
      params.push(data.statement_date);
    }
    if (data.balance !== undefined) {
      updates.push("balance = ?");
      params.push(data.balance);
    }
    if (data.notes !== undefined) {
      updates.push("notes = ?");
      params.push(data.notes);
    }

    if (updates.length === 0) return;

    updates.push("updated_at = CURRENT_TIMESTAMP");
    params.push(id);

    await this.runAsync(
      `
      UPDATE statement_balances 
      SET ${updates.join(", ")}
      WHERE id = ?;
    `,
      params
    );
  }

  /** Delete a statement balance */
  async deleteStatementBalance(id: number): Promise<void> {
    await this.runAsync(
      `
      DELETE FROM statement_balances WHERE id = ?;
    `,
      [id]
    );
  }

  /** Get statement balance for a specific account and date */
  async getByAccountAndDate(
    accountId: number,
    statementDate: string
  ): Promise<StatementBalance | null> {
    const row = await this.getAsync<StatementBalanceRow>(
      `
      SELECT
        id, account_id, statement_date, balance, notes, created_at, updated_at
      FROM statement_balances
      WHERE account_id = ? AND statement_date = ?;
    `,
      [accountId, statementDate]
    );

    if (!row) return null;

    return {
      id: Number(row.id),
      account_id: Number(row.account_id),
      statement_date: row.statement_date,
      balance: Number(row.balance),
      notes: row.notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  /** Check if a statement balance exists for an account and date */
  async existsForAccountAndDate(
    accountId: number,
    statementDate: string
  ): Promise<boolean> {
    const result = await this.getAsync<{ count: number }>(
      `
      SELECT COUNT(*) as count 
      FROM statement_balances 
      WHERE account_id = ? AND statement_date = ?;
    `,
      [accountId, statementDate]
    );

    return Number(result?.count) > 0;
  }
}
