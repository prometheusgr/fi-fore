import { Transaction, MonthlySummaryItem, AccountClaim, ExportTransactionRow, LandedRowsSummary, TransactionRangeRow } from "../models/Transaction";
import { AccountType } from "../models/Account";
import { CardActivity, CardPayment, PaidCardPayment } from "../models/CardPaymentPattern";
import { accountIdResolver, accountKeyer, accountNameKey, accountNameSql, rowsOfAccountNamed, storedAccountKeySql } from "./accountJoinSql";
import { DatabaseManager } from "../database/DatabaseManager";
import { TransactionFilterBuilder, type TransactionFilters } from "./TransactionFilterBuilder";
import { BaseRepository, SqlParam } from "./BaseRepository";
import { recordImportBatch } from "./ImportBatchRepository";
import { NOT_A_TRANSFER_LEG, uncategorizedSql } from "../utils/CategoryClassificationUtils";
import type { UncategorizedCharge } from "../utils/rulePattern";
import type { SortedCharge } from "../models/CategoryRule";
import { getMonthStartDate, monthBounds } from "../utils/dateUtils";
import type { CashChurnTransaction } from "../models/CashStatusBreakdown";
import type { CardMonthActivity } from "../models/AccountPage";

export interface DescriptionCategoryCount {
  description: string;
  category: string | null;
  count: number;
}

// Keys per query: an OR chain past ~1000 terms exceeds SQLite's expression depth limit.
const DUPLICATE_LOOKUP_BATCH = 200;

const INSERT_COLUMNS = [
  "date", "description", "amount", "category",
  "original_category", "external_id", "category_source", "pre_rule_category", "is_history", "account_id",
];
// SQLite binds at most 32766 parameters per statement.
const INSERT_ROWS_PER_STATEMENT = Math.floor(32766 / INSERT_COLUMNS.length);

export class TransactionRepository extends BaseRepository {
  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
  }

  /** Helper to build account type filter with appropriate JOIN type */
  private buildAccountTypeFilter(accountTypes?: string[]): {
    joinClause: string;
    whereCondition: string;
    params: SqlParam[];
  } {
    if (accountTypes && accountTypes.length > 0) {
      const placeholders = accountTypes.map(() => "?").join(", ");
      const lowerParams = accountTypes.map((a) => String(a).toLowerCase());
      return {
        joinClause:
          `LEFT JOIN accounts a ON a.id = t.account_id`,
        // No accounts row counts as cash, like reconciliation (#1613).
        whereCondition: `COALESCE(NULLIF(a.account_type, ''), 'cash') IN (${placeholders})`,
        params: lowerParams,
      };
    }
    return {
      joinClause:
        `LEFT JOIN accounts a ON a.id = t.account_id`,
      whereCondition: "",
      params: [],
    };
  }

  async getBalance(): Promise<number> {
    const result = await this.allAsync<{ balance: number }>(
      "SELECT COALESCE(SUM(amount), 0) AS balance FROM transactions;",
    );
    return Number(result[0]?.balance || 0);
  }

  /** Each given transfer leg's other leg, where the transfer has one (a leg marked alone has none) */
  async otherTransferLegs(transactionIds: number[]): Promise<Map<number, { id: number; date: string }>> {
    const legs = new Map<number, { id: number; date: string }>();
    if (transactionIds.length === 0) return legs;
    const rows = await this.allAsync<{ leg_id: number; other_id: number; other_date: string }>(
      `SELECT t.id AS leg_id, other.id AS other_id, other.date AS other_date
       FROM transactions t
       JOIN transactions other ON other.transfer_id = t.transfer_id AND other.id != t.id
       WHERE t.id IN (${transactionIds.map(() => "?").join(", ")})`,
      transactionIds,
    );
    for (const row of rows) legs.set(Number(row.leg_id), { id: Number(row.other_id), date: row.other_date });
    return legs;
  }

  async getById(id: number): Promise<Transaction | null> {
    const names = await this.storesAccountNames();
    const rows = await this.allAsync<Transaction>(
      `
      SELECT 
        t.id,
        t.date,
        ${accountNameSql(names)} AS account,
        t.description,
        t.amount,
        t.category,
        t.original_category,
        t.rule_category_override_id,
        a.account_type,
        a.default_rule_category_id AS account_default_rule_category_id
      FROM transactions t
      LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.id = ?;
    `,
      [id],
    );

    if (rows.length === 0) {
      return null;
    }

    return {
      ...rows[0],
      id: Number(rows[0].id),
      amount: Number(rows[0].amount),
      category: rows[0].category || "Uncategorized",
    };
  }

  /** Non-transfer transactions on one side of zero up to a month, newest first: the history a new forecast's start is read from */
  async getSameSignHistory(sign: 1 | -1, throughMonth: string): Promise<Transaction[]> {
    const names = await this.storesAccountNames();
    const rows = await this.allAsync<Transaction>(
      `
      SELECT t.id, t.date, ${accountNameSql(names)} AS account, t.description, t.amount, t.category, a.account_type
      FROM transactions t
      LEFT JOIN accounts a ON a.id = t.account_id
      WHERE ${NOT_A_TRANSFER_LEG}
        AND ${sign > 0 ? "t.amount > 0" : "t.amount < 0"}
        AND t.date < ?
      ORDER BY t.date DESC, t.id DESC;
    `,
      [monthBounds(throughMonth)[1]],
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
    }));
  }

  async getRecentTransactions(limit: number = 10): Promise<Transaction[]> {
    const names = await this.storesAccountNames();
    const rows = await this.allAsync<Transaction>(
      `
      SELECT t.id, t.date, ${accountNameSql(names)} AS account, t.description, t.amount, t.category, t.original_category
      FROM transactions t
      LEFT JOIN accounts a ON a.id = t.account_id
      ORDER BY t.date DESC, t.id DESC 
      LIMIT ?;
    `,
      [limit],
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
    }));
  }

  async getMonthlySummary(
    accountTypes?: string[],
  ): Promise<MonthlySummaryItem[]> {
    const { joinClause, whereCondition, params } =
      this.buildAccountTypeFilter(accountTypes);
    const whereClause = `WHERE ${[whereCondition, NOT_A_TRANSFER_LEG].filter(Boolean).join(" AND ")}`;

    const rows = await this.allAsync<MonthlySummaryItem>(
      `
      SELECT 
        substr(t.date, 1, 7) as month,
        t.category,
        COUNT(*) as count,
        SUM(t.amount) as total
      FROM transactions t
      ${joinClause}
      ${whereClause}
      GROUP BY substr(t.date, 1, 7), t.category
      ORDER BY month DESC, t.category;
    `,
      params,
    );

    return rows.map((row) => ({
      ...row,
      count: Number(row.count),
      total: Number(row.total),
      category: row.category || "Uncategorized",
    }));
  }

  /** Calculate category statistics at database level using SQL aggregation functions */
  async getCategoryStatistics(
    startMonth?: string,
    endMonth?: string,
    accountTypes?: string[],
  ): Promise<import("../models/Transaction").CategoryStatisticsData[]> {
    const { joinClause, whereCondition, params } =
      this.buildAccountTypeFilter(accountTypes);

    const conditions: string[] = [NOT_A_TRANSFER_LEG];
    if (whereCondition) {
      conditions.push(whereCondition);
    }
    if (startMonth) {
      conditions.push("t.date >= ?");
      params.push(getMonthStartDate(startMonth));
    }
    if (endMonth) {
      conditions.push("t.date < ?");
      params.push(monthBounds(endMonth)[1]);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const rows = await this.allAsync<{
      category: string;
      average_amount: number;
      std_deviation: number;
      coefficient_of_variation: number;
      transaction_count: number;
      month_count: number;
    }>(
      `
      SELECT 
        t.category,
        AVG(monthly_totals.amount) as average_amount,
        STDDEV(monthly_totals.amount) as std_deviation,
        CASE 
          WHEN AVG(monthly_totals.amount) != 0 
          THEN STDDEV(monthly_totals.amount) / ABS(AVG(monthly_totals.amount))
          ELSE 0
        END as coefficient_of_variation,
        SUM(monthly_totals.transaction_count) as transaction_count,
        COUNT(DISTINCT monthly_totals.month) as month_count
      FROM (
        SELECT 
          t.category,
          substr(t.date, 1, 7) as month,
          SUM(t.amount) as amount,
          COUNT(*) as transaction_count
        FROM transactions t
        ${joinClause}
        ${whereClause}
        GROUP BY t.category, substr(t.date, 1, 7)
      ) as monthly_totals
      GROUP BY t.category
      ORDER BY t.category;
    `,
      params,
    );

    return rows.map((row) => ({
      category: row.category || "Uncategorized",
      average_amount: Number(row.average_amount) || 0,
      std_deviation: Number(row.std_deviation) || 0,
      coefficient_of_variation: Number(row.coefficient_of_variation) || 0,
      transaction_count: Number(row.transaction_count) || 0,
      month_count: Number(row.month_count) || 0,
    }));
  }

  /** Inserts rows and, in the same DB transaction, gives claimed account-less rows their account (#424) */
  async insertTransactions(
    transactions: Omit<Transaction, "id">[],
    accountClaims: AccountClaim[] = [],
  ): Promise<number> {
    return (await this.insertRows(transactions, accountClaims, false)).inserted;
  }

  /** A file import's insert: the added rows are recorded as one batch in the same DB transaction, for Undo (#1114). */
  async insertImportBatch(
    transactions: Omit<Transaction, "id">[],
    accountClaims: AccountClaim[] = [],
  ): Promise<{ inserted: number; batchId: number | null }> {
    return this.insertRows(transactions, accountClaims, true);
  }

  private async insertRows(
    transactions: Omit<Transaction, "id">[],
    accountClaims: AccountClaim[],
    asBatch: boolean,
  ): Promise<{ inserted: number; batchId: number | null }> {
    if (transactions.length === 0 && accountClaims.length === 0) return { inserted: 0, batchId: null };

    const names = await this.storesAccountNames();
    const unlinkedBlank = names ? "account_id IS NULL AND TRIM(COALESCE(account, '')) = ''" : "account_id IS NULL";
    const spellings = new Map<string, string>();
    for (const name of new Set(transactions.map((t) => t.category))) {
      spellings.set(name, await this.canonicalCategory(name));
    }
    return this.db.executeTransaction(async (db) => {
      const { accountIdFor, nameOf } = await this.accountIdsCreatingMissing(db, [
        ...accountClaims.map((c) => c.account),
        ...transactions.map((t) => t.account),
      ]);
      for (const { id, account } of accountClaims) {
        const set = names ? "account_id = ?, account = ?" : "account_id = ?";
        const changed = await db.runAsync(
          `UPDATE transactions SET ${set} WHERE id = ? AND ${unlinkedBlank}`,
          names ? [accountIdFor(account), nameOf(accountIdFor(account)), id] : [accountIdFor(account), id],
        );
        // Its row was the reason the incoming row is skipped, so losing it must undo the import.
        if (changed === 0) {
          throw new Error(`Transaction ${id} no longer lacks an account; preview the file again.`);
        }
      }
      if (transactions.length === 0) return { inserted: 0, batchId: null };

      const lastIdBefore = await this.getMaxTransactionId();
      const columns = names ? [...INSERT_COLUMNS, "account"] : INSERT_COLUMNS;
      const values = transactions.map((t) => [
        t.date,
        t.description,
        t.amount,
        spellings.get(t.category) ?? t.category,
        t.original_category || t.category, // Set original_category to category if not provided
        t.external_id ?? null,
        t.category_source ?? "bank",
        t.pre_rule_category ?? null,
        t.history ? 1 : 0,
        accountIdFor(t.account),
        // On the stored-name schema the (account, external_id) unique index is still the race backstop.
        ...(names ? [nameOf(accountIdFor(t.account))] : []),
      ]);

      const placeholders = `(${columns.map(() => "?").join(", ")})`;
      let inserted = 0;
      for (let i = 0; i < values.length; i += INSERT_ROWS_PER_STATEMENT) {
        const chunk = values.slice(i, i + INSERT_ROWS_PER_STATEMENT);
        const sql = `
          INSERT INTO transactions (${columns.join(", ")})
          VALUES ${chunk.map(() => placeholders).join(", ")}
          ON CONFLICT DO NOTHING
        `;
        inserted += await db.runAsync(sql, chunk.flat());
      }
      return { inserted, batchId: asBatch ? await recordImportBatch(db, lastIdBefore) : null };
    });
  }

  /** A row naming an account no one has creates it, as Seed from Transactions would, so no name is lost (#1724). */
  private async accountIdsCreatingMissing(
    db: DatabaseManager,
    accountNames: Array<string | null | undefined>,
  ): Promise<{ accountIdFor: (name: string | null | undefined) => number | null; nameOf: (id: number | null) => string | null }> {
    const load = async () => {
      const accounts = await db.allAsync<{ id: number; name: string }>("SELECT id, name FROM accounts");
      const names = new Map(accounts.map((a) => [Number(a.id), a.name]));
      return { accountIdFor: accountIdResolver(accounts), nameOf: (id: number | null) => (id === null ? null : names.get(id) ?? null) };
    };
    const loaded = await load();
    // One account per resolver key (ASCII case, as SQLite folds): the first spelling names it.
    const missing = new Map<string, string>();
    for (const raw of accountNames) {
      const name = (raw ?? "").trim();
      if (name && loaded.accountIdFor(name) === null && !missing.has(accountNameKey(name))) missing.set(accountNameKey(name), name);
    }
    if (missing.size === 0) return loaded;
    for (const name of missing.values()) {
      await db.runAsync("INSERT INTO accounts (name, account_type, updated_at) VALUES (?, 'cash', CURRENT_TIMESTAMP)", [name]);
    }
    return load();
  }

  /** Each account's default category name, looked up by an incoming row's account name as inserts link it (#2686). */
  async getAccountDefaultCategories(): Promise<(accountName: string | null | undefined) => string | null> {
    const accounts = await this.allAsync<{ id: number; name: string; category: string | null }>(
      "SELECT a.id, a.name, c.name AS category FROM accounts a LEFT JOIN categories c ON c.id = a.default_category_id",
    );
    const idFor = accountIdResolver(accounts.map((a) => ({ id: Number(a.id), name: a.name })));
    const categoryOf = new Map(accounts.map((a) => [Number(a.id), a.category]));
    return (accountName) => {
      const id = idFor(accountName);
      return id === null ? null : categoryOf.get(id) ?? null;
    };
  }

  /** Keys rows by account the way duplicate matching and history do. */
  async getAccountKeyer(): Promise<ReturnType<typeof accountKeyer>> {
    return accountKeyer(await this.allAsync<{ id: number; name: string }>("SELECT id, name FROM accounts"));
  }

  async getMaxTransactionId(): Promise<number> {
    const rows = await this.allAsync<{ id: number | null }>("SELECT MAX(id) AS id FROM transactions");
    return Number(rows[0]?.id ?? 0);
  }

  /** What rows stored after `afterId` span, and how many of them the Uncategorized filter would list (#756). */
  async summarizeRowsAfter(afterId: number): Promise<LandedRowsSummary> {
    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyRuleCategoryFilter("__uncategorized__");
    const { whereClause, params } = filterBuilder.build();
    const rows = await this.allAsync<{ uncategorized: number; from: string | null; to: string | null }>(
      `SELECT
         (SELECT COUNT(*) FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
          ${whereClause} AND t.id > ?) AS uncategorized,
         MIN(date) AS "from", MAX(date) AS "to"
       FROM transactions WHERE id > ?`,
      [...params, afterId, afterId],
    );
    const row = rows[0];
    return { uncategorized: Number(row?.uncategorized ?? 0), from: row?.from ?? null, to: row?.to ?? null };
  }

  /** How many rows the Transactions page's Uncategorized filter lists today (#854/#893). */
  async countUncategorized(dateFrom?: string, dateTo?: string): Promise<number> {
    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyRuleCategoryFilter("__uncategorized__");
    filterBuilder.applyDateFilter(dateFrom, dateTo);
    const { whereClause, params } = filterBuilder.build();
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       ${whereClause}`,
      params,
    );
    return Number(row?.count ?? 0);
  }

  /** The charges the Uncategorized filter lists, with what To sort says of them (#2480). */
  async listUncategorizedCharges(dateFrom?: string, dateTo?: string): Promise<UncategorizedCharge[]> {
    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyRuleCategoryFilter("__uncategorized__");
    filterBuilder.applyDateFilter(dateFrom, dateTo);
    const { whereClause, params } = filterBuilder.build();
    const rows = await this.allAsync<{ id: number; description: string | null; amount: number; date: string }>(
      `SELECT t.id, t.description, t.amount, t.date
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       ${whereClause}
       ORDER BY t.date, t.id`,
      params,
    );
    return rows.map((row) => ({ ...row, description: row.description ?? "" }));
  }

  /** Every non-transfer charge by description and category, for the merchants a rule could file (#2480). */
  async countChargesByDescription(): Promise<DescriptionCategoryCount[]> {
    return this.allAsync<DescriptionCategoryCount>(
      `SELECT MIN(TRIM(t.description)) AS description, t.category AS category, COUNT(*) AS count
       FROM transactions t
       WHERE ${NOT_A_TRANSFER_LEG} AND TRIM(COALESCE(t.description, '')) != ''
       GROUP BY LOWER(TRIM(t.description)), t.category`,
    );
  }

  /** Files the given charges that still have no category, by hand; returns what each had, for Undo (#2480). */
  async fileUncategorized(ids: number[], category: string): Promise<SortedCharge[]> {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    const still = `t.id IN (${placeholders}) AND ${uncategorizedSql("t.category")} AND ${NOT_A_TRANSFER_LEG}`;
    const before = await this.allAsync<SortedCharge>(
      `SELECT t.id, t.category, t.category_source AS source FROM transactions t WHERE ${still}`,
      ids,
    );
    await this.runAsync(
      `UPDATE transactions AS t SET category = ?, category_source = 'user' WHERE ${still}`,
      [await this.canonicalCategory(category), ...ids],
    );
    return before;
  }

  /** Undo of fileUncategorized: each charge still filed by hand into that category goes back (#2480). */
  async unfileCharges(charges: SortedCharge[], category: string): Promise<number> {
    let restored = 0;
    for (const charge of charges) {
      restored += await this.runAsync(
        `UPDATE transactions SET category = ?, category_source = ? WHERE id = ? AND category = ? AND category_source = 'user'`,
        [charge.category, charge.source, charge.id, category],
      );
    }
    return restored;
  }

  /** The given external ids already stored on the account this name links to. */
  async findStoredExternalIds(account: string, externalIds: string[]): Promise<Set<string>> {
    if (externalIds.length === 0) return new Set();
    const named = rowsOfAccountNamed("t", account, await this.storesAccountNames());
    const rows = await this.allAsync<{ external_id: string }>(
      `SELECT t.external_id FROM transactions t
       WHERE ${named.sql} AND t.external_id IN (${externalIds.map(() => "?").join(", ")})`,
      [...named.params, ...externalIds],
    );
    return new Set(rows.map((r) => r.external_id));
  }

  async getAllTransactions(
    options: {
      limit?: number;
      offset?: number;
      sortBy?: string;
      sortOrder?: "ASC" | "DESC";
      filters?: {
        dateFrom?: string;
        dateTo?: string;
        category?: string;
        categoryLeaf?: string[];
        ruleCategory?: string;
        account?: string;
        accountId?: number;
        accountType?: string | string[];
        description?: string;
        amountMin?: number;
        amountMax?: number;
        transactionIds?: number[];
        label?: string;
      };
    } = {},
  ): Promise<Transaction[]> {
    const {
      limit = 200,
      offset = 0,
      sortBy = "date",
      sortOrder = "DESC",
      filters = {},
    } = options;

    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyFilters(filters);
    const { whereClause, params } = filterBuilder.build();
    const names = await this.storesAccountNames();

    const validSortColumns = [
      "id",
      "date",
      "account",
      "description",
      "amount",
      "category",
    ];
    const safeSortBy = validSortColumns.includes(sortBy) ? sortBy : "date";
    const safeSortOrder = sortOrder === "ASC" ? "ASC" : "DESC";

    params.push(limit, offset);

    const rows = await this.allAsync<Transaction>(
      `
      SELECT
        t.id,
        t.date,
        ${accountNameSql(names)} AS account,
        t.account_id,
        t.description,
        t.amount,
        t.category,
        t.original_category,
        t.category_source,
        t.rule_category_override_id,
        CAST(a.account_type AS VARCHAR) as account_type,
        CAST(a.default_rule_category_id AS INTEGER) as account_default_rule_category_id,
        COALESCE(
          rc_override.name,
          rc_account.name,
          rc_category.name
        ) as effective_rule_category_name,
        COALESCE(
          rc_override.id,
          rc_account.id,
          rc_category.id
        ) as effective_rule_category_id
      FROM transactions t
      LEFT JOIN accounts a ON a.id = t.account_id
      LEFT JOIN categories c ON c.name = t.category
      LEFT JOIN effective_category_mappings ecm ON c.id = ecm.original_category_id
      LEFT JOIN rule_categories rc_override ON t.rule_category_override_id = rc_override.id
      LEFT JOIN rule_categories rc_account ON a.default_rule_category_id = rc_account.id
      LEFT JOIN rule_categories rc_category ON ecm.mapped_rule_category_id = rc_category.id
      ${whereClause}
      ORDER BY ${safeSortBy === "account" ? accountNameSql(names) : `t.${safeSortBy}`} ${safeSortOrder}, t.id ${safeSortOrder}
      LIMIT ? OFFSET ?;
    `,
      params,
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
      account_type: row.account_type || undefined,
      account_default_rule_category_id:
        row.account_default_rule_category_id || undefined,
    }));
  }

  async getTransactionCount(
    filters: {
      dateFrom?: string;
      dateTo?: string;
      category?: string;
      categoryLeaf?: string[];
      ruleCategory?: string;
      account?: string;
      accountId?: number;
      accountType?: string | string[];
      description?: string;
      amountMin?: number;
      amountMax?: number;
      transactionIds?: number[];
      label?: string;
    } = {},
  ): Promise<number> {
    // Use TransactionFilterBuilder to eliminate code duplication
    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyFilters(filters);
    const { whereClause, params } = filterBuilder.build();

    const result = await this.allAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id ${whereClause}`,
      params,
    );

    return Number(result[0]?.count || 0);
  }

  /** Every row the filters keep, with what its status, bucket and transfer read from; the Show chips and range line count them (#2429) */
  async getRangeRows(filters: TransactionFilters = {}): Promise<TransactionRangeRow[]> {
    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyFilters(filters);
    const { whereClause, params } = filterBuilder.build();
    const rows = await this.allAsync<TransactionRangeRow>(
      `SELECT t.id, t.date, t.amount, t.category, t.transfer_id, t.rule_category_override_id,
              a.default_rule_category_id AS account_default_rule_category_id
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id ${whereClause}`,
      params,
    );
    return rows.map((row) => ({
      id: Number(row.id),
      date: row.date,
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
      transfer_id: row.transfer_id == null ? null : Number(row.transfer_id),
      rule_category_override_id: row.rule_category_override_id ?? undefined,
      account_default_rule_category_id: row.account_default_rule_category_id ?? undefined,
    }));
  }

  async getTransactionsByMonthAndCategory(
    month: string,
    category: string,
    accountTypes?: string[],
  ): Promise<Transaction[]> {
    const {
      joinClause,
      whereCondition,
      params: accountParams,
    } = this.buildAccountTypeFilter(accountTypes);

    // Unary + keeps SQLite on the month's date range, not every row the category has ever had.
    const conditions = ["t.date >= ? AND t.date < ?", "+t.category = ?"];
    const params: SqlParam[] = [...monthBounds(month), category];

    if (whereCondition) {
      conditions.push(whereCondition);
      params.push(...accountParams);
    }

    const whereClause = `WHERE ${conditions.join(" AND ")}`;
    const names = await this.storesAccountNames();

    const rows = await this.allAsync<Transaction>(
      `
      SELECT t.id, t.date, ${accountNameSql(names)} AS account, t.description, t.amount, t.category, t.original_category,
        a.account_type AS account_type
      FROM transactions t
      ${joinClause}
      ${whereClause}
      ORDER BY t.date DESC, t.id DESC;
    `,
      params,
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
      account_type: row.account_type || undefined,
    }));
  }

  async getTransactionsByMonthAndCategories(
    month: string,
    categories: string[],
    accountTypes?: string[],
  ): Promise<Transaction[]> {
    if (categories.length === 0) {
      return [];
    }

    const {
      joinClause,
      whereCondition,
      params: accountParams,
    } = this.buildAccountTypeFilter(accountTypes);

    // Build parameterized query with IN clause
    const placeholders = categories.map(() => "?").join(", ");
    const conditions = [
      "t.date >= ? AND t.date < ?",
      `+t.category IN (${placeholders})`,
    ];
    const params: SqlParam[] = [...monthBounds(month), ...categories];

    if (whereCondition) {
      conditions.push(whereCondition);
      params.push(...accountParams);
    }

    const whereClause = `WHERE ${conditions.join(" AND ")}`;
    const names = await this.storesAccountNames();

    const rows = await this.allAsync<Transaction>(
      `
      SELECT t.id, t.date, ${accountNameSql(names)} AS account, t.description, t.amount, t.category, t.original_category,
        a.account_type AS account_type
      FROM transactions t
      ${joinClause}
      ${whereClause}
      ORDER BY t.date DESC, t.id DESC;
    `,
      params,
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
      account_type: row.account_type || undefined,
    }));
  }

  /** Net amount over a month range; an account missing from accounts counts as cash, as in reconciliation. */
  async sumAmountByCategories(
    categories: string[],
    fromMonth: string,
    toMonth: string,
    accountTypes?: string[],
  ): Promise<number> {
    if (categories.length === 0) return 0;
    const conditions = [
      NOT_A_TRANSFER_LEG,
      "t.date >= ? AND t.date < ?",
      `t.category IN (${categories.map(() => "?").join(", ")})`,
    ];
    const params: SqlParam[] = [getMonthStartDate(fromMonth), monthBounds(toMonth)[1], ...categories];
    if (accountTypes && accountTypes.length > 0) {
      conditions.push(
        `COALESCE(a.account_type, 'cash') IN (${accountTypes.map(() => "?").join(", ")})`,
      );
      params.push(...accountTypes.map((type) => type.toLowerCase()));
    }
    const rows = await this.allAsync<{ total: number | null }>(
      `SELECT SUM(t.amount) AS total
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       WHERE ${conditions.join(" AND ")};`,
      params,
    );
    return Number(rows[0]?.total || 0);
  }

  async getMonthlyData(month: string): Promise<{
    categories: MonthlySummaryItem[];
    transactions: Transaction[];
  }> {
    const names = await this.storesAccountNames();
    const [categoryData, allTransactions] = await Promise.all([
      this.allAsync<MonthlySummaryItem>(
        `
        SELECT
          substr(t.date, 1, 7) as month,
          t.category,
          COUNT(*) as count,
          SUM(t.amount) as total
        FROM transactions t
        WHERE t.date >= ? AND t.date < ?
          AND ${NOT_A_TRANSFER_LEG}
        GROUP BY substr(t.date, 1, 7), t.category
        ORDER BY category;
      `,
        monthBounds(month),
      ),
      this.allAsync<Transaction>(
        `
        SELECT
          t.id, t.date, ${accountNameSql(names)} AS account, t.description, t.amount, t.category, t.original_category,
          t.category_source,
          t.rule_category_override_id,
          CAST(a.default_rule_category_id AS INTEGER) AS account_default_rule_category_id,
          t.reviewed,
          t.is_history AS history,
          a.auto_reconcile AS account_auto_reconcile,
          t.notes,
          t.transfer_id,
          other.name as transfer_other_account,
          tr.auto_paired as transfer_auto_paired,
          CAST(a.account_type AS VARCHAR) as account_type
        FROM transactions t
        LEFT JOIN accounts a ON a.id = t.account_id
        LEFT JOIN transfers tr ON tr.id = t.transfer_id
        LEFT JOIN accounts other
          ON other.id = CASE WHEN t.amount < 0 THEN tr.to_account_id ELSE tr.from_account_id END
        WHERE t.date >= ? AND t.date < ?
        -- Unary + stops SQLite scanning the category index to skip a sort; one month sorts cheaply (#1708).
        ORDER BY +t.category, t.date DESC, t.id DESC;
      `,
        monthBounds(month),
      ),
    ]);

    const categories = categoryData.map((row) => ({
      ...row,
      count: Number(row.count),
      total: Number(row.total),
      category: row.category || "Uncategorized",
    }));

    const transactions = allTransactions.map((row) => ({
      ...row,
      id: Number(row.id),
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
      account_type: row.account_type || undefined,
      reviewed: Boolean(row.reviewed),
      account_auto_reconcile: Boolean(row.account_auto_reconcile),
      transfer_id: row.transfer_id ?? null,
      transfer_other_account: row.transfer_other_account ?? null,
      transfer_auto_paired: Boolean(row.transfer_auto_paired),
    }));

    return { categories, transactions };
  }

  async getLatestMonthWithTransactions(): Promise<string | null> {
    const result = await this.allAsync<{ month: string }>(`
      SELECT substr(date, 1, 7) as month
      FROM transactions 
      ORDER BY month DESC 
      LIMIT 1;
    `);

    return result[0]?.month || null;
  }

  /** Every YYYY-MM that holds a transaction, newest first (#2335) */
  async getTransactionMonths(): Promise<string[]> {
    const rows = await this.allAsync<{ month: string }>(
      `SELECT DISTINCT substr(date, 1, 7) AS month FROM transactions ORDER BY month DESC`,
    );
    return rows.map((row) => row.month);
  }

  async getTransactionMonthRange(): Promise<{ earliest: string; latest: string } | null> {
    const rows = await this.allAsync<{ earliest: string | null; latest: string | null }>(
      `SELECT MIN(substr(date, 1, 7)) AS earliest, MAX(substr(date, 1, 7)) AS latest FROM transactions`,
    );
    const { earliest, latest } = rows[0] ?? {};
    return earliest && latest ? { earliest, latest } : null;
  }

  /** Every transaction for the workbook export, oldest first, with its account's type and the plan item it matched (#1302) */
  async getExportRows(): Promise<ExportTransactionRow[]> {
    return this.allAsync<ExportTransactionRow>(`
      SELECT t.id, t.date, t.description, t.amount, t.category, t.account_id, a.account_type,
             t.rule_category_override_id, a.default_rule_category_id AS account_default_rule_category_id,
             (SELECT m.forecast_item_id FROM reconciliation_matches m WHERE m.transaction_id = t.id ORDER BY m.id LIMIT 1) AS forecast_id,
             t.transfer_id IS NOT NULL AS is_transfer
      FROM transactions t
      LEFT JOIN accounts a ON a.id = t.account_id
      ORDER BY t.date, t.id
    `);
  }

  // Each card's charges since two dates, transfers left out; the card payment projection reads them (#1865).
  async getCardCharges(
    sinceDate: string,
    thisMonthStart: string,
    throughDate: string,
  ): Promise<Map<number, { recent: number; thisMonth: number }>> {
    const rows = await this.allAsync<{ card_account_id: number; recent: number; this_month: number }>(
      `SELECT t.account_id AS card_account_id,
              SUM(-t.amount) AS recent,
              SUM(CASE WHEN t.date >= ? THEN -t.amount ELSE 0 END) AS this_month
       FROM transactions t
       JOIN accounts card ON card.id = t.account_id AND card.account_type = ?
       WHERE t.amount < 0 AND t.transfer_id IS NULL AND t.date >= ? AND t.date <= ?
       GROUP BY t.account_id;`,
      [thisMonthStart, AccountType.CREDIT, sinceDate, throughDate],
    );
    return new Map(rows.map((r) => [Number(r.card_account_id), { recent: Number(r.recent), thisMonth: Number(r.this_month) }]));
  }

  // One card's debits and credits by month, for its page's chart (#2471).
  async getCardMonths(cardAccountId: number, sinceDate: string, throughDate: string): Promise<CardMonthActivity[]> {
    const rows = await this.allAsync<{ month: string; spent: number; paid: number; charges: number }>(
      `SELECT substr(date, 1, 7) AS month,
              SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS spent,
              SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS paid,
              SUM(CASE WHEN amount < 0 THEN 1 ELSE 0 END) AS charges
       FROM transactions
       WHERE account_id = ? AND date >= ? AND date <= ?
       GROUP BY month
       ORDER BY month;`,
      [cardAccountId, sinceDate, throughDate],
    );
    return rows.map((r) => ({ month: r.month, spent: Number(r.spent), paid: Number(r.paid), charges: Number(r.charges) }));
  }

  // One card's debits by category name over a window (#2471).
  async getCardSpendByCategory(cardAccountId: number, sinceDate: string, throughDate: string): Promise<Array<{ name: string; amount: number }>> {
    const rows = await this.allAsync<{ name: string; amount: number }>(
      `SELECT COALESCE(NULLIF(category, ''), 'Uncategorized') AS name, SUM(-amount) AS amount
       FROM transactions
       WHERE account_id = ? AND amount < 0 AND date >= ? AND date <= ?
       GROUP BY name;`,
      [cardAccountId, sinceDate, throughDate],
    );
    return rows.map((r) => ({ name: r.name, amount: Number(r.amount) }));
  }

  // Each card's debits per day, a cash advance moved off it as a transfer too, a move of debt to another card not: its statements' charges (#1866).
  async getCardChargeDays(sinceDate: string, throughDate: string): Promise<Array<CardActivity & { cardAccountId: number }>> {
    const rows = await this.allAsync<{ card_account_id: number; date: string; amount: number }>(
      `SELECT t.account_id AS card_account_id, t.date, SUM(-t.amount) AS amount
       FROM transactions t
       JOIN accounts card ON card.id = t.account_id AND card.account_type = ?
       LEFT JOIN transfers tr ON tr.id = t.transfer_id
       LEFT JOIN accounts other ON other.id = tr.to_account_id
       WHERE t.amount < 0 AND t.date >= ? AND t.date <= ? AND (other.id IS NULL OR other.account_type <> ?)
       GROUP BY t.account_id, t.date
       ORDER BY t.date;`,
      [AccountType.CREDIT, sinceDate, throughDate, AccountType.CREDIT],
    );
    return rows.map((r) => ({ cardAccountId: Number(r.card_account_id), date: r.date, amount: Number(r.amount) }));
  }

  // The card's net since its last payment, negative when it owes; dates carry no time, so that day's charges count but its credits are the payment.
  async getCardNetSincePayment(cardAccountId: number, paymentDate: string, throughDate: string): Promise<number> {
    const rows = await this.allAsync<{ net: number | null }>(
      `SELECT SUM(amount) AS net FROM transactions
       WHERE account_id = ? AND date <= ? AND (date > ? OR (date = ? AND amount < 0));`,
      [cardAccountId, throughDate, paymentDate, paymentDate],
    );
    return Number(rows[0]?.net ?? 0);
  }

  // Card credits in the window not moved from another card, plus transfers to a card whose only imported leg is the cash outflow.
  async getCardPayments(sinceDate: string, throughDate: string): Promise<Array<CardPayment & { cardAccountId: number }>> {
    const rows = await this.allAsync<{ card_account_id: number; date: string; amount: number; source_account_id: number | null; source_account_name: string | null }>(
      `SELECT t.account_id AS card_account_id, t.date, t.amount, tr.from_account_id AS source_account_id, src.name AS source_account_name
       FROM transactions t
       JOIN accounts card ON card.id = t.account_id AND card.account_type = ?
       LEFT JOIN transfers tr ON tr.id = t.transfer_id
       LEFT JOIN accounts src ON src.id = tr.from_account_id
       WHERE t.amount > 0 AND t.date >= ? AND t.date <= ? AND (src.id IS NULL OR src.account_type <> ?)
       UNION ALL
       SELECT tr.to_account_id, t.date, -t.amount, tr.from_account_id, src.name
       FROM transfers tr
       JOIN accounts card ON card.id = tr.to_account_id AND card.account_type = ?
       JOIN accounts src ON src.id = tr.from_account_id AND src.account_type <> ?
       JOIN transactions t ON t.transfer_id = tr.id AND t.account_id = tr.from_account_id AND t.amount < 0
       WHERE t.date >= ? AND t.date <= ?
         AND NOT EXISTS (SELECT 1 FROM transactions leg WHERE leg.transfer_id = tr.id AND leg.amount > 0)
       ORDER BY 2;`,
      [AccountType.CREDIT, sinceDate, throughDate, AccountType.CREDIT, AccountType.CREDIT, AccountType.CREDIT, sinceDate, throughDate],
    );
    return rows.map((r) => ({
      cardAccountId: Number(r.card_account_id),
      date: r.date,
      amount: Number(r.amount),
      sourceAccountId: r.source_account_id === null ? null : Number(r.source_account_id),
      sourceAccountName: r.source_account_name ?? null,
    }));
  }

  // An account's outflows no transfer ties to anything, the amount as a positive number.
  async getUnpairedOutflows(accountId: number, afterDate: string, throughDate: string): Promise<CardActivity[]> {
    const rows = await this.allAsync<{ date: string; amount: number }>(
      `SELECT date, -amount AS amount FROM transactions
       WHERE account_id = ? AND amount < 0 AND transfer_id IS NULL AND date > ? AND date <= ?
       ORDER BY date;`,
      [accountId, afterDate, throughDate],
    );
    return rows.map((r) => ({ date: r.date, amount: Number(r.amount) }));
  }

  // Cash legs of transfers to a credit card, the payment as a positive amount.
  async getCashPaymentsToCards(sinceDate: string, throughDate: string): Promise<PaidCardPayment[]> {
    const rows = await this.allAsync<{ id: number; card_account_id: number; card_name: string; source_name: string; date: string; amount: number }>(
      `SELECT t.id, card.id AS card_account_id, card.name AS card_name, src.name AS source_name, t.date, -t.amount AS amount
       FROM transactions t
       JOIN accounts src ON src.id = t.account_id AND src.account_type = ?
       JOIN transfers tr ON tr.id = t.transfer_id AND tr.from_account_id = t.account_id
       JOIN accounts card ON card.id = tr.to_account_id AND card.account_type = ?
       WHERE t.amount < 0 AND t.date >= ? AND t.date <= ?
       ORDER BY t.date, t.id;`,
      [AccountType.CASH, AccountType.CREDIT, sinceDate, throughDate],
    );
    return rows.map((r) => ({
      transactionId: Number(r.id),
      cardAccountId: Number(r.card_account_id),
      cardName: r.card_name,
      sourceAccountName: r.source_name,
      date: r.date,
      amount: Number(r.amount),
    }));
  }

  /** The account's latest transaction date, by account key. */
  async getLatestDateForAccount(accountId: number): Promise<string | null> {
    return (await this.getLatestDatesForAccount(accountId)).latest;
  }

  /** Earliest stored date per account, keyed as accountKeyer keys rows. */
  async getEarliestDatesByAccount(): Promise<Map<string, string>> {
    const rows = await this.allAsync<{ account: string; earliest: string }>(
      `SELECT 'id:' || t.account_id AS account, MIN(t.date) AS earliest
       FROM transactions t WHERE t.account_id IS NOT NULL GROUP BY t.account_id
       UNION ALL
       SELECT ${storedAccountKeySql("t", await this.storesAccountNames())}, MIN(t.date)
       FROM transactions t WHERE t.account_id IS NULL GROUP BY 1;`,
    );
    return new Map(rows.map((r) => [r.account, r.earliest]));
  }

  async getLatestCsvDateBefore(accountId: number, before: string): Promise<string | null> {
    const row = await this.getAsync<{ latest: string | null }>(
      `SELECT MAX(t.date) AS latest
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE a.id = ? AND t.external_id IS NULL AND t.date < ?;`,
      [accountId, before],
    );
    return row?.latest ?? null;
  }

  /** Each account's first and last stored day; an account with no rows is left out. */
  async getHistoryRanges(): Promise<Array<{ account_id: number; earliest: string; latest: string }>> {
    return this.allAsync<{ account_id: number; earliest: string; latest: string }>(
      `SELECT a.id AS account_id, MIN(t.date) AS earliest, MAX(t.date) AS latest
       FROM accounts a
       JOIN transactions t ON a.id = t.account_id
       GROUP BY a.id;`,
    );
  }

  /** The last day the account's own rows cover; a row added after the first bank row, inside the bank's days, doesn't count (#2173). */
  async getHeldThrough(accountId: number): Promise<string | null> {
    const row = await this.getAsync<{ held_through: string | null }>(
      `SELECT MAX(t.date) AS held_through
       FROM transactions t
       CROSS JOIN (
         SELECT MIN(date) AS first_day, MIN(created_at) AS first_synced
         FROM transactions WHERE account_id = ? AND external_id IS NOT NULL
       ) bank
       WHERE t.account_id = ? AND t.external_id IS NULL
         AND (bank.first_synced IS NULL OR COALESCE(t.created_at, '') <= bank.first_synced OR t.date < bank.first_day);`,
      [accountId, accountId],
    );
    return row?.held_through ?? null;
  }

  /** The latest date over the account's CSV rows alone, and over every row; NULL when it has none (#747). */
  async getLatestDatesForAccount(accountId: number): Promise<{ latest: string | null; latestCsv: string | null }> {
    const row = await this.getAsync<{ latest: string | null; latest_csv: string | null }>(
      `SELECT MAX(t.date) AS latest, MAX(CASE WHEN t.external_id IS NULL THEN t.date END) AS latest_csv
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE a.id = ?;`,
      [accountId],
    );
    return { latest: row?.latest ?? null, latestCsv: row?.latest_csv ?? null };
  }

  async updateTransactionCategory(id: number, category: string): Promise<void> {
    await this.runAsync(
      `UPDATE transactions SET category = ?, category_source = 'user' WHERE id = ?`,
      [await this.canonicalCategory(category), id],
    );
  }

  async bulkSetCategory(ids: number[], category: string): Promise<{ changed: number; previous: { id: number; category: string; categorySource: string }[] }> {
    const canonical = await this.canonicalCategory(category);
    const ph = ids.map(() => "?").join(",");
    const before = await this.allAsync<{ id: number; category: string; category_source: string }>(
      `SELECT id, category, category_source FROM transactions WHERE id IN (${ph})`,
      ids,
    );
    const changed = before.filter((row) => row.category !== canonical);
    if (changed.length > 0) {
      const changePh = changed.map(() => "?").join(",");
      await this.runAsync(
        `UPDATE transactions SET category = ?, category_source = 'user' WHERE id IN (${changePh})`,
        [canonical, ...changed.map((r) => r.id)],
      );
    }
    return {
      changed: changed.length,
      previous: before.map((row) => ({ id: row.id, category: row.category, categorySource: row.category_source })),
    };
  }

  async bulkRestoreCategories(previous: { id: number; category: string; categorySource: string }[]): Promise<void> {
    for (const row of previous) {
      await this.runAsync(
        `UPDATE transactions SET category = ?, category_source = ? WHERE id = ?`,
        [row.category, row.categorySource, row.id],
      );
    }
  }

  async bulkSetBucket(ids: number[], ruleCategoryId: number | null): Promise<{ changed: number; previous: { id: number; ruleCategoryOverrideId: number | null }[] }> {
    const ph = ids.map(() => "?").join(",");
    const before = await this.allAsync<{ id: number; rule_category_override_id: number | null }>(
      `SELECT id, rule_category_override_id FROM transactions WHERE id IN (${ph})`,
      ids,
    );
    const changed = before.filter((row) => row.rule_category_override_id !== ruleCategoryId);
    if (changed.length > 0) {
      const changePh = changed.map(() => "?").join(",");
      await this.runAsync(
        `UPDATE transactions SET rule_category_override_id = ? WHERE id IN (${changePh})`,
        [ruleCategoryId, ...changed.map((r) => r.id)],
      );
    }
    return {
      changed: changed.length,
      previous: before.map((row) => ({ id: row.id, ruleCategoryOverrideId: row.rule_category_override_id })),
    };
  }

  async bulkRestoreBuckets(previous: { id: number; ruleCategoryOverrideId: number | null }[]): Promise<void> {
    for (const row of previous) {
      await this.runAsync(
        `UPDATE transactions SET rule_category_override_id = ? WHERE id = ?`,
        [row.ruleCategoryOverrideId, row.id],
      );
    }
  }

  /** One free-text note per charge; a new one replaces the old (#2689) */
  async setNote(id: number, note: string): Promise<void> {
    await this.runAsync(`UPDATE transactions SET notes = ? WHERE id = ?`, [note, id]);
  }

  /** Calculates comprehensive financial statistics for transactions matching the given filters */
  async getTransactionStatistics(
    filters: {
      dateFrom?: string;
      dateTo?: string;
      category?: string;
      categoryLeaf?: string[];
      ruleCategory?: string;
      account?: string;
      accountId?: number;
      accountType?: string | string[];
      description?: string;
      amountMin?: number;
      amountMax?: number;
      transactionIds?: number[];
      label?: string;
    } = {},
  ): Promise<{
    total: number;
    average: number;
    largest: number;
    smallest: number;
    oldestDate: string | null;
    newestDate: string | null;
    positiveSum: number;
    negativeSum: number;
    positiveCount: number;
    negativeCount: number;
  }> {
    // Use TransactionFilterBuilder to eliminate code duplication
    const filterBuilder = new TransactionFilterBuilder(this.db);
    await filterBuilder.applyFilters(filters);
    const { whereClause, params } = filterBuilder.build();

    const result = await this.allAsync<{
      total: number;
      average: number;
      largest: number;
      smallest: number;
      oldestDate: string;
      newestDate: string;
      positiveSum: number;
      negativeSum: number;
      positiveCount: number;
      negativeCount: number;
    }>(
      `
      SELECT
        COUNT(*) as total,
        COALESCE(AVG(t.amount), 0) as average,
        COALESCE(MAX(t.amount), 0) as largest,
        COALESCE(MIN(t.amount), 0) as smallest,
        MIN(t.date) as oldestDate,
        MAX(t.date) as newestDate,
        COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END), 0) as positiveSum,
        COALESCE(SUM(CASE WHEN t.amount < 0 THEN t.amount ELSE 0 END), 0) as negativeSum,
        COUNT(CASE WHEN t.amount > 0 THEN 1 END) as positiveCount,
        COUNT(CASE WHEN t.amount < 0 THEN 1 END) as negativeCount
      FROM transactions t
      LEFT JOIN accounts a ON a.id = t.account_id
      ${whereClause}
    `,
      params,
    );

    const stats = result[0];
    return {
      total: Number(stats?.total || 0),
      average: Number(stats?.average || 0),
      largest: Number(stats?.largest || 0),
      smallest: Number(stats?.smallest || 0),
      oldestDate: stats?.oldestDate || null,
      newestDate: stats?.newestDate || null,
      positiveSum: Number(stats?.positiveSum || 0),
      negativeSum: Number(stats?.negativeSum || 0),
      positiveCount: Number(stats?.positiveCount || 0),
      negativeCount: Number(stats?.negativeCount || 0),
    };
  }

  /** Stored rows sharing date and amount with any of the given rows; the caller compares account and description (#403, #2451). */
  async findDuplicateTransactions(
    transactions: Pick<Transaction, "date" | "amount">[],
  ): Promise<Transaction[]> {
    // Each key queried once, or a key split across batches returns its stored rows twice.
    const keys = [
      ...new Map(
        transactions.map((t) => [JSON.stringify([t.date, t.amount]), [t.date, t.amount]]),
      ).values(),
    ];

    const rows: Transaction[] = [];
    for (let i = 0; i < keys.length; i += DUPLICATE_LOOKUP_BATCH) {
      const batch = keys.slice(i, i + DUPLICATE_LOOKUP_BATCH);
      const conditions = batch.map(() => "(date = ? AND amount = ?)").join(" OR ");
      rows.push(
        ...(await this.allAsync<Transaction>(
          `SELECT * FROM transactions WHERE ${conditions}`,
          batch.flat(),
        )),
      );
    }
    return rows;
  }

  /** Deletes a transaction by its ID */
  async deleteTransaction(id: number): Promise<void> {
    await this.runAsync("DELETE FROM transactions WHERE id = ?", [id]);
  }

  /** Marks transactions reviewed; returns the ids this call changed */
  async markAsReviewed(transactionIds: number[]): Promise<number[]> {
    if (transactionIds.length === 0) {
      return [];
    }

    const placeholders = transactionIds.map(() => "?").join(",");
    const query = `
      UPDATE transactions
      SET reviewed = TRUE, reviewed_date = CURRENT_TIMESTAMP
      WHERE id IN (${placeholders})
        AND reviewed = FALSE
      RETURNING id
    `;

    const rows = await this.allAsync<{ id: number }>(query, transactionIds);
    return rows.map((row) => Number(row.id));
  }

  /** Returns how many transactions this call returned to Needs Review */
  async unmarkAsReviewed(transactionIds: number[]): Promise<number> {
    if (transactionIds.length === 0) {
      return 0;
    }

    const placeholders = transactionIds.map(() => "?").join(",");
    return this.runAsync(
      `UPDATE transactions SET reviewed = FALSE, reviewed_date = NULL
       WHERE id IN (${placeholders}) AND reviewed = TRUE`,
      transactionIds,
    );
  }

  /** Cash Status's actual revenue and expense rows (cash accounts only), oldest first: a move between two cash accounts is neither, a move to or from a card or investment account counts and names it (#811, #1915, #1287) */
  async getCashChurnTransactionsForMonth(month: string): Promise<CashChurnTransaction[]> {
    const rows = await this.allAsync<{
      id: number;
      date: string;
      description: string | null;
      amount: number;
      account_name: string;
      transfer_account_name: string | null;
    }>(
      `
      SELECT t.id, t.date, t.description, t.amount, a.name AS account_name, other.name AS transfer_account_name
      FROM transactions t
      INNER JOIN accounts a ON a.id = t.account_id
      LEFT JOIN transfers leg ON leg.id = t.transfer_id
      LEFT JOIN accounts other ON other.id = CASE t.account_id
        WHEN leg.from_account_id THEN leg.to_account_id
        WHEN leg.to_account_id THEN leg.from_account_id
      END
      WHERE a.account_type = 'cash'
        AND t.amount != 0
        AND (a.closed_on IS NULL OR strftime('%Y-%m', t.date) <= strftime('%Y-%m', a.closed_on))
        AND (+t.transfer_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM transfers tr
          INNER JOIN accounts fa ON fa.id = tr.from_account_id AND fa.account_type = 'cash'
          INNER JOIN accounts ta ON ta.id = tr.to_account_id AND ta.account_type = 'cash'
          WHERE tr.id = t.transfer_id
        ))
        AND t.date >= ? AND t.date < ?
      ORDER BY t.date, t.id
      `,
      monthBounds(month),
    );

    return rows.map((row) => ({
      id: Number(row.id),
      date: row.date,
      description: row.description ?? "",
      amount: Number(row.amount),
      accountName: row.account_name,
      transferAccountName: row.transfer_account_name ?? null,
    }));
  }

  /** Cleanup database connection */
  async cleanup(): Promise<void> {
    // If this is a test instance, close the connection
    if (this.db.isTest()) {
      await this.db.close();
    }
    // For production singleton, connection is managed by DatabaseManager
  }
}
