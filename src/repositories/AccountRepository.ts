import { Account, AccountImportSettings, AccountType, AccountImportStatus, AccountWithStats, UnlinkedAccountName } from "../models/Account";
import type { ImportRoute } from "../models/AccountUpdate";
import { BaseRepository } from "./BaseRepository";

type AccountImportStatusRow = {
  account_id: number;
  account_name: string;
  account_type: AccountType;
  last_transaction_date: string | null;
  last_imported_date: string | null;
  last_synced_at?: unknown;
  source: string | null;
  sync_status: string | null;
  last_error: string | null;
  closed_on: string | null;
  last_import_route: ImportRoute | null;
  is_loan: boolean;
};

type AccountWithStatsRow = {
  id: number;
  name: string;
  account_type: AccountType;
  bank_id: number | null;
  created_at?: string;
  updated_at?: string;
  transaction_count: number;
  total_balance: number;
  latest_statement_date?: string;
  latest_statement_balance?: number;
  bank_opening_balance: number | null;
  bank_balance_date: string | null;
  bank_beyond_ledger: number | null;
  closed_on: string | null;
  growth_rate: number | null;
  auto_reconcile: number | null;
  default_category_id: number | null;
};

export interface MonthEndBankGap {
  account_id: number;
  month: string;
  gap: number;
}

// A snapshot's balance, less its pending, beyond the rows it could hold: through its day, less that day's rows imported after it (#1972).
const BEYOND_LEDGER = `s.balance - s.pending_total - COALESCE((SELECT SUM(t2.amount) FROM transactions t2
  WHERE t2.account_id = s.account_id AND substr(t2.date, 1, 10) <= s.balance_date
    AND NOT (substr(t2.date, 1, 10) = s.balance_date AND t2.created_at > s.updated_at)), 0)`;

const OPENING = `(SELECT o.opening_balance FROM bank_balance_snapshots o
  WHERE o.account_id = s.account_id AND o.opening_balance IS NOT NULL ORDER BY o.balance_date LIMIT 1)`;

// SQLite hands back 0/1 and a bare integer; the account carries a boolean and an id.
function importSettingsOf(row: { auto_reconcile?: unknown; default_category_id?: unknown }): Pick<Account, "auto_reconcile" | "default_category_id"> {
  return {
    auto_reconcile: Boolean(row.auto_reconcile),
    default_category_id: row.default_category_id == null ? null : Number(row.default_category_id),
  };
}

const roundCents = (amount: number) => Math.round(amount * 100) / 100;

export class AccountRepository extends BaseRepository {
  /** Check if any accounts exist without fetching all rows */
  async hasAnyAccounts(): Promise<boolean> {
    const row = await this.getAsync<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM accounts;`
    );
    return (row?.cnt ?? 0) > 0;
  }

  /** Get all accounts */
  async getAllAccounts(): Promise<Account[]> {
    const rows = await this.allAsync<Account>(`
      SELECT id, name, account_type, bank_id, closed_on, growth_rate, auto_reconcile, default_category_id, created_at, updated_at
      FROM accounts
      ORDER BY name;
    `);

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      account_type: row.account_type,
      bank_id: row.bank_id != null ? Number(row.bank_id) : null,
      closed_on: row.closed_on ?? null,
      ...importSettingsOf(row),
    }));
  }

  /** Get import status per account: last transaction date and last imported date */
  async getAccountImportStatuses(): Promise<AccountImportStatus[]> {
    const rows = await this.allAsync<AccountImportStatusRow>(`
      SELECT
        a.id as account_id,
        a.name as account_name,
        a.account_type,
        a.closed_on,
        a.last_import_route,
        EXISTS (SELECT 1 FROM loans l WHERE l.account_id = a.id) as is_loan,
        CAST(MAX(t.date) AS VARCHAR) as last_transaction_date,
        CASE
          WHEN MAX(t.created_at) IS NULL THEN a.last_imported_at
          WHEN a.last_imported_at IS NULL THEN MAX(t.created_at)
          WHEN MAX(t.created_at) >= a.last_imported_at THEN MAX(t.created_at)
          ELSE a.last_imported_at
        END as last_imported_date,
        c.last_synced_at as last_synced_at,
        c.provider as source,
        c.sync_status as sync_status,
        c.last_error as last_error
      FROM accounts a
      LEFT JOIN transactions t ON a.id = t.account_id
      LEFT JOIN bank_live_connections c ON c.account_id = a.id
      GROUP BY a.id, a.name, a.account_type, a.closed_on, a.last_imported_at, a.last_import_route, c.last_synced_at, c.provider, c.sync_status, c.last_error
      ORDER BY a.name;
    `);

    return rows.map((row) => ({
      account_id: Number(row.account_id),
      account_name: row.account_name,
      account_type: row.account_type as AccountType,
      last_transaction_date: row.last_transaction_date || null,
      last_imported_date: row.last_imported_date || null,
      last_synced_at: row.last_synced_at ? String(row.last_synced_at) : null,
      source: row.source || null,
      sync_status: row.sync_status || null,
      last_error: row.last_error || null,
      closed_on: row.closed_on ?? null,
      import_route: row.last_import_route ?? null,
      is_loan: Boolean(row.is_loan),
    }));
  }

  /** Get all accounts with transaction statistics */
  async getAllAccountsWithStats(): Promise<AccountWithStats[]> {
    const rows = await this.allAsync<AccountWithStatsRow>(`
      WITH latest_statements AS (
        SELECT 
          account_id,
          statement_date,
          balance,
          ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY statement_date DESC) as rn
        FROM statement_balances
      )
      SELECT 
        a.id, 
        a.name, 
        a.account_type,
        a.bank_id,
        a.closed_on,
        a.growth_rate,
        a.auto_reconcile,
        a.default_category_id,
        a.created_at,
        a.updated_at,
        COUNT(t.id) as transaction_count,
        COALESCE(SUM(t.amount), 0) as total_balance,
        ls.statement_date as latest_statement_date,
        ls.balance as latest_statement_balance,
        (SELECT o.opening_balance FROM bank_balance_snapshots o
          WHERE o.account_id = a.id AND o.opening_balance IS NOT NULL
          ORDER BY o.balance_date LIMIT 1) as bank_opening_balance,
        (SELECT MAX(l.balance_date) FROM bank_balance_snapshots l WHERE l.account_id = a.id) as bank_balance_date,
        (SELECT ${BEYOND_LEDGER} FROM bank_balance_snapshots s
          WHERE s.account_id = a.id ORDER BY s.balance_date DESC LIMIT 1) as bank_beyond_ledger
      FROM accounts a
      LEFT JOIN transactions t ON a.id = t.account_id
      LEFT JOIN latest_statements ls ON ls.account_id = a.id AND ls.rn = 1
      GROUP BY a.id, a.name, a.account_type, a.bank_id, a.closed_on, a.growth_rate, a.auto_reconcile, a.default_category_id, a.created_at, a.updated_at,
               ls.statement_date, ls.balance
      ORDER BY a.name;
    `);

    return rows.map((row) => {
      const total_balance = Number(row.total_balance);
      const latest_statement_balance =
        row.latest_statement_balance == null ? undefined : Number(row.latest_statement_balance);

      return {
        id: Number(row.id),
        name: row.name,
        account_type: row.account_type,
        bank_id: row.bank_id ?? null,
        closed_on: row.closed_on ?? null,
        growth_rate: row.growth_rate === null || row.growth_rate === undefined ? null : Number(row.growth_rate),
        ...importSettingsOf(row),
        created_at: row.created_at,
        updated_at: row.updated_at,
        transaction_count: Number(row.transaction_count),
        total_balance,
        latest_statement_date: row.latest_statement_date,
        latest_statement_balance,
        bank_opening_balance: row.bank_opening_balance === null ? undefined : Number(row.bank_opening_balance),
        bank_balance_date: row.bank_balance_date ?? undefined,
        bank_gap: row.bank_beyond_ledger === null ? undefined : roundCents(Number(row.bank_beyond_ledger) - Number(row.bank_opening_balance ?? 0)),
        // AccountService fills both per account from its statement (getBatchBalanceDiscrepancies).
        calculated_balance: undefined,
        balance_discrepancy: undefined,
      };
    });
  }

  /** Get an account by ID */
  async getAccountById(id: number): Promise<Account | null> {
    const row = await this.getAsync<Account>(
      `
      SELECT id, name, account_type, bank_id, closed_on, growth_rate, auto_reconcile, default_category_id, created_at, updated_at
      FROM accounts
      WHERE id = ?;
    `,
      [id]
    );

    if (!row) return null;

    return {
      ...row,
      id: Number(row.id),
      account_type: row.account_type,
      bank_id: row.bank_id != null ? Number(row.bank_id) : null,
      closed_on: row.closed_on ?? null,
      growth_rate: row.growth_rate ?? null,
      ...importSettingsOf(row),
    };
  }

  /** Get an account by name */
  async getAccountByName(name: string): Promise<Account | null> {
    const row = await this.getAsync<Account>(
      `
      SELECT id, name, account_type, bank_id, closed_on, growth_rate, auto_reconcile, default_category_id, created_at, updated_at
      FROM accounts
      WHERE LOWER(name) = LOWER(?);
    `,
      [name]
    );

    if (!row) return null;

    return {
      ...row,
      id: Number(row.id),
      account_type: row.account_type,
      bank_id: row.bank_id != null ? Number(row.bank_id) : null,
      closed_on: row.closed_on ?? null,
      growth_rate: row.growth_rate ?? null,
      ...importSettingsOf(row),
    };
  }

  /** Update last_imported_at to current timestamp for an account; an import names its route, a check keeps the last one */
  async touchLastImportedAt(accountId: number, route?: ImportRoute | null): Promise<void> {
    await this.runAsync(
      `UPDATE accounts SET last_imported_at = CURRENT_TIMESTAMP, last_import_route = COALESCE(?, last_import_route) WHERE id = ?;`,
      [route ?? null, accountId]
    );
  }

  async inTransaction<T>(operations: () => Promise<T>): Promise<T> {
    return this.db.executeTransaction(operations);
  }

  /** Create a new account; names are stored trimmed so the SQL and JS name matches agree (#1724) */
  async createAccount(rawName: string, accountType: AccountType): Promise<number> {
    const name = rawName.trim();
    await this.runAsync(
      `
      INSERT INTO accounts (name, account_type, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP);
    `,
      [name, accountType]
    );

    const result = await this.getAsync<{ id: number }>(
      `SELECT id FROM accounts WHERE name = ?;`,
      [name]
    );

    if (!result) throw new Error(`Failed to create account ${name}`);
    return Number(result.id);
  }

  /** Update an account (partial fields) */
  async updateAccount(
    id: number,
    fields: Partial<Pick<Account, "name" | "account_type" | "bank_id">>
  ): Promise<void> {
    const parts: string[] = [];
    const values: (string | number | null)[] = [];

    if (fields.name !== undefined) {
      parts.push("name = ?");
      values.push(fields.name);
    }
    if (fields.account_type !== undefined) {
      parts.push("account_type = ?");
      values.push(fields.account_type);
    }
    if (fields.bank_id !== undefined) {
      parts.push("bank_id = ?");
      values.push(fields.bank_id);
    }

    if (parts.length === 0) return;

    parts.push("updated_at = CURRENT_TIMESTAMP");
    values.push(id);

    const updateAccountRow = () =>
      this.runAsync(`UPDATE accounts SET ${parts.join(", ")} WHERE id = ?;`, values);

    // Transactions follow by key, so a rename touches only the account row (#403, #1724).
    await updateAccountRow();
  }

  async setImportSettings(id: number, settings: AccountImportSettings): Promise<void> {
    const sets: string[] = [];
    const params: Array<number | null> = [];
    if (settings.autoReconcile !== undefined) {
      sets.push("auto_reconcile = ?");
      params.push(settings.autoReconcile ? 1 : 0);
    }
    if (settings.defaultCategoryId !== undefined) {
      sets.push("default_category_id = ?");
      params.push(settings.defaultCategoryId);
    }
    if (sets.length === 0) return;
    await this.runAsync(`UPDATE accounts SET ${sets.join(", ")}, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`, [...params, id]);
  }

  async getCategoryName(id: number): Promise<string | null> {
    return (await this.getAsync<{ name: string }>("SELECT name FROM categories WHERE id = ?", [id]))?.name ?? null;
  }

  async setGrowthRate(id: number, rate: number | null): Promise<void> {
    await this.runAsync(`UPDATE accounts SET growth_rate = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`, [rate, id]);
  }

  /** Null reopens the account; transactions are never touched (#1888). */
  async setClosedOn(id: number, closedOn: string | null): Promise<void> {
    await this.runAsync(`UPDATE accounts SET closed_on = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`, [closedOn, id]);
  }

  /** Delete an account */
  async deleteAccount(id: number): Promise<void> {
    await this.runAsync(
      `
      DELETE FROM accounts WHERE id = ?;
    `,
      [id]
    );
  }

  /** Check if an account has any transactions */
  async hasTransactions(accountId: number): Promise<boolean> {
    const result = await this.getAsync<{ found: number }>(
      `SELECT 1 AS found FROM transactions WHERE account_id = ? LIMIT 1;`,
      [accountId]
    );
    return Boolean(result);
  }

  /** Stored names no account has, case- and space-blind, each by its most common spelling (#1779) */
  async getUnlinkedAccountNames(): Promise<UnlinkedAccountName[]> {
    if (!(await this.storesAccountNames())) return [];
    const rows = await this.allAsync<{ name: string; count: number }>(`
      WITH spellings AS (
        SELECT LOWER(TRIM(account)) AS name_key, TRIM(account) AS name, COUNT(*) AS n, MIN(id) AS first_id
        FROM transactions
        WHERE account_id IS NULL AND TRIM(COALESCE(account, '')) <> ''
        GROUP BY LOWER(TRIM(account)), TRIM(account)
      )
      SELECT
        (SELECT s2.name FROM spellings s2 WHERE s2.name_key = s.name_key ORDER BY s2.n DESC, s2.first_id LIMIT 1) AS name,
        SUM(s.n) AS count
      FROM spellings s
      GROUP BY s.name_key
      ORDER BY count DESC, name;
    `);
    return rows.map((row) => ({ name: row.name, count: Number(row.count) }));
  }

  /** Whether transactions still store the account name next to the key (#1724) */
  async keepsTransactionAccountNames(): Promise<boolean> {
    return this.storesAccountNames();
  }

  async getLastTransactionDate(accountId: number): Promise<string | null> {
    const row = await this.getAsync<{ latest: string | null }>(`SELECT MAX(date) AS latest FROM transactions WHERE account_id = ?;`, [accountId]);
    return row?.latest ? String(row.latest).slice(0, 10) : null;
  }

  // By month, as the monthly flows group rows, so a row with a time still lands in its month (#1888).
  async sumTransactionsAfterMonth(accountId: number, month: string): Promise<number> {
    const row = await this.getAsync<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) as total FROM transactions WHERE account_id = ? AND strftime('%Y-%m', date) > ?;`,
      [accountId, month],
    );
    return Number(row?.total ?? 0);
  }

  /** Signed sum of an account's rows dated on or before `date` (YYYY-MM-DD), ignoring statement balances. */
  async sumTransactionsThrough(accountId: number, date: string): Promise<number> {
    const row = await this.getAsync<{ total: number }>(`SELECT COALESCE(SUM(amount), 0) as total FROM transactions WHERE account_id = ? AND date <= ?;`, [accountId, date]);
    return Number(row?.total || 0);
  }

  /** Sum of an account's rows of one sign (1 or -1) dated in the `days` days ending `through` (YYYY-MM-DD), optionally only those stored after `createdAfter`. */
  async sumSignedTransactionsInDaysThrough(accountId: number, through: string, days: number, sign: number, createdAfter?: string): Promise<number> {
    const row = await this.getAsync<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) as total FROM transactions
       WHERE account_id = ? AND date > date(?, ?) AND date <= ? AND amount * ? > 0 AND (? IS NULL OR datetime(created_at) > datetime(?));`,
      [accountId, through, `-${days} days`, through, sign, createdAfter ?? null, createdAfter ?? null],
    );
    return Number(row?.total || 0);
  }

  /** Signed sum of an account's rows dated after `date` (YYYY-MM-DD). */
  async sumTransactionsAfter(accountId: number, date: string): Promise<number> {
    const row = await this.getAsync<{ total: number }>(`SELECT COALESCE(SUM(amount), 0) as total FROM transactions WHERE account_id = ? AND date > ?;`, [accountId, date]);
    return Number(row?.total || 0);
  }

  /** Rows dated after `date`, plus rows dated that day but imported after `importedBefore`: what a balance taken at that moment cannot hold (#1972). */
  async sumTransactionsAfterBalance(accountId: number, date: string, importedBefore: string): Promise<number> {
    const row = await this.getAsync<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) as total FROM transactions
       WHERE account_id = ? AND (date > ? OR (substr(date, 1, 10) = ? AND created_at > ?));`,
      [accountId, date, date, importedBefore],
    );
    return Number(row?.total || 0);
  }

  /** The balance from the latest statement plus later rows, and the gap between the latest statement and the one before it plus the rows between */
  async getBalanceWithDiscrepancy(accountId: number): Promise<{
    calculated_balance: number;
    balance_discrepancy: number;
    latest_statement_date?: string;
    latest_statement_balance?: number;
  }> {
    const statementRow = await this.getAsync<{
      statement_date: string;
      balance: number;
    }>(
      `
      SELECT statement_date, balance
      FROM statement_balances
      WHERE account_id = ?
      ORDER BY statement_date DESC
      LIMIT 1;
    `,
      [accountId]
    );

    if (!statementRow) {
      const totalRow = await this.getAsync<{ total: number }>(
        `
        SELECT COALESCE(SUM(amount), 0) as total
        FROM transactions
        WHERE account_id = ?;
      `,
        [accountId]
      );

      const total = Number(totalRow?.total || 0);
      return {
        calculated_balance: total,
        balance_discrepancy: 0,
      };
    }

    const transactionsAfterRow = await this.getAsync<{ total: number }>(
      `
      SELECT COALESCE(SUM(amount), 0) as total
      FROM transactions
      WHERE account_id = ? AND date > ?;
    `,
      [accountId, statementRow.statement_date]
    );

    const transactionsAfter = Number(transactionsAfterRow?.total || 0);
    const calculated_balance = Number(statementRow.balance) + transactionsAfter;

    const [gap] = await this.getBatchBalanceDiscrepancies([
      { id: accountId, statementDate: statementRow.statement_date, statementBalance: Number(statementRow.balance) },
    ]);
    const balance_discrepancy = gap.balance_discrepancy;

    return {
      calculated_balance,
      balance_discrepancy,
      latest_statement_date: statementRow.statement_date,
      latest_statement_balance: Number(statementRow.balance),
    };
  }

  /** Ledger-implied minus stated balance at the latest statement, zero when it is the account's only (opening) statement */
  async getBatchBalanceDiscrepancies(
    accounts: Array<{
      id: number;
      statementDate: string;
      statementBalance: number;
    }>
  ): Promise<Array<{
    accountId: number;
    calculated_balance: number;
    balance_discrepancy: number;
  }>> {
    if (accounts.length === 0) return [];

    const rows = await this.allAsync<{ account_id: number; after_total: number; previous_balance: number | null; between_total: number }>(
      `WITH latest(account_id, statement_date) AS (VALUES ${accounts.map(() => "(?, ?)").join(", ")}),
       previous AS (
         SELECT sb.account_id, sb.statement_date, sb.balance,
                ROW_NUMBER() OVER (PARTITION BY sb.account_id ORDER BY sb.statement_date DESC) AS rn
         FROM statement_balances sb
         JOIN latest l ON l.account_id = sb.account_id AND sb.statement_date < l.statement_date
       )
       SELECT l.account_id,
              (SELECT COALESCE(SUM(t.amount), 0) FROM transactions t WHERE t.account_id = l.account_id AND t.date > l.statement_date) AS after_total,
              p.balance AS previous_balance,
              (SELECT COALESCE(SUM(t.amount), 0) FROM transactions t
               WHERE t.account_id = l.account_id AND t.date > p.statement_date AND t.date <= l.statement_date) AS between_total
       FROM latest l LEFT JOIN previous p ON p.account_id = l.account_id AND p.rn = 1;`,
      accounts.flatMap((acc) => [acc.id, acc.statementDate])
    );
    const byId = new Map(rows.map((row) => [Number(row.account_id), row]));

    return accounts.map((acc) => {
      const row = byId.get(acc.id);
      const calculated_balance = acc.statementBalance + Number(row?.after_total || 0);
      const expected = row?.previous_balance == null ? acc.statementBalance : Number(row.previous_balance) + Number(row.between_total || 0);
      return { accountId: acc.id, calculated_balance, balance_discrepancy: expected - acc.statementBalance };
    });
  }

  /** Each investment account's bank gap as of its last snapshot in each month, against its opening today. */
  async getInvestmentMonthEndGaps(): Promise<MonthEndBankGap[]> {
    const rows = await this.allAsync<{ account_id: number; month: string; gap: number }>(
      `SELECT s.account_id, substr(s.balance_date, 1, 7) AS month, ${BEYOND_LEDGER} - COALESCE(${OPENING}, 0) AS gap
       FROM bank_balance_snapshots s
       JOIN accounts a ON a.id = s.account_id AND a.account_type = 'investment'
       WHERE s.balance_date = (SELECT MAX(m.balance_date) FROM bank_balance_snapshots m
                                WHERE m.account_id = s.account_id AND substr(m.balance_date, 1, 7) = substr(s.balance_date, 1, 7))
       ORDER BY s.account_id, month;`,
    );
    return rows.map((row) => ({ account_id: Number(row.account_id), month: row.month, gap: roundCents(Number(row.gap)) }));
  }

  /** Net transaction change per month and account type; AccountService adds each account's opening */
  async getMonthlyTransactionFlowsByType(): Promise<
    Array<{
      month: string;
      account_type: AccountType;
      balance: number;
    }>
  > {
    const rows = await this.allAsync<{
      month: string;
      account_type: string;
      balance: number;
    }>(
      `
      SELECT 
        strftime('%Y-%m', t.date) as month,
        a.account_type,
        SUM(t.amount) as balance
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      WHERE a.closed_on IS NULL OR strftime('%Y-%m', t.date) <= strftime('%Y-%m', a.closed_on)
      GROUP BY strftime('%Y-%m', t.date), a.account_type
      ORDER BY month DESC, a.account_type;
      `
    );

    return rows.map((row) => ({
      month: row.month,
      account_type: row.account_type as AccountType,
      balance: Number(row.balance),
    }));
  }

  async getFirstTransactionMonths(): Promise<Map<number, string>> {
    const rows = await this.allAsync<{ account_id: number; month: string }>(
      `SELECT a.id as account_id, strftime('%Y-%m', MIN(t.date)) as month
       FROM accounts a
       JOIN transactions t ON a.id = t.account_id
       GROUP BY a.id`,
    );
    return new Map(rows.map((row) => [Number(row.account_id), row.month]));
  }
}
