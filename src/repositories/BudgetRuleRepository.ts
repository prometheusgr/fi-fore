import {
  BudgetRule,
  BudgetRuleWithCategories,
  RuleCategory,
  CategoryRuleMapping,
  CategoryRuleMappingWithDetails,
  MonthlyRuleBreakdown,
  BreakdownSource,
  CategoryBucket,
  CategoryBucketWrite,
  CategorySpend,
  CategoryCharge,
  MonthlyCategorySpendRow,
  OwnCategoryBucket,
  PendingPlan,
  UnplannedSpendWindow,
  CategoryBudgetDates,
} from "../models/BudgetRule";
import { DatabaseManager } from "../database/DatabaseManager";
import { bucketKey } from "../services/defaultCategoryBuckets";
import { BaseRepository, SqlParam } from "./BaseRepository";
import { SCENARIO_PLAN_END_SQL, SCENARIO_PLAN_START_SQL } from "./ScenarioRepository";
import {
  countsAsIncomeSql,
  INCOME_CATEGORIES_CTE,
  NOT_A_TRANSFER_LEG,
  uncategorizedDepositSql,
} from "../utils/CategoryClassificationUtils";
import {
  planItemRange,
  planOccurrencesInMonth,
  pinnedKeys,
  PlanCancellation,
  PlanDelay,
} from "../utils/forecastApplicability";
import { CategoryMappingCache } from "../database/CategoryMappingCache";
import { countsAsWantsWhenUnmapped } from "../models/UnmappedPlan";
import { AccountType } from "../models/Account";
import { getCurrentMonth, monthBounds } from "../utils/dateUtils";
import { EFFECTIVE_BUCKET_CTES } from "./effectiveBucketSql";
import { PINNED_OCCURRENCES_SQL, PinnedOccurrence } from "./ForecastRepository";
import {
  calculatePercentages,
  roundMoney,
  percentageOf,
} from "../utils/moneyUtils";

/** A plan item joined to its scenario range and its rule bucket. */
interface PlanRow {
  id: number;
  category: string;
  amount: number;
  frequency: string;
  target_month: string | null;
  end_month: string | null;
  interval_months: number | null;
  account_type: string | null;
  scenario_id: number | null;
  scenario_start_month: string | null;
  scenario_end_month: string | null;
  mapped_rule_id: number | null;
  is_income: number;
  occurrences: number;
}

/** One month's figures before the ratio math: income, uncategorized total, spend per bucket. */
interface BreakdownAmounts {
  income: number;
  byRuleCategory: Map<number, number>;
  uncategorizedAmount: number;
  noCategoryAmount: number;
}

// One group of a month's actuals: rows sharing a category, its effective bucket and how they classify.
interface ActualAmountRow {
  month: string;
  no_category_row: number;
  is_income: number;
  in_income_tree: number;
  uncategorized_deposit: number;
  bucket_id: number | null;
  net: number;
  outflow: number;
}

// A transaction on no account counts as cash, as accountTypeOf() reads it (#2698).
function accountTypeFilter(accountTypes: string[] | undefined, params: SqlParam[]): string {
  if (!accountTypes || accountTypes.length === 0) return "";
  params.push(...accountTypes.map((type) => type.toLowerCase()));
  return `AND COALESCE(NULLIF(a.account_type, ''), '${AccountType.CASH}') IN (${accountTypes.map(() => "?").join(", ")})`;
}

function emptyAmounts(bucketIds: number[] = []): BreakdownAmounts {
  return {
    income: 0,
    byRuleCategory: new Map(bucketIds.map((id) => [id, 0])),
    uncategorizedAmount: 0,
    noCategoryAmount: 0,
  };
}

export class BudgetRuleRepository extends BaseRepository {
  private mappingCache: CategoryMappingCache;

  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
    this.mappingCache = new CategoryMappingCache(this.db);
  }

  // ===== Budget Rules Management =====

  async getActiveBudgetRule(): Promise<BudgetRuleWithCategories | null> {
    const rules = await this.allAsync<BudgetRule>(
      `SELECT * FROM budget_rules WHERE is_active = true LIMIT 1;`
    );

    if (rules.length === 0) {
      return null;
    }

    const rule = rules[0];
    const categories = await this.getRuleCategories(rule.id);

    return {
      ...rule,
      categories,
    };
  }

  async getAllBudgetRules(): Promise<BudgetRuleWithCategories[]> {
    const rules = await this.allAsync<BudgetRule>(
      `SELECT * FROM budget_rules ORDER BY is_active DESC, name ASC;`
    );

    const rulesWithCategories: BudgetRuleWithCategories[] = [];
    for (const rule of rules) {
      const categories = await this.getRuleCategories(rule.id);
      rulesWithCategories.push({
        ...rule,
        categories,
      });
    }

    return rulesWithCategories;
  }

  async getBudgetRuleById(
    id: number
  ): Promise<BudgetRuleWithCategories | null> {
    const rules = await this.allAsync<BudgetRule>(
      `SELECT * FROM budget_rules WHERE id = ?;`,
      [id]
    );

    if (rules.length === 0) {
      return null;
    }

    const rule = rules[0];
    const categories = await this.getRuleCategories(rule.id);

    return {
      ...rule,
      categories,
    };
  }

  async createBudgetRule(name: string, description?: string): Promise<number> {
    await this.runAsync(
      `INSERT INTO budget_rules (name, description, is_active) VALUES (?, ?, false);`,
      [name, description || null]
    );

    const result = await this.allAsync<{ id: number }>(
      `SELECT id FROM budget_rules WHERE name = ? ORDER BY id DESC LIMIT 1;`,
      [name]
    );

    return result[0].id;
  }

  async updateBudgetRule(
    id: number,
    name: string,
    description?: string
  ): Promise<void> {
    await this.runAsync(
      `UPDATE budget_rules SET name = ?, description = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`,
      [name, description || null, id]
    );
  }

  async setActiveBudgetRule(id: number): Promise<void> {
    // Deactivate all rules first
    await this.runAsync(`UPDATE budget_rules SET is_active = false;`);

    // Activate the specified rule
    await this.runAsync(
      `UPDATE budget_rules SET is_active = true, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`,
      [id]
    );
  }

  async deleteBudgetRule(id: number): Promise<void> {
    // Delete rule categories first (cascade)
    await this.runAsync(
      `DELETE FROM rule_categories WHERE budget_rule_id = ?;`,
      [id]
    );

    // Delete the rule
    await this.runAsync(`DELETE FROM budget_rules WHERE id = ?;`, [id]);
  }

  // ===== Rule Categories Management =====

  async getRuleCategories(budgetRuleId: number): Promise<RuleCategory[]> {
    return this.allAsync<RuleCategory>(
      `SELECT * FROM rule_categories WHERE budget_rule_id = ? ORDER BY display_order ASC;`,
      [budgetRuleId]
    );
  }

  async createRuleCategory(
    budgetRuleId: number,
    name: string,
    percentage: number,
    displayOrder: number,
    colorCode?: string
  ): Promise<number> {
    await this.runAsync(
      `INSERT INTO rule_categories (budget_rule_id, name, percentage, display_order, color_code) VALUES (?, ?, ?, ?, ?);`,
      [budgetRuleId, name, percentage, displayOrder, colorCode || null]
    );

    const result = await this.allAsync<{ id: number }>(
      `SELECT id FROM rule_categories WHERE budget_rule_id = ? AND name = ? ORDER BY id DESC LIMIT 1;`,
      [budgetRuleId, name]
    );

    return result[0].id;
  }

  async updateRuleCategory(
    id: number,
    name: string,
    percentage: number,
    displayOrder: number,
    colorCode?: string
  ): Promise<void> {
    await this.runAsync(
      `UPDATE rule_categories SET name = ?, percentage = ?, display_order = ?, color_code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`,
      [name, percentage, displayOrder, colorCode || null, id]
    );
  }

  async deleteRuleCategory(id: number): Promise<void> {
    await this.runAsync(`DELETE FROM rule_categories WHERE id = ?;`, [id]);
  }

  // ===== Category Mappings =====

  async getCategoryRuleMappings(
    budgetRuleId?: number
  ): Promise<CategoryRuleMappingWithDetails[]> {
    let sql = `
      SELECT
        crm.id,
        crm.category_id,
        crm.rule_category_id,
        crm.assumed,
        c.name as category_name,
        rc.name as rule_category_name,
        crm.created_at,
        crm.updated_at
      FROM category_rule_mappings crm
      INNER JOIN categories c ON crm.category_id = c.id
      INNER JOIN rule_categories rc ON crm.rule_category_id = rc.id
    `;

    const params: SqlParam[] = [];
    if (budgetRuleId !== undefined) {
      sql += ` WHERE rc.budget_rule_id = ?`;
      params.push(budgetRuleId);
    }

    sql += ` ORDER BY c.name ASC;`;

    const mappings = await this.allAsync<CategoryRuleMappingWithDetails>(sql, params);

    // Build category paths
    const result: CategoryRuleMappingWithDetails[] = [];
    for (const mapping of mappings) {
      const path = await this.buildCategoryPath(mapping.category_id);
      result.push({
        ...mapping,
        category_path: path,
      });
    }

    return result;
  }

  private async buildCategoryPath(categoryId: number): Promise<string> {
    const categories = await this.allAsync<{
      name: string;
      parent_id: number | null;
    }>(`SELECT name, parent_id FROM categories WHERE id = ?;`, [categoryId]);

    if (categories.length === 0) {
      return "";
    }

    const category = categories[0];
    if (category.parent_id === null) {
      return category.name;
    }

    const parentPath = await this.buildCategoryPath(category.parent_id);
    return `${parentPath} > ${category.name}`;
  }

  async getCategoryRuleMappingByCategory(
    categoryId: number
  ): Promise<CategoryRuleMapping | null> {
    const mappings = await this.allAsync<CategoryRuleMapping>(
      `SELECT * FROM category_rule_mappings WHERE category_id = ? LIMIT 1;`,
      [categoryId]
    );

    return mappings.length > 0 ? mappings[0] : null;
  }

  async setCategoryRuleMapping(
    categoryId: number,
    ruleCategoryId: number
  ): Promise<void> {
    // Delete existing mapping if any
    await this.runAsync(
      `DELETE FROM category_rule_mappings WHERE category_id = ?;`,
      [categoryId]
    );

    // Insert new mapping
    await this.runAsync(
      `INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (?, ?);`,
      [categoryId, ruleCategoryId]
    );
    
    // Refresh cache for this category
    await this.mappingCache.refreshCategoriesCache([categoryId]);
  }

  // One transaction for many mappings; `assumed` marks a bucket fi-fore picked, omitted means the user chose it (#758).
  async bulkSetCategoryRuleMappings(
    mappings: Array<{ categoryId: number; ruleCategoryId: number | null; assumed?: boolean }>
  ): Promise<void> {
    if (mappings.length === 0) return;

    const categoryIds = mappings.map(m => m.categoryId);

    await this.runAsync("BEGIN TRANSACTION;");
    try {
      // Delete existing mappings for all categories in one query
      const placeholders = categoryIds.map(() => '?').join(', ');
      await this.runAsync(
        `DELETE FROM category_rule_mappings WHERE category_id IN (${placeholders});`,
        categoryIds
      );

      // Insert new mappings (filter out null ruleCategoryIds)
      const validMappings = mappings.filter(m => m.ruleCategoryId !== null);
      if (validMappings.length > 0) {
        const values: SqlParam[] = [];
        const valuePlaceholders = validMappings.map(m => {
          values.push(m.categoryId, m.ruleCategoryId, m.assumed === true ? 1 : 0);
          return '(?, ?, ?)';
        }).join(', ');

        await this.runAsync(
          `INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES ${valuePlaceholders};`,
          values
        );
      }

      await this.runAsync("COMMIT;");
    } catch (err) {
      await this.runAsync("ROLLBACK;");
      throw err;
    }

    // Refresh cache for all affected categories (only after successful commit)
    await this.mappingCache.refreshCategoriesCache(categoryIds);
  }

  /** Outflow per category name in one month, minus rows re-bucketed by hand, keyed in lower case; categories with none are absent (#758). */
  async sumOutflowByCategory(
    month: string,
    categoryNames: string[]
  ): Promise<Map<string, number>> {
    if (categoryNames.length === 0) return new Map();
    const placeholders = categoryNames.map(() => "?").join(", ");
    const rows = await this.allAsync<{ category: string; amount: number }>(
      `SELECT LOWER(TRIM(t.category)) AS category, COALESCE(SUM(-t.amount), 0) AS amount
       FROM transactions t
       WHERE t.date >= ? AND t.date < ? AND t.amount < 0
         AND +t.rule_category_override_id IS NULL -- unary + on a column keeps SQLite on the date index (#1708)
         AND ${NOT_A_TRANSFER_LEG}
         AND LOWER(TRIM(t.category)) IN (${placeholders})
       GROUP BY LOWER(TRIM(t.category));`,
      [...monthBounds(month), ...categoryNames.map((name) => name.toLowerCase())]
    );
    return new Map(
      rows.map((row) => [String(row.category), Number(row.amount)])
    );
  }

  async deleteCategoryRuleMapping(categoryId: number): Promise<void> {
    await this.runAsync(
      `DELETE FROM category_rule_mappings WHERE category_id = ?;`,
      [categoryId]
    );
    
    // Refresh cache for this category
    await this.mappingCache.refreshCategoriesCache([categoryId]);
  }

  /** The fields a row's bucket edit reads from one charge (#2424). */
  async getChargeBucketFields(
    transactionId: number
  ): Promise<{ category: string; rule_category_override_id: number | null; account_default_rule_category_id: number | null } | null> {
    const row = await this.getAsync<{ category: string | null; rule_category_override_id: number | null; account_default_rule_category_id: number | null }>(
      `SELECT t.category, t.rule_category_override_id, a.default_rule_category_id AS account_default_rule_category_id
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id WHERE t.id = ?;`,
      [transactionId]
    );
    return row ? { ...row, category: row.category ?? "" } : null;
  }

  async getCategoryIdByName(name: string): Promise<number | null> {
    const row = await this.getAsync<{ id: number }>(`SELECT id FROM categories WHERE name = ?;`, [name]);
    return row ? Number(row.id) : null;
  }

  async getOwnCategoryBucket(categoryId: number): Promise<OwnCategoryBucket | null> {
    const row = await this.getAsync<{ rule_category_id: number; assumed: number }>(
      `SELECT rule_category_id, assumed FROM category_rule_mappings WHERE category_id = ?;`,
      [categoryId]
    );
    return row ? { ruleCategoryId: Number(row.rule_category_id), assumed: row.assumed === 1 } : null;
  }

  /** The category's charges whose bucket comes from its mapping: no override, no account default. */
  async countChargesTakingCategoryBucket(category: string): Promise<number> {
    const row = await this.getAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
       WHERE t.category = ? AND t.rule_category_override_id IS NULL AND a.default_rule_category_id IS NULL;`,
      [category]
    );
    return Number(row?.count ?? 0);
  }

  /** The category's mapping and the charge's override in one transaction, so a failed write changes neither (#2424). */
  async writeCategoryBucket(write: CategoryBucketWrite): Promise<void> {
    await this.db.executeTransaction(async (tx) => {
      await tx.runAsync(`DELETE FROM category_rule_mappings WHERE category_id = ?;`, [write.categoryId]);
      if (write.mapping) {
        await tx.runAsync(
          `INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (?, ?, ?);`,
          [write.categoryId, write.mapping.ruleCategoryId, write.mapping.assumed ? 1 : 0]
        );
      }
      await tx.runAsync(`UPDATE transactions SET rule_category_override_id = ? WHERE id = ?;`, [
        write.overrideId,
        write.transactionId,
      ]);
    });
    await this.mappingCache.refreshCategoriesCache([write.categoryId]);
  }

  // ===== Account & Transaction Defaults =====

  async setAccountDefaultRuleCategory(
    accountId: number,
    ruleCategoryId: number | null
  ): Promise<void> {
    await this.runAsync(
      `UPDATE accounts SET default_rule_category_id = ? WHERE id = ?;`,
      [ruleCategoryId, accountId]
    );
  }

  async setTransactionRuleCategoryOverride(
    transactionId: number,
    ruleCategoryId: number | null
  ): Promise<void> {
    await this.runAsync(
      `UPDATE transactions SET rule_category_override_id = ? WHERE id = ?;`,
      [ruleCategoryId, transactionId]
    );
  }

  // ===== Monthly Breakdown Calculation =====

  async getHistoricalRuleBreakdown(
    startMonth: string,
    endMonth: string,
    accountTypes?: string[]
  ): Promise<{
    months: string[];
    breakdowns: (MonthlyRuleBreakdown | null)[];
  }> {
    // Get active budget rule
    const activeRule = await this.getActiveBudgetRule();
    if (!activeRule) {
      return { months: [], breakdowns: [] };
    }

    const months = this.generateMonthRange(startMonth, endMonth);
    return { months, breakdowns: await this.getRuleBreakdownsForMonths(months, accountTypes, activeRule) };
  }

  // getMonthlyRuleBreakdown per month, past months' actuals in one query; a month that fails to load fails the read (#2639).
  async getRuleBreakdownsForMonths(
    months: string[],
    accountTypes?: string[],
    activeRule?: BudgetRuleWithCategories | null
  ): Promise<(MonthlyRuleBreakdown | null)[]> {
    const rule = activeRule ?? (await this.getActiveBudgetRule());
    if (!rule) return months.map(() => null);
    const currentMonth = getCurrentMonth();
    const pastMonths = months.filter((month) => month <= currentMonth);
    const actuals = await this.loadActualAmountsByMonth(pastMonths, accountTypes, rule);
    return Promise.all(
      months.map(async (month) => {
        const amounts = month <= currentMonth ? actuals.get(month) : await this.loadPlanAmounts(month, accountTypes);
        return amounts ? this.buildRuleBreakdown(month, rule, amounts) : null;
      })
    );
  }

  private generateMonthRange(startMonth: string, endMonth: string): string[] {
    const months: string[] = [];
    const [startYear, startMonthNum] = startMonth.split("-").map(Number);
    const [endYear, endMonthNum] = endMonth.split("-").map(Number);

    let currentYear = startYear;
    let currentMonth = startMonthNum;

    while (
      currentYear < endYear ||
      (currentYear === endYear && currentMonth <= endMonthNum)
    ) {
      const monthStr = `${currentYear}-${String(currentMonth).padStart(
        2,
        "0"
      )}`;
      months.push(monthStr);

      currentMonth++;
      if (currentMonth > 12) {
        currentMonth = 1;
        currentYear++;
      }
    }

    return months;
  }

  async getMonthlyRuleBreakdown(
    month: string,
    accountTypes?: string[],
    source?: BreakdownSource,
    activeRule?: BudgetRuleWithCategories | null
  ): Promise<MonthlyRuleBreakdown> {
    // Callers that need more than one source pass the rule so it is read once
    const rule = activeRule ?? (await this.getActiveBudgetRule());
    if (!rule) {
      throw new Error("No active budget rule found");
    }

    // Future months use the plan unless the caller picks a source
    const useForecast = source ? source === "forecast" : month > getCurrentMonth();
    const amounts = useForecast
      ? await this.loadPlanAmounts(month, accountTypes)
      : await this.loadActualAmounts(month, accountTypes, rule);

    return this.buildRuleBreakdown(month, rule, amounts);
  }

  /** Each month's actual breakdown from one grouped query, or each month's plan breakdown (#2430) */
  async getBreakdownsFrom(source: BreakdownSource, months: string[], rule: BudgetRuleWithCategories, accountTypes?: string[]): Promise<MonthlyRuleBreakdown[]> {
    if (source === "forecast") {
      return Promise.all(months.map(async (month) => this.buildRuleBreakdown(month, rule, await this.loadPlanAmounts(month))));
    }
    const actuals = await this.loadActualAmountsByMonth(months, accountTypes, rule);
    return months.map((month) => this.buildRuleBreakdown(month, rule, actuals.get(month) ?? emptyAmounts()));
  }

  /** The month's actuals plus the plan still to come: the ratio as it will read at month end. */
  async getProjectedMonthBreakdown(
    month: string,
    rule: BudgetRuleWithCategories,
    pending: PendingPlan
  ): Promise<MonthlyRuleBreakdown> {
    const actual = await this.loadActualAmounts(month, undefined, rule);
    const byRuleCategory = new Map(actual.byRuleCategory);
    for (const [ruleCategoryId, amount] of pending.spendByRuleCategory) {
      byRuleCategory.set(ruleCategoryId, (byRuleCategory.get(ruleCategoryId) ?? 0) + amount);
    }
    return this.buildRuleBreakdown(month, rule, {
      income: roundMoney(actual.income + pending.income),
      byRuleCategory,
      uncategorizedAmount: actual.uncategorizedAmount + pending.unbucketedSpend,
      noCategoryAmount: actual.noCategoryAmount,
    });
  }

  /** The month's actual spending per category and effective bucket: what a flagged gap is made of (#1140). */
  async getActualCategorySpend(month: string): Promise<CategorySpend[]> {
    const rows = await this.allAsync<{ category: string; rule_category_id: number | null; amount: number }>(
      `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
       SELECT c.name AS category,
              COALESCE(t.rule_category_override_id, a.default_rule_category_id, em.mapped_rule_id) AS rule_category_id,
              -SUM(t.amount) AS amount
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       INNER JOIN categories c ON +t.category = c.name
       LEFT JOIN effective_mappings em ON c.id = em.original_category_id
       WHERE t.date >= ? AND t.date < ?
         AND ${NOT_A_TRANSFER_LEG}
         AND NOT ${countsAsIncomeSql("c.id", "t.category", "t.amount")}
       GROUP BY c.name, rule_category_id
       HAVING SUM(t.amount) < 0`,
      monthBounds(month)
    );
    return rows.map((row) => ({
      category: row.category,
      ruleCategoryId: row.rule_category_id,
      amount: roundMoney(Number(row.amount)),
    }));
  }

  // Recurring is spend matched (not merely suggested) to a plan item that repeats (#1815).
  async getActualCategorySpendByMonth(firstMonth: string, lastMonth: string, accountTypes?: string[]): Promise<MonthlyCategorySpendRow[]> {
    const params: SqlParam[] = [monthBounds(firstMonth)[0], monthBounds(lastMonth)[1]];
    const accountFilter = accountTypeFilter(accountTypes, params);
    const rows = await this.allAsync<{ month: string; category: string; rule_category_id: number | null; amount: number; recurring: number }>(
      `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
       SELECT substr(t.date, 1, 7) AS month,
              c.name AS category,
              COALESCE(t.rule_category_override_id, a.default_rule_category_id, em.mapped_rule_id) AS rule_category_id,
              -SUM(t.amount) AS amount,
              -SUM(CASE WHEN EXISTS (
                SELECT 1 FROM reconciliation_matches rm JOIN forecasts f ON f.id = rm.forecast_item_id
                WHERE rm.transaction_id = t.id AND rm.match_type != 'suggested' AND f.frequency != 'once'
              ) THEN t.amount ELSE 0 END) AS recurring
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       INNER JOIN categories c ON +t.category = c.name
       LEFT JOIN effective_mappings em ON c.id = em.original_category_id
       WHERE t.date >= ? AND t.date < ?
         AND ${NOT_A_TRANSFER_LEG}
         AND NOT ${countsAsIncomeSql("c.id", "t.category", "t.amount")}
         ${accountFilter}
       GROUP BY month, c.name, rule_category_id
       HAVING SUM(t.amount) < 0`,
      params
    );
    return rows.map((row) => ({
      month: row.month,
      category: row.category,
      ruleCategoryId: row.rule_category_id,
      amount: roundMoney(Number(row.amount)),
      recurring: roundMoney(Number(row.recurring)),
    }));
  }

  // Unmatched, netted over the whole window so a month of refunds lowers the total; history rows predate the plan (#1113, #2664).
  async getUnplannedSpendWindow(firstMonth: string, lastMonth: string): Promise<UnplannedSpendWindow> {
    const bounds = [monthBounds(firstMonth)[0], monthBounds(lastMonth)[1]];
    const [rows, [months]] = await Promise.all([
      this.allAsync<{ month: string; category: string; rule_category_id: number | null; amount: number }>(
        `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
         SELECT substr(t.date, 1, 7) AS month,
                c.name AS category,
                COALESCE(t.rule_category_override_id, a.default_rule_category_id, em.mapped_rule_id) AS rule_category_id,
                -SUM(t.amount) AS amount
         FROM transactions t
         LEFT JOIN accounts a ON a.id = t.account_id
         INNER JOIN categories c ON +t.category = c.name
         LEFT JOIN effective_mappings em ON c.id = em.original_category_id
         WHERE t.date >= ? AND t.date < ?
           AND t.is_history = 0
           AND ${NOT_A_TRANSFER_LEG}
           AND NOT ${countsAsIncomeSql("c.id", "t.category", "t.amount")}
           AND NOT EXISTS (SELECT 1 FROM reconciliation_matches rm WHERE rm.transaction_id = t.id AND rm.match_type != 'suggested')
         GROUP BY month, c.name, rule_category_id`,
        bounds
      ),
      this.allAsync<{ months: number }>(
        "SELECT COUNT(DISTINCT substr(date, 1, 7)) AS months FROM transactions WHERE date >= ? AND date < ? AND is_history = 0",
        bounds
      ),
    ]);
    return {
      months: Number(months?.months ?? 0),
      rows: rows.map((row) => ({ month: row.month, category: row.category, ruleCategoryId: row.rule_category_id, amount: roundMoney(Number(row.amount)) })),
    };
  }

  /** The base plan's category budgets, scenarios aside, with the dates that say which months they covered (#2674). */
  async getCategoryBudgetDates(): Promise<CategoryBudgetDates[]> {
    return this.allAsync<CategoryBudgetDates>(
      `SELECT category, frequency, target_month, end_month, interval_months
       FROM forecasts WHERE forecast_type = 'category' AND scenario_id IS NULL`
    );
  }

  /** The month's actual charges with description and effective bucket (#2581). */
  async getActualCategoryCharges(month: string, accountTypes?: string[]): Promise<CategoryCharge[]> {
    const params: SqlParam[] = [...monthBounds(month)];
    const accountFilter = accountTypeFilter(accountTypes, params);
    const rows = await this.allAsync<{ category: string; rule_category_id: number | null; description: string | null; amount: number }>(
      `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
       SELECT c.name AS category,
              COALESCE(t.rule_category_override_id, a.default_rule_category_id, em.mapped_rule_id) AS rule_category_id,
              t.description AS description,
              -t.amount AS amount
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       INNER JOIN categories c ON +t.category = c.name
       LEFT JOIN effective_mappings em ON c.id = em.original_category_id
       WHERE t.date >= ? AND t.date < ?
         AND ${NOT_A_TRANSFER_LEG}
         AND NOT ${countsAsIncomeSql("c.id", "t.category", "t.amount")}
         ${accountFilter}`,
      params
    );
    return rows.map((row) => ({
      category: row.category,
      ruleCategoryId: row.rule_category_id,
      description: row.description ?? "",
      amount: roundMoney(Number(row.amount)),
    }));
  }

  /** The same from the plan rows that apply to the month; a category with no bucket is kept on request, as its actual spend is placed (#2680). */
  async getPlanCategorySpend(month: string, keepUnbucketed = false): Promise<CategorySpend[]> {
    const rows = await this.loadApplicablePlanRows(month);
    return rows
      .filter((row) => row.is_income !== 1 && row.amount < 0 && (keepUnbucketed || row.mapped_rule_id !== null))
      .map((row) => ({
        category: row.category,
        ruleCategoryId: row.mapped_rule_id,
        amount: roundMoney(Math.abs(Number(row.amount) * row.occurrences)),
      }));
  }

  /** Every category's effective bucket, so plan items can be placed without one query each. */
  async getBucketsByCategoryName(): Promise<Map<string, CategoryBucket>> {
    const rows = await this.allAsync<{
      id: number;
      name: string;
      mapped_rule_id: number | null;
      is_income: number;
      assumed: number;
    }>(`
      WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
      SELECT c.id, c.name,
             em.mapped_rule_id,
             c.id IN (SELECT id FROM income_categories) AS is_income,
             COALESCE(src.assumed, 0) AS assumed
      FROM categories c
      LEFT JOIN effective_mappings em ON em.original_category_id = c.id
      LEFT JOIN category_rule_mappings src ON src.category_id = em.mapped_from_id
    `);
    return new Map(
      rows.map((row) => [
        row.name,
        { categoryId: Number(row.id), ruleCategoryId: row.mapped_rule_id, isIncome: row.is_income === 1, assumed: row.assumed === 1 },
      ])
    );
  }

  // Read once so the savings math and the per-category results share them.
  private async loadActualAmounts(
    month: string,
    accountTypes: string[] | undefined,
    rule: BudgetRuleWithCategories
  ): Promise<BreakdownAmounts> {
    return (await this.loadActualAmountsByMonth([month], accountTypes, rule)).get(month) ?? emptyAmounts();
  }

  // Every month's income, bucket, uncategorized and no-category actuals from one grouped query over the range (#1711).
  private async loadActualAmountsByMonth(
    months: string[],
    accountTypes: string[] | undefined,
    rule: BudgetRuleWithCategories
  ): Promise<Map<string, BreakdownAmounts>> {
    const byMonth = new Map<string, BreakdownAmounts>();
    if (months.length === 0) return byMonth;
    const sorted = [...months].sort();
    const params: SqlParam[] = [monthBounds(sorted[0])[0], monthBounds(sorted[sorted.length - 1])[1]];
    const accountFilter = accountTypeFilter(accountTypes, params);
    const rows = await this.allAsync<ActualAmountRow>(
      `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
       SELECT substr(t.date, 1, 7) AS month,
              c.id IS NULL AS no_category_row,
              ${countsAsIncomeSql("c.id", "t.category", "t.amount")} AS is_income,
              COALESCE(c.id IN (SELECT id FROM income_categories), 0) AS in_income_tree,
              ${uncategorizedDepositSql("t.category", "t.amount")} AS uncategorized_deposit,
              COALESCE(t.rule_category_override_id, a.default_rule_category_id, em.mapped_rule_id) AS bucket_id,
              SUM(t.amount) AS net,
              SUM(CASE WHEN t.amount < 0 THEN t.amount ELSE 0 END) AS outflow
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON +t.category = c.name -- unary + on a column keeps SQLite on the date index (#1708)
       LEFT JOIN effective_mappings em ON c.id = em.original_category_id
       WHERE t.date >= ? AND t.date < ?
         AND ${NOT_A_TRANSFER_LEG}
         ${accountFilter}
       GROUP BY month, c.name, no_category_row, is_income, in_income_tree, uncategorized_deposit, bucket_id`,
      params
    );
    const ruleBuckets = rule.categories.filter((category) => category.name.toLowerCase() !== "ignore");
    for (const month of months) byMonth.set(month, emptyAmounts(ruleBuckets.map((bucket) => bucket.id)));
    const income = new Map<string, number>();
    const noCategory = new Map<string, number>();
    for (const row of rows) {
      const amounts = byMonth.get(row.month);
      if (!amounts) continue;
      const net = Number(row.net);
      if (row.is_income) income.set(row.month, (income.get(row.month) ?? 0) + net);
      if (row.no_category_row) {
        if (!row.uncategorized_deposit) noCategory.set(row.month, (noCategory.get(row.month) ?? 0) - net);
        continue;
      }
      if (row.bucket_id === null && !row.in_income_tree) amounts.uncategorizedAmount += Number(row.outflow);
      if (row.is_income || row.bucket_id === null || !amounts.byRuleCategory.has(row.bucket_id)) continue;
      // A refund nets inside its own category, as Days does, and never drives a category below zero (#1403).
      amounts.byRuleCategory.set(row.bucket_id, amounts.byRuleCategory.get(row.bucket_id)! + Math.max(0, -net));
    }
    for (const [month, amounts] of byMonth) {
      amounts.income = Math.abs(income.get(month) ?? 0);
      amounts.uncategorizedAmount = Math.abs(amounts.uncategorizedAmount);
      amounts.noCategoryAmount = Math.max(0, roundMoney(noCategory.get(month) ?? 0));
    }
    return byMonth;
  }

  /** The same amounts from the plan: one pass over the rows that apply to the month. */
  private async loadPlanAmounts(
    month: string,
    accountTypes?: string[]
  ): Promise<BreakdownAmounts> {
    const rows = await this.loadApplicablePlanRows(month, accountTypes);
    const byRuleCategory = new Map<number, number>();
    let income = 0;
    let unmappedSpend = 0;

    for (const row of rows) {
      // A delayed-in occurrence counts on top of the month's own (#641).
      const amount = Number(row.amount) * row.occurrences;
      if (row.is_income === 1) {
        income += amount;
        continue;
      }
      if (row.amount >= 0) continue;
      if (row.mapped_rule_id === null) {
        if (countsAsWantsWhenUnmapped(row.account_type)) unmappedSpend += Math.abs(amount);
        continue;
      }
      byRuleCategory.set(
        row.mapped_rule_id,
        (byRuleCategory.get(row.mapped_rule_id) ?? 0) + Math.abs(amount)
      );
    }

    return { income: roundMoney(income), byRuleCategory, uncategorizedAmount: roundMoney(unmappedSpend), noCategoryAmount: 0 };
  }

  private buildRuleBreakdown(
    month: string,
    rule: BudgetRuleWithCategories,
    { income, byRuleCategory, uncategorizedAmount, noCategoryAmount }: BreakdownAmounts
  ): MonthlyRuleBreakdown {
    const savingsCategory = rule.categories.find(
      (cat) => bucketKey(cat.name) === "savings"
    );
    const wantsCategory = rule.categories.find(
      (cat) => cat.name.toLowerCase() === "wants"
    );

    const explicitSavings = savingsCategory
      ? byRuleCategory.get(savingsCategory.id) || 0
      : 0;

    // STEP 2: spending for every non-Savings, non-Ignore category (N + W)
    let totalNonSavingsSpending = 0;
    for (const ruleCategory of rule.categories) {
      const isIgnoreCategory = ruleCategory.name.toLowerCase() === "ignore";
      if (isIgnoreCategory || ruleCategory.id === savingsCategory?.id) continue;
      totalNonSavingsSpending += byRuleCategory.get(ruleCategory.id) || 0;
    }

    // STEP 3: S_a = max(0, I - (N + W + S_e + U)); U, spending with no category, is in no bucket (#1404)
    const automaticSavings = Math.max(
      0,
      income - totalNonSavingsSpending - explicitSavings - noCategoryAmount
    );
    const totalSavings = explicitSavings + automaticSavings;

    interface CategoryData {
      ruleCategory: RuleCategory;
      actualAmount: number;
      targetAmount: number;
    }
    const categoryData: CategoryData[] = [];

    for (const ruleCategory of rule.categories) {
      const isIgnoreCategory = ruleCategory.name.toLowerCase() === "ignore";
      // Skip Ignore category (not displayed)
      if (isIgnoreCategory) continue;

      let actualAmount: number;
      if (ruleCategory.id === savingsCategory?.id) {
        // For Savings: use total savings (S_e + S_a)
        actualAmount = totalSavings;
      } else {
        actualAmount = byRuleCategory.get(ruleCategory.id) || 0;
        // Uncategorized spending is defaulted to "Wants" so all of it is counted
        if (ruleCategory.id === wantsCategory?.id) {
          actualAmount += uncategorizedAmount;
        }
      }

      categoryData.push({
        ruleCategory,
        actualAmount: roundMoney(actualAmount),
        targetAmount: percentageOf(income, ruleCategory.percentage),
      });
    }

    // STEP 6: percentages that sum to exactly 100% (largest remainder method)
    const percentages = calculatePercentages(
      categoryData.map((category) => category.actualAmount),
      2
    );

    return {
      month,
      income,
      rule_categories: categoryData.map(({ ruleCategory, actualAmount, targetAmount }, i) => ({
        rule_category_id: ruleCategory.id,
        rule_category_name: ruleCategory.name,
        target_amount: targetAmount,
        target_percentage: ruleCategory.percentage,
        actual_amount: actualAmount,
        difference: roundMoney(actualAmount - targetAmount),
        percentage_actual: percentages[i],
        color_code: ruleCategory.color_code,
      })),
      // Counted in "Wants" above, tracked separately for a future review feature
      uncategorized_amount: Math.max(uncategorizedAmount, 0),
      unassigned_amount: savingsCategory ? roundMoney(automaticSavings) : 0,
      no_category_amount: noCategoryAmount,
    };
  }

  private async loadApplicablePlanRows(
    month: string,
    accountTypes?: string[]
  ): Promise<PlanRow[]> {
    const sql = `
      WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
      SELECT
        f.id,
        f.category,
        f.amount,
        f.frequency,
        f.target_month,
        f.end_month,
        f.interval_months,
        f.account_type,
        f.scenario_id,
        ${SCENARIO_PLAN_START_SQL} as scenario_start_month,
        ${SCENARIO_PLAN_END_SQL} as scenario_end_month,
        em.mapped_rule_id,
        ${countsAsIncomeSql("c.id", "f.category", "f.amount")} as is_income
      FROM forecasts f
      LEFT JOIN categories c ON f.category = c.name
      LEFT JOIN effective_mappings em ON c.id = em.original_category_id
      LEFT JOIN scenarios s ON f.scenario_id = s.id
      WHERE f.scenario_id IS NULL OR s.is_active = true
    `;

    const [rows, delays, cancellations, matched] = await Promise.all([
      this.allAsync<Omit<PlanRow, "occurrences">>(sql),
      this.allAsync<PlanDelay>(
        `SELECT forecast_id, from_month, to_month FROM forecast_delays`
      ),
      this.allAsync<PlanCancellation>(
        `SELECT forecast_id, cancelled_month, is_permanent FROM forecast_cancellations`
      ),
      this.allAsync<PinnedOccurrence>(PINNED_OCCURRENCES_SQL),
    ]);
    const pinned = pinnedKeys(matched);
    const wantedTypes = accountTypes?.map((type) => type.toLowerCase());

    return rows
      .filter((row) => {
        if (
          wantedTypes &&
          wantedTypes.length > 0 &&
          !wantedTypes.includes(String(row.account_type || "").toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .map((row) => {
        const { startMonth, endMonth } = planItemRange(row);
        return {
          ...row,
          occurrences: planOccurrencesInMonth(row, month, startMonth, endMonth, {
            delays,
            cancellations,
            pinned,
          }),
        };
      })
      .filter((row) => row.occurrences > 0);
  }
}
