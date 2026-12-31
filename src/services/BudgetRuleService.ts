import { coversEveryAccountType } from "../models/Account";
import {
  BucketOption,
  BucketPickerContext,
  BucketSource,
  CategoryBucketChange,
  CategoryBucketSet,
  CategoryBucketWrite,
  CategoryCharge,
  BudgetRuleWithCategories,
  CategoryBucket,
  CategoryRuleMappingWithDetails,
  CategorySpend,
  MonthlyRuleBreakdown,
  PendingPlan,
  PlanBucketing,
  TypicalUnplannedLine,
} from "../models/BudgetRule";
import { BudgetRuleRepository } from "../repositories/BudgetRuleRepository";
import type { BucketLine } from "../models/MonthTrends";
import { ratioBreakdown } from "./ratioBreakdown";
import { groupBreakdown } from "./ratioBreakdownGroups";
import { expenseParents } from "../utils/categoryParents";
import { drillIn, drillInMonths, type MonthlyCategorySpend } from "./bucketDrillIn";
import { calculatePercentages, round, roundMoney } from "../utils/moneyUtils";
import { addMonths, getCurrentMonth } from "../utils/dateUtils";
import type { HouseholdClockService } from "./HouseholdClockService";
import { MonthlyReconciliation, TransactionWithMatch } from "../models/Reconciliation";
import { isUncategorized } from "../utils/CategoryClassificationUtils";

type BucketLabelFields = Pick<
  TransactionWithMatch,
  | "category"
  | "rule_category_override_id"
  | "account_default_rule_category_id"
  | "effective_rule_category_id"
  | "effective_rule_category_name"
  | "effective_rule_category_color"
  | "effective_rule_category_source"
  | "effective_rule_category_assumed"
>;

function bucketSourceOf(
  row: Pick<TransactionWithMatch, "rule_category_override_id" | "account_default_rule_category_id">,
  fromCategory: CategoryBucket | undefined,
): [BucketSource, number | null | undefined] {
  if (row.rule_category_override_id != null) return ["override", row.rule_category_override_id];
  if (row.account_default_rule_category_id != null) return ["account", row.account_default_rule_category_id];
  return ["category", fromCategory?.ruleCategoryId];
}

type PlanBucketFields = { category: string; effective_rule_category_name?: string; effective_rule_category_color?: string };
import {
  BucketSpendRow,
  gapContributors,
  isSavingsBucket,
  mixVerdict,
  pendingPlanFromReconciliation,
  pendingShares,
  addTypicalUnplanned,
  plannedThisMonth,
  typicalStillToCome,
  monthShareLeft,
  budgetCoveredMonths,
  sumOutsideBudgets,
} from "./monthMixForecast";
import { bucketKey, SAVINGS_BUCKET, SAVINGS_BUCKET_COLOR, NEEDS_BUCKET_COLOR, WANTS_BUCKET_COLOR } from "./defaultCategoryBuckets";
import { isHexColor } from "../utils/validation";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { CategoryService } from "./CategoryService";
import { BucketedItem, bucketDrivers, ComingUpItem } from "./comingUp";
import {
  needsAboveBandEveryMonth,
  NeedsFirstReading,
  needsFirstReading,
  needsFirstWindow,
  NeedsMonth,
} from "./needsFirstReading";
import type { BudgetRatioSummary, RatioBreakdownPart } from "../models/BudgetRatio";
import { type SavingsBuckets, TYPICAL_UNPLANNED_WINDOW_MONTHS } from "../models/Forecast";

// The 20 of 50/30/20; the standard when no rule names a Savings bucket.
export const DEFAULT_SAVINGS_SHARE = 20;

/** Ratio computed from actuals for an explicit month list (first run: the months in the file). */
export interface MonthsRatio {
  months: string[];
  monthlyIncome: number;
  /** Monthly average of outflows no bucket claims yet; excludes them from the percentages. */
  uncategorizedAmount: number;
  /** Monthly average actually spent: every bucket, less the income left over that Savings counts. */
  spent: number;
  buckets: Array<{
    name: string;
    /** Monthly average of the actual amount in this bucket. */
    amount: number;
    /** Share of the period's actual outflow, sums to 100 across buckets. */
    percentage: number;
    targetPercentage: number;
    colorCode?: string;
  }>;
}

// How much of a bucket's actual amount comes from categories whose bucket is assumed (#758).
export interface AssumedBucketAmount {
  bucket: string;
  amount: number;
}

// One month's 50/30/20 on actuals and on the plan, plus what is left per spending bucket.
export interface MonthMix {
  month: string;
  actual: BudgetRatioSummary | null;
  /** Actual outflow sitting in a bucket fi-fore guessed; the ratio above still counts it (#758). */
  assumed: AssumedBucketAmount[];
  plan: BudgetRatioSummary | null;
  /** Current month only: the same projection Days shows. */
  forecast?: ProjectedMonthEndMix | null;
  room: RoomToSpend[];
  roomFromPlan: boolean;
  ruleActive: boolean;
  /** Irregular plan items that make up a large share of their bucket (#1015). */
  planDrivers?: BucketedItem[];
}

export interface MixOptions {
  breakdowns?: boolean;
  // Bucket key whose breakdown carries each category's trend and recurring part (#1815).
  drillIn?: string;
}

type DrillIn = (summary: BudgetRatioSummary, pendingRecurring?: Map<string, number>) => Promise<BudgetRatioSummary>;

/** The ratio as it will read at month end: actuals so far plus the plan still to come. */
export interface ProjectedMonthEndMix {
  summary: BudgetRatioSummary;
  /** Plan spending still to come, for "includes $X of plan still to come". */
  pendingSpend: number;
  /** Typical spending in categories with no plan, still to come (#2664). */
  typicalSpend: number;
}

/** The Year page's Mix lens: the months' ratios summed, not averaged. */
export interface YearMix {
  year: number;
  /** Each month's plan ratio, as the year total is built from them. */
  planMonths?: Array<{ month: string; summary: BudgetRatioSummary }>;
  actual: BudgetRatioSummary | null;
  assumed: AssumedBucketAmount[];
  plan: BudgetRatioSummary | null;
  room: RoomToSpend[];
  roomFromPlan: boolean;
  ruleActive: boolean;
}

export type MixPhase = "past" | "current" | "future";

export interface TrendBreakdownMonth {
  month: string;
  actual: MonthlyRuleBreakdown | null;
  plan: MonthlyRuleBreakdown;
}

export interface TrendBreakdowns {
  lines: BucketLine[];
  months: TrendBreakdownMonth[];
}

export type MonthlyBucketSpendRow = BucketSpendRow & { month: string };

export interface RoomToSpend {
  name: string;
  colorCode?: string;
  target: number;
  spent: number;
  left: number;
  /** Savings is a target to reach, not a budget to spend down. */
  isSavings: boolean;
}

export class BudgetRuleService {
  private readonly budgetRuleRepository: BudgetRuleRepository;
  private readonly categoryService: CategoryService;
  private readonly householdClock: Pick<HouseholdClockService, "today">;

  constructor(repository: BudgetRuleRepository, categoryService: CategoryService, householdClock: Pick<HouseholdClockService, "today">) {
    this.budgetRuleRepository = repository;
    this.categoryService = categoryService;
    this.householdClock = householdClock;
  }

  // ===== Configuration =====

  async getActiveBudgetRule(): Promise<BudgetRuleWithCategories | null> {
    return this.budgetRuleRepository.getActiveBudgetRule();
  }

  /** The active rule's buckets in order, for a row's bucket picker (#2046). */
  async getBucketOptions(): Promise<BucketOption[]> {
    const rule = await this.getActiveBudgetRule();
    return (rule?.categories ?? []).map((bucket) => ({ id: bucket.id, name: bucket.name }));
  }

  /** A row's bucket picker: the buckets, the one chosen, the default it names, and the category a change can map (#2424). */
  async bucketPickerContext(
    t: { category: string; rule_category_override_id?: number | null; account_default_rule_category_id?: number | null },
  ): Promise<BucketPickerContext> {
    const [buckets, byCategory] = await Promise.all([this.getBucketOptions(), this.budgetRuleRepository.getBucketsByCategoryName()]);
    const nameOf = (id: number | null | undefined) => buckets.find((b) => b.id === id)?.name;
    const fromCategory = byCategory.get(t.category);
    const mappable = fromCategory !== undefined && !fromCategory.isIncome && !isUncategorized(t.category);
    const categoryBucketName = nameOf(fromCategory?.ruleCategoryId);
    const categoryBucket = categoryBucketName
      ? { id: fromCategory?.ruleCategoryId as number, name: categoryBucketName, assumed: fromCategory?.assumed === true }
      : null;
    const accountBucket = nameOf(t.account_default_rule_category_id);
    const current = t.rule_category_override_id ?? (mappable ? categoryBucket?.id : undefined);
    return {
      current: current == null ? "" : String(current),
      buckets,
      defaultBucket: accountBucket ?? categoryBucket?.name,
      scope: mappable ? { category: t.category, categoryBucket } : undefined,
      accountBucket,
    };
  }

  /** Each category's bucket name by id, as its rows' chips read it: own or inherited mapping, else none (#2424). */
  async bucketNamesByCategoryId(): Promise<Record<number, string | null>> {
    const [buckets, byCategory] = await Promise.all([this.bucketsById(), this.budgetRuleRepository.getBucketsByCategoryName()]);
    return Object.fromEntries(
      [...byCategory.values()].map((c) => [c.categoryId, c.ruleCategoryId == null ? null : (buckets.get(c.ruleCategoryId)?.name ?? null)]),
    );
  }

  /** Every charge of the category takes this bucket, the user's choice; this charge drops its override to follow (#2424). */
  async setCategoryBucketFromCharge(transactionId: number, ruleCategoryId: number): Promise<CategoryBucketChange> {
    const charge = await this.budgetRuleRepository.getChargeBucketFields(transactionId);
    if (!charge) throw new NotFoundError("Transaction", transactionId);
    const context = await this.bucketPickerContext(charge);
    if (!context.scope) throw new ValidationError("This charge has no category to give a bucket");
    const bucket = context.buckets.find((b) => b.id === ruleCategoryId);
    if (!bucket) throw new ValidationError("That bucket isn't in the active budget rule");
    const categoryId = await this.budgetRuleRepository.getCategoryIdByName(charge.category);
    if (categoryId === null) throw new ValidationError("This charge has no category to give a bucket");

    const undo: CategoryBucketWrite = {
      categoryId,
      mapping: await this.budgetRuleRepository.getOwnCategoryBucket(categoryId),
      transactionId,
      overrideId: charge.rule_category_override_id,
    };
    await this.budgetRuleRepository.writeCategoryBucket({
      categoryId,
      mapping: { ruleCategoryId, assumed: false },
      transactionId,
      overrideId: null,
    });
    const charges = await this.budgetRuleRepository.countChargesTakingCategoryBucket(charge.category);
    return { category: charge.category, bucket: bucket.name, charges, undo };
  }

  /** Puts back what setCategoryBucketFromCharge replaced: the category's mapping and the charge's override. */
  async undoCategoryBucketChange(undo: CategoryBucketWrite): Promise<void> {
    const charge = await this.budgetRuleRepository.getChargeBucketFields(undo.transactionId);
    if (!charge) throw new NotFoundError("Transaction", undo.transactionId);
    if ((await this.budgetRuleRepository.getCategoryIdByName(charge.category)) !== undo.categoryId) {
      throw new ValidationError("That undo is for another category");
    }
    await this.budgetRuleRepository.writeCategoryBucket(undo);
  }

  /** The active rule's buckets by id, with the stored color a custom bucket draws in. */
  private async bucketsById(): Promise<Map<number, { name: string; color?: string }>> {
    const rule = await this.getActiveBudgetRule();
    return new Map((rule?.categories ?? []).map((bucket) => [bucket.id, { name: bucket.name, color: bucket.color_code }]));
  }

  /** Names each row's bucket in place: its override, else its account's default, else its category's (#2046). */
  async labelBuckets<T extends BucketLabelFields>(rows: T[]): Promise<T[]> {
    if (rows.length === 0) return rows;
    const [buckets, byCategory] = await Promise.all([this.bucketsById(), this.budgetRuleRepository.getBucketsByCategoryName()]);
    for (const row of rows) {
      const fromCategory = byCategory.get(row.category);
      const [source, id] = bucketSourceOf(row, fromCategory);
      const bucket = id == null ? undefined : buckets.get(id);
      row.effective_rule_category_id = bucket ? (id as number) : undefined;
      row.effective_rule_category_name = bucket?.name;
      row.effective_rule_category_color = bucket?.color;
      row.effective_rule_category_source = bucket ? source : undefined;
      row.effective_rule_category_assumed = bucket !== undefined && source === "category" && fromCategory?.assumed === true;
    }
    return rows;
  }

  /** Names each plan item's bucket in place from its category's mapping, the one bank rows start from (#2353). */
  async labelPlanBuckets<T extends PlanBucketFields>(rows: T[]): Promise<T[]> {
    if (rows.length === 0) return rows;
    const [buckets, byCategory] = await Promise.all([this.bucketsById(), this.budgetRuleRepository.getBucketsByCategoryName()]);
    for (const row of rows) {
      const id = byCategory.get(row.category)?.ruleCategoryId;
      const bucket = id == null ? undefined : buckets.get(id);
      row.effective_rule_category_name = bucket?.name;
      row.effective_rule_category_color = bucket?.color;
    }
    return rows;
  }

  /** The active rule's Savings share, the standard Years out compares against (#1816). */
  async getSavingsTarget(): Promise<number> {
    const rule = await this.getActiveBudgetRule();
    const savings = rule?.categories.find((category) => bucketKey(category.name) === "savings");
    return savings?.percentage ?? DEFAULT_SAVINGS_SHARE;
  }

  /** A category mapped to the active rule's Savings bucket, for prefilling a Savings plan item (#1142). */
  async getSavingsCategoryName(): Promise<string | null> {
    return [...(await this.getSavingsBuckets()).savings].sort()[0] ?? null;
  }

  /** Every category the active rule's Savings bucket holds, the Mix's own mapping (#1822), and the income categories (#1835). */
  async getSavingsBuckets(): Promise<SavingsBuckets> {
    const [rule, buckets] = await Promise.all([
      this.getActiveBudgetRule(),
      this.budgetRuleRepository.getBucketsByCategoryName(),
    ]);
    const savingsId = rule?.categories.find((category) => bucketKey(category.name) === "savings")?.id;
    const names = (keep: (bucket: CategoryBucket) => boolean) =>
      new Set([...buckets].filter(([, bucket]) => keep(bucket)).map(([name]) => name));
    return {
      savings: names((bucket) => savingsId !== undefined && bucket.ruleCategoryId === savingsId && !bucket.isIncome),
      income: names((bucket) => bucket.isIncome),
    };
  }

  async getAllBudgetRules(): Promise<BudgetRuleWithCategories[]> {
    return this.budgetRuleRepository.getAllBudgetRules();
  }

  async createBudgetRule(
    name: string,
    description: string,
    categories: Array<{
      name: string;
      percentage: number;
      displayOrder?: number;
      colorCode?: string;
    }>
  ): Promise<number> {
    // Validate percentages sum to 100
    if (!this.validateRulePercentages(categories.map((c) => c.percentage))) {
      throw new Error("Rule category percentages must sum to 100");
    }
    const badColor = categories.find((c) => c.colorCode && !isHexColor(c.colorCode));
    if (badColor) {
      throw new ValidationError(`Bucket color for ${badColor.name} must be a hex color like #28a745`);
    }

    // Create the budget rule
    const ruleId = await this.budgetRuleRepository.createBudgetRule(
      name,
      description
    );

    // Create rule categories
    for (let i = 0; i < categories.length; i++) {
      const cat = categories[i];
      await this.budgetRuleRepository.createRuleCategory(
        ruleId,
        cat.name,
        cat.percentage,
        cat.displayOrder ?? i,
        cat.colorCode
      );
    }

    return ruleId;
  }

  async updateBudgetRule(
    id: number,
    name: string,
    description: string
  ): Promise<void> {
    return this.budgetRuleRepository.updateBudgetRule(id, name, description);
  }

  async setActiveBudgetRule(id: number): Promise<void> {
    // Validate that the rule exists and has categories
    const rule = await this.budgetRuleRepository.getBudgetRuleById(id);
    if (!rule) {
      throw new Error(`Budget rule with id ${id} not found`);
    }

    if (rule.categories.length === 0) {
      throw new Error("Cannot activate a budget rule with no categories");
    }

    // Validate percentages sum to 100
    const percentages = rule.categories.map((c) => c.percentage);
    if (!this.validateRulePercentages(percentages)) {
      throw new Error(
        "Cannot activate a budget rule with invalid percentages (must sum to 100)"
      );
    }

    return this.budgetRuleRepository.setActiveBudgetRule(id);
  }

  async deleteBudgetRule(id: number): Promise<void> {
    // Ensure we're not deleting the active rule
    const activeRule = await this.getActiveBudgetRule();
    if (activeRule?.id === id) {
      throw new Error("Cannot delete the active budget rule");
    }

    return this.budgetRuleRepository.deleteBudgetRule(id);
  }

  validateRulePercentages(percentages: number[]): boolean {
    // Rounding each share first makes 33.33 + 33.33 + 33.34 sum to exactly 100.
    const sum = percentages.reduce((acc, p) => acc + round(p, 2), 0);
    return round(sum, 2) === 100;
  }

  /** Create the default 50/30/20 budget rule */
  async createDefault503020Rule(): Promise<number> {
    const ruleId = await this.createBudgetRule(
      "50/30/20 Rule",
      "Classic budget rule: 50% Needs, 30% Wants, 20% Savings",
      [
        { name: "Needs", percentage: 50, displayOrder: 0, colorCode: NEEDS_BUCKET_COLOR },
        { name: "Wants", percentage: 30, displayOrder: 1, colorCode: WANTS_BUCKET_COLOR },
        { name: SAVINGS_BUCKET, percentage: DEFAULT_SAVINGS_SHARE, displayOrder: 2, colorCode: SAVINGS_BUCKET_COLOR },
      ]
    );

    // Automatically activate it
    await this.setActiveBudgetRule(ruleId);

    return ruleId;
  }

  /** Ensure a default budget rule exists, creating one if necessary */
  async ensureDefaultRuleExists(): Promise<BudgetRuleWithCategories> {
    let activeRule = await this.getActiveBudgetRule();

    if (!activeRule) {
      // No active rule exists, create the default 50/30/20 rule
      await this.createDefault503020Rule();
      activeRule = await this.getActiveBudgetRule();

      if (!activeRule) {
        throw new Error("Failed to create default budget rule");
      }
    }

    return activeRule;
  }

  // ===== Category Mappings =====

  async getCategoryRuleMappings(): Promise<CategoryRuleMappingWithDetails[]> {
    const activeRule = await this.getActiveBudgetRule();
    if (!activeRule) {
      return [];
    }

    return this.budgetRuleRepository.getCategoryRuleMappings(activeRule.id);
  }

  async setCategoryRuleMapping(
    categoryId: number,
    ruleCategoryId: number | null
  ): Promise<void> {
    if (ruleCategoryId === null) {
      // Remove mapping
      return this.budgetRuleRepository.deleteCategoryRuleMapping(categoryId);
    }

    return this.budgetRuleRepository.setCategoryRuleMapping(
      categoryId,
      ruleCategoryId
    );
  }

  /** Categories sets a category's own bucket here and nowhere else (#340); `previous` is what its Undo writes back. */
  async setCategoryBucket(categoryId: number, ruleCategoryId: number | null, assumed = false): Promise<CategoryBucketSet> {
    const category = await this.categoryNamed(categoryId);
    const bucket = ruleCategoryId === null ? null : await this.activeBucketName(ruleCategoryId);
    const previous = await this.budgetRuleRepository.getOwnCategoryBucket(categoryId);
    await this.budgetRuleRepository.bulkSetCategoryRuleMappings([{ categoryId, ruleCategoryId, assumed }]);
    const charges = await this.budgetRuleRepository.countChargesTakingCategoryBucket(category);
    return { category, bucket, charges, previous };
  }

  private async categoryNamed(categoryId: number): Promise<string> {
    const byName = await this.budgetRuleRepository.getBucketsByCategoryName();
    const entry = [...byName.entries()].find(([, c]) => c.categoryId === categoryId);
    if (!entry) throw new NotFoundError("Category", categoryId);
    if (entry[1].isIncome) throw new ValidationError("Income isn't counted in the ratio, so it takes no bucket");
    return entry[0];
  }

  private async activeBucketName(ruleCategoryId: number): Promise<string> {
    const bucket = (await this.getBucketOptions()).find((b) => b.id === ruleCategoryId);
    if (!bucket) throw new ValidationError("That bucket isn't in the active budget rule");
    return bucket.name;
  }

  async bulkSetCategoryRuleMappings(
    mappings: Array<{ categoryId: number; ruleCategoryId: number | null; assumed?: boolean }>
  ): Promise<void> {
    // Use the repository's optimized bulk method instead of looping
    return this.budgetRuleRepository.bulkSetCategoryRuleMappings(mappings);
  }

  // ===== Account Defaults =====

  async setAccountDefaultRuleCategory(
    accountId: number,
    ruleCategoryId: number | null
  ): Promise<void> {
    return this.budgetRuleRepository.setAccountDefaultRuleCategory(
      accountId,
      ruleCategoryId
    );
  }

  // ===== Assumed buckets (#758) =====

  /** Outflow per bucket in one month from categories whose bucket is assumed. */
  async getAssumedBucketSpend(month: string): Promise<AssumedBucketAmount[]> {
    const assumedCategories = (
      await this.categoryService.getAllCategoriesWithBuckets()
    ).filter((category) => category.assumed && category.bucket && category.ruleCategoryId);
    if (assumedCategories.length === 0) return [];

    const amounts = await this.budgetRuleRepository.sumOutflowByCategory(
      month,
      assumedCategories.map((category) => category.name),
    );

    const byBucket = new Map<string, number>();
    for (const category of assumedCategories) {
      const amount = amounts.get(category.name.toLowerCase()) ?? 0;
      if (amount === 0) continue;
      byBucket.set(category.bucket!, (byBucket.get(category.bucket!) ?? 0) + amount);
    }
    return Array.from(byBucket, ([bucket, amount]) => ({
      bucket,
      amount: roundMoney(amount),
    }));
  }

  // ===== Breakdown & Analysis =====

  async getMonthlyRuleBreakdown(
    month: string,
    accountTypes?: string[]
  ): Promise<MonthlyRuleBreakdown> {
    return this.budgetRuleRepository.getMonthlyRuleBreakdown(
      month,
      accountTypes
    );
  }

  async getRuleBreakdownHistory(
    startMonth: string,
    endMonth: string,
    accountTypes?: string[]
  ): Promise<MonthlyRuleBreakdown[]> {
    const breakdowns: MonthlyRuleBreakdown[] = [];

    // Generate list of months between start and end
    const months = this.generateMonthRange(startMonth, endMonth);

    for (const month of months) {
      breakdowns.push(await this.getMonthlyRuleBreakdown(month, accountTypes));
    }

    return breakdowns;
  }

  async getCurrentMonthRuleBreakdown(
    accountTypes?: string[]
  ): Promise<MonthlyRuleBreakdown> {
    return this.getMonthlyRuleBreakdown(getCurrentMonth(), accountTypes);
  }

  async getHistoricalRuleBreakdown(
    startMonth: string,
    endMonth: string,
    accountTypes?: string[]
  ): Promise<{
    months: string[];
    breakdowns: (MonthlyRuleBreakdown | null)[];
  }> {
    return this.budgetRuleRepository.getHistoricalRuleBreakdown(
      startMonth,
      endMonth,
      accountTypes
    );
  }

  async getAvailableMonths(): Promise<string[]> {
    // Query for distinct months from transactions
    const db = this.budgetRuleRepository["db"];
    const result = await db.allAsync<{ month: string }>(
      `SELECT DISTINCT substr(date, 1, 7) as month
       FROM transactions
       ORDER BY month ASC`
    );
    return result.map((r) => r.month);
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
      months.push(`${currentYear}-${String(currentMonth).padStart(2, "0")}`);

      currentMonth++;
      if (currentMonth > 12) {
        currentMonth = 1;
        currentYear++;
      }
    }

    return months;
  }

  // ===== Transaction Overrides =====

  async setTransactionRuleCategoryOverride(
    transactionId: number,
    ruleCategoryId: number | null
  ): Promise<void> {
    return this.budgetRuleRepository.setTransactionRuleCategoryOverride(
      transactionId,
      ruleCategoryId
    );
  }

  /** Calculate budget ratio summaries for multiple time periods */
  async getBudgetRatioSummaries(accountTypes?: string[]): Promise<{
    historical: BudgetRatioSummary | null;
    current: BudgetRatioSummary | null;
    future: BudgetRatioSummary | null;
  }> {
    const currentMonth = getCurrentMonth();

    // Calculate last 12 months (excluding current)
    const startMonth12 = addMonths(currentMonth, -12);
    const endMonth12 = addMonths(currentMonth, -1);
    const historical = await this.calculatePeriodSummary(
      startMonth12,
      endMonth12,
      "Last 12 Months",
      accountTypes
    );

    // Calculate current month
    const current = await this.calculatePeriodSummary(
      currentMonth,
      currentMonth,
      "Current Month",
      accountTypes
    );

    // Calculate next 12 months
    const startMonthFuture = addMonths(currentMonth, 1);
    const endMonthFuture = addMonths(currentMonth, 12);
    const future = await this.calculatePeriodSummary(
      startMonthFuture,
      endMonthFuture,
      "Next 12 Months",
      accountTypes
    );

    return { historical, current, future };
  }

  /** Calculate budget ratio summary for a specific period */
  private async calculatePeriodSummary(
    startMonth: string,
    endMonth: string,
    label: string,
    accountTypes?: string[]
  ): Promise<BudgetRatioSummary | null> {
    if (!(await this.getActiveBudgetRule())) {
      return null;
    }

    const months = this.generateMonthRange(startMonth, endMonth);
    const breakdowns: MonthlyRuleBreakdown[] = [];
    for (const month of months) {
      breakdowns.push(await this.getMonthlyRuleBreakdown(month, accountTypes));
    }

    if (breakdowns.length === 0) {
      return null;
    }

    // Get unique category names from the first breakdown
    const firstBreakdown = breakdowns[0];
    const categoryNames = firstBreakdown.rule_categories.map(
      (cat) => cat.rule_category_name
    );

    // Calculate averages for each category
    const ratios = categoryNames.map((categoryName) => {
      let totalActualPercentage = 0;
      let totalTargetPercentage = 0;
      let count = 0;
      let colorCode: string | undefined;

      for (const breakdown of breakdowns) {
        const category = breakdown.rule_categories.find(
          (cat) => cat.rule_category_name === categoryName
        );

        if (category) {
          totalActualPercentage += category.percentage_actual;
          totalTargetPercentage += category.target_percentage;
          colorCode = category.color_code;
          count++;
        }
      }

      const avgActual = count > 0 ? totalActualPercentage / count : 0;
      const avgTarget = count > 0 ? totalTargetPercentage / count : 0;

      return {
        categoryName,
        targetPercentage: avgTarget,
        actualPercentage: avgActual,
        variance: avgActual - avgTarget,
        colorCode,
      };
    });

    // Calculate average income
    const totalIncome = breakdowns.reduce((sum, b) => sum + b.income, 0);
    const averageIncome =
      breakdowns.length > 0 ? totalIncome / breakdowns.length : 0;

    return {
      period: `${startMonth}_${endMonth}`,
      periodLabel: label,
      ratios,
      averageIncome,
      monthsIncluded: breakdowns.length,
    };
  }

  async getMonthMix(
    month: string,
    reconciliation?: MonthlyReconciliation,
    irregularItems: ComingUpItem[] = [],
    options: MixOptions = {},
  ): Promise<MonthMix> {
    const activeRule = await this.getActiveBudgetRule();
    if (!activeRule) {
      return {
        month,
        actual: null,
        assumed: [],
        plan: null,
        room: [],
        roomFromPlan: false,
        ruleActive: false,
      };
    }
    const [actualBreakdown, planBreakdown] = await this.loadActualAndPlan(month, activeRule);
    const assumed = actualBreakdown ? await this.getAssumedBucketSpend(month) : [];
    // Actual and Current both read the month's actual spend; one query serves both.
    let actualSpend: Promise<CategorySpend[]> | undefined;
    const loadActualSpend = () => (actualSpend ??= this.budgetRuleRepository.getActualCategorySpend(month));
    const [summarized, plan] = await this.summariesWithContributors(month, activeRule, actualBreakdown, planBreakdown, assumed, options, loadActualSpend);
    const drill = options.drillIn ? this.drillInFor(month, activeRule, options.drillIn) : undefined;
    const drilled = summarized && drill ? await drill(summarized) : summarized;
    const [actual, grouped] = await Promise.all([this.withGroups(drilled), this.withGroups(plan)]);
    // A plan with no income has no targets to spend against.
    const roomFromPlan = planBreakdown !== null && planBreakdown.income > 0;

    return {
      month,
      actual,
      assumed,
      plan: grouped,
      forecast: reconciliation && monthPhase(month) === "current"
        ? await this.projectMonthEnd(month, activeRule, reconciliation, options, loadActualSpend, drill)
        : null,
      room: roomToSpend(actualBreakdown, roomFromPlan ? planBreakdown : actualBreakdown),
      roomFromPlan,
      ruleActive: true,
      planDrivers: plan ? await this.planDrivers(irregularItems, activeRule, plan) : [],
    };
  }

  private async planDrivers(
    items: ComingUpItem[],
    rule: BudgetRuleWithCategories,
    plan: BudgetRatioSummary,
  ): Promise<BucketedItem[]> {
    if (items.length === 0) return [];
    const buckets = await this.budgetRuleRepository.getBucketsByCategoryName();
    const bucketed = items.flatMap((item) => {
      const bucket = bucketNameFor(buckets.get(item.category)?.ruleCategoryId ?? null, rule);
      return bucket ? [{ ...item, bucket }] : [];
    });
    return bucketDrivers(bucketed, plan.actualAmounts ?? {});
  }

  /** The plan's spending for one month by category and bucket, from the rows the plan ratio reads. */
  async getPlanBucketSpend(month: string): Promise<BucketSpendRow[]> {
    const rule = await this.getActiveBudgetRule();
    return rule ? toBucketSpendRows(await this.budgetRuleRepository.getPlanCategorySpend(month, true), rule) : [];
  }

  /** Month trends' inputs: the rule's lines, each month's actual (null when it has none) and plan breakdown (#2430) */
  async getTrendBreakdowns(months: string[], lastActual: string, accountTypes?: string[]): Promise<TrendBreakdowns | null> {
    const rule = await this.getActiveBudgetRule();
    if (!rule) return null;
    const behind = months.filter((month) => month <= lastActual);
    const narrow = accountTypes !== undefined && !coversEveryAccountType(accountTypes);
    const [actual, plan, withMoney] = await Promise.all([
      this.budgetRuleRepository.getBreakdownsFrom("actual", behind, rule, accountTypes),
      this.budgetRuleRepository.getBreakdownsFrom("forecast", months, rule),
      // Under a narrow pick a month has data when any account has money, so it reads as zero, not as no data (#2698).
      narrow ? this.getMonthsWithActuals(behind) : null,
    ]);
    const actualOf = new Map(actual.map((breakdown) => [breakdown.month, breakdown]));
    const hasData = (breakdown: MonthlyRuleBreakdown): boolean => (withMoney ? withMoney.includes(breakdown.month) : hasAnyMoney(breakdown));
    return {
      lines: ruleLines(rule),
      months: plan.map((planned) => {
        const breakdown = actualOf.get(planned.month);
        return { month: planned.month, actual: breakdown && hasData(breakdown) ? breakdown : null, plan: planned };
      }),
    };
  }

  /** The months with any actual money on any account, the months Trends' drift reads (#2698) */
  async getMonthsWithActuals(months: string[]): Promise<string[]> {
    const rule = await this.getActiveBudgetRule();
    if (!rule) return [];
    const actual = await this.budgetRuleRepository.getBreakdownsFrom("actual", months, rule);
    return actual.filter(hasAnyMoney).map((breakdown) => breakdown.month);
  }

  /** Every category's bucket and the rule's lines, so What-if splits its lines as the plan ratio does (#2465) */
  async getPlanBucketing(): Promise<PlanBucketing | null> {
    const rule = await this.getActiveBudgetRule();
    if (!rule) return null;
    const buckets = await this.budgetRuleRepository.getBucketsByCategoryName();
    const categories = new Map(
      [...buckets].map(([name, bucket]) => [name, { isIncome: bucket.isIncome, bucket: bucketNameFor(bucket.ruleCategoryId, rule) ?? null }]),
    );
    return { lines: ruleLines(rule), categories, fallback: bucketNameFor(null, rule) ?? null };
  }

  /** One month's actual charges in one bucket, each with its description, as the Mix places them (#2581) */
  async getActualBucketCharges(month: string, bucket: string, accountTypes?: string[]): Promise<Array<CategoryCharge & { bucket: string }>> {
    const rule = await this.getActiveBudgetRule();
    if (!rule) return [];
    const charges = await this.budgetRuleRepository.getActualCategoryCharges(month, accountTypes);
    return charges.flatMap((charge) => {
      const placed = bucketNameFor(charge.ruleCategoryId, rule);
      return placed && bucketKey(placed) === bucketKey(bucket) ? [{ ...charge, bucket: placed }] : [];
    });
  }

  /** Each month's actual spending by category and bucket, as the Mix places it (#2430) */
  async getActualBucketSpendByMonth(firstMonth: string, lastMonth: string, accountTypes?: string[]): Promise<MonthlyBucketSpendRow[]> {
    const rule = await this.getActiveBudgetRule();
    if (!rule) return [];
    const rows = await this.budgetRuleRepository.getActualCategorySpendByMonth(firstMonth, lastMonth, accountTypes);
    return rows.flatMap((row) => toBucketSpendRows([row], rule).map((bucketed) => ({ ...bucketed, month: row.month })));
  }

  async getYearMix(year: number): Promise<YearMix> {
    const activeRule = await this.getActiveBudgetRule();
    if (!activeRule) {
      return { year, actual: null, assumed: [], plan: null, room: [], roomFromPlan: false, ruleActive: false };
    }
    const actualMonths: MonthlyRuleBreakdown[] = [];
    const planMonths: MonthlyRuleBreakdown[] = [];
    const planByMonth: NonNullable<YearMix["planMonths"]> = [];
    const assumedByBucket = new Map<string, number>();
    for (let n = 1; n <= 12; n++) {
      const month = `${year}-${String(n).padStart(2, "0")}`;
      const [actual, plan] = await this.loadActualAndPlan(month, activeRule);
      if (plan) {
        planMonths.push(plan);
        planByMonth.push({ month, summary: toMonthRatioSummary(plan, "Plan") });
      }
      if (!actual) continue;
      actualMonths.push(actual);
      for (const { bucket, amount } of await this.getAssumedBucketSpend(month)) {
        assumedByBucket.set(bucket, (assumedByBucket.get(bucket) ?? 0) + amount);
      }
    }
    const assumed = Array.from(assumedByBucket, ([bucket, amount]) => ({ bucket, amount: roundMoney(amount) }));
    const actualBreakdown = sumBreakdowns(String(year), actualMonths);
    const planBreakdown = sumBreakdowns(String(year), planMonths);
    const roomFromPlan = planBreakdown !== null && planBreakdown.income > 0;

    return {
      year,
      planMonths: planByMonth,
      actual: actualBreakdown && {
        ...toMonthRatioSummary(actualBreakdown, "Actual", assumed),
        monthsIncluded: actualMonths.length,
      },
      assumed,
      plan: planBreakdown && { ...toMonthRatioSummary(planBreakdown, "Plan"), monthsIncluded: planMonths.length },
      room: roomToSpend(actualBreakdown, roomFromPlan ? planBreakdown : actualBreakdown),
      roomFromPlan,
      ruleActive: true,
    };
  }

  // The same actual breakdown and category spend the Mix reads, over the streak window ending at the anchor.
  async getNeedsFirstReading(anchor: string, benchmark: number): Promise<NeedsFirstReading | null> {
    const rule = await this.getActiveBudgetRule();
    const needsBucket = rule?.categories.find((category) => bucketKey(category.name) === "needs");
    if (!rule || !needsBucket) return null;
    const window = needsFirstWindow(anchor);
    const months: NeedsMonth[] = await Promise.all(
      window.map(async (month) => {
        const breakdown = await this.budgetRuleRepository.getMonthlyRuleBreakdown(month, undefined, "actual", rule);
        const needs = breakdown.rule_categories.find((category) => category.rule_category_id === needsBucket.id);
        return { month, income: breakdown.income, needs: needs?.actual_amount ?? 0 };
      }),
    );
    if (!needsAboveBandEveryMonth(months, benchmark)) return null;
    const spend = (await Promise.all(window.map((month) => this.budgetRuleRepository.getActualCategorySpend(month)))).flat();
    const needsRows = toBucketSpendRows(spend, rule).filter((row) => row.bucket === needsBucket.name);
    return needsFirstReading(months, benchmark, needsRows);
  }

  private async loadActualAndPlan(
    month: string,
    rule: BudgetRuleWithCategories
  ): Promise<[MonthlyRuleBreakdown | null, MonthlyRuleBreakdown | null]> {
    const [actual, plan] = await Promise.all([
      this.budgetRuleRepository.getMonthlyRuleBreakdown(month, undefined, "actual", rule),
      this.budgetRuleRepository.getMonthlyRuleBreakdown(month, undefined, "forecast", rule),
    ]);
    return [hasAnyMoney(actual) ? actual : null, hasAnyMoney(plan) ? plan : null];
  }

  /** Null when no rule is active or nothing is left to come: actuals already are the month-end ratio. */
  async getProjectedMonthEndMix(
    month: string,
    reconciliation: MonthlyReconciliation,
    options: MixOptions = {},
  ): Promise<ProjectedMonthEndMix | null> {
    const rule = await this.getActiveBudgetRule();
    return rule ? this.projectMonthEnd(month, rule, reconciliation, options) : null;
  }

  private async projectMonthEnd(
    month: string,
    rule: BudgetRuleWithCategories,
    reconciliation: MonthlyReconciliation,
    options: MixOptions = {},
    loadActualSpend = () => this.budgetRuleRepository.getActualCategorySpend(month),
    drill?: DrillIn,
  ): Promise<ProjectedMonthEndMix | null> {
    const buckets = await this.budgetRuleRepository.getBucketsByCategoryName();
    const pending = addTypicalUnplanned(
      pendingPlanFromReconciliation(reconciliation, buckets),
      await this.typicalUnplannedLines(month, rule, reconciliation),
    );
    if (pending.spend === 0 && pending.income === 0) return null;
    const breakdown = await this.budgetRuleRepository.getProjectedMonthBreakdown(month, rule, pending);
    const summary = await this.withBreakdown(withPendingShares(toMonthRatioSummary(breakdown, "Current"), pendingShares(breakdown, pending)), rule, async () => [
      ...(await loadActualSpend()),
      ...pendingCategorySpend(pending, buckets),
    ], options);
    const labeled = withTypicalParts(summary, pending.typical, rule);
    return {
      summary: (await this.withGroups(drill ? await drill(labeled, pending.recurringByCategory) : labeled))!,
      pendingSpend: roundMoney(pending.spend - pending.typicalSpend),
      typicalSpend: roundMoney(pending.typicalSpend),
    };
  }

  // One grouped query over the window, not a reconciliation per month (#1838).
  private async typicalUnplannedLines(
    month: string,
    rule: BudgetRuleWithCategories,
    reconciliation: MonthlyReconciliation,
  ): Promise<TypicalUnplannedLine[]> {
    const descendants = (category: string) => this.categoryService.getAllDescendantCategoryNames(category);
    const [window, planned, spent, today, budgetCovered] = await Promise.all([
      this.budgetRuleRepository.getUnplannedSpendWindow(addMonths(month, -TYPICAL_UNPLANNED_WINDOW_MONTHS), addMonths(month, -1)),
      plannedThisMonth(reconciliation, descendants),
      this.budgetRuleRepository.getUnplannedSpendWindow(month, month),
      this.householdClock.today(),
      this.budgetCoveredWindow(month, descendants),
    ]);
    // Ignore is left out of the ratio, so its typical spending is too.
    const counted = (line: TypicalUnplannedLine) => bucketNameFor(line.ruleCategoryId, rule) !== undefined;
    const typicalWindow = sumOutsideBudgets(window.rows, budgetCovered);
    const spentThisMonth = sumOutsideBudgets(spent.rows, new Set());
    return typicalStillToCome(window.months, typicalWindow, planned, spentThisMonth, monthShareLeft(month, today)).filter(counted);
  }

  // A category budget's coverage lives only in its month's reconciliation, never in reconciliation_matches (#2674).
  private async budgetCoveredWindow(month: string, descendants: (category: string) => Promise<string[]>): Promise<Set<string>> {
    const budgets = await this.budgetRuleRepository.getCategoryBudgetDates();
    const categories = [...new Set(budgets.map((budget) => budget.category))];
    const coveredBy = new Map(await Promise.all(categories.map(async (category) => [category, await descendants(category)] as const)));
    const months = Array.from({ length: TYPICAL_UNPLANNED_WINDOW_MONTHS }, (_, i) => addMonths(month, i - TYPICAL_UNPLANNED_WINDOW_MONTHS));
    return budgetCoveredMonths(budgets, months, coveredBy);
  }

  // The breakdown's categories rolled up under their parents (#2766), after any drill-in has added its per-category detail.
  private async withGroups(summary: BudgetRatioSummary | null): Promise<BudgetRatioSummary | null> {
    if (!summary?.breakdown) return summary;
    const parents = expenseParents(await this.categoryService.getAllCategories());
    return { ...summary, breakdown: groupBreakdown(summary.breakdown, parents) };
  }

  // Actual and Current share one six-month query, read only when a drill-in asks for it.
  private drillInFor(month: string, rule: BudgetRuleWithCategories, focus: string): DrillIn {
    let rows: Promise<MonthlyCategorySpend[]> | undefined;
    const load = () =>
      (rows ??= this.budgetRuleRepository
        .getActualCategorySpendByMonth(drillInMonths(month)[0], month)
        .then((all) => all.filter((row) => bucketKey(bucketNameFor(row.ruleCategoryId, rule) ?? "") === focus)));
    return async (summary, pendingRecurring) =>
      summary.breakdown ? { ...summary, breakdown: drillIn(summary.breakdown, focus, month, await load(), pendingRecurring) } : summary;
  }

  private async summariesWithContributors(
    month: string,
    rule: BudgetRuleWithCategories,
    actualBreakdown: MonthlyRuleBreakdown | null,
    planBreakdown: MonthlyRuleBreakdown | null,
    assumed: AssumedBucketAmount[] = [],
    options: MixOptions = {},
    loadActualSpend = () => this.budgetRuleRepository.getActualCategorySpend(month),
  ): Promise<[BudgetRatioSummary | null, BudgetRatioSummary | null]> {
    return Promise.all([
      actualBreakdown &&
        this.withBreakdown(toMonthRatioSummary(actualBreakdown, "Actual", assumed), rule, loadActualSpend, options),
      planBreakdown &&
        this.withBreakdown(toMonthRatioSummary(planBreakdown, "Plan"), rule, () =>
          this.budgetRuleRepository.getPlanCategorySpend(month),
        options),
    ]);
  }

  // Without a breakdown, spending is only read when the verdict flags a gap, so an on-target month costs no extra query.
  private async withBreakdown(
    summary: BudgetRatioSummary,
    rule: BudgetRuleWithCategories,
    loadSpend: () => Promise<CategorySpend[]>,
    { breakdowns = false }: MixOptions = {},
  ): Promise<BudgetRatioSummary> {
    const verdict = mixVerdict(summary.ratios);
    const judged = { ...summary, verdict };
    const flagged = verdict.level !== "success";
    if (!flagged && !breakdowns) return judged;
    const rows = toBucketSpendRows(await loadSpend(), rule);
    const withParts = breakdowns ? { ...judged, breakdown: ratioBreakdown(summary, rows) } : judged;
    const contributors = flagged ? gapContributors(summary.ratios, rows) : null;
    return contributors ? { ...withParts, contributors } : withParts;
  }

  /** Ratio from actuals for an explicit month list (first run: the months in the file) */
  async getRatioForMonths(months: string[]): Promise<MonthsRatio | null> {
    const breakdowns = (await this.budgetRuleRepository.getRuleBreakdownsForMonths(months)).filter(
      (breakdown): breakdown is MonthlyRuleBreakdown => breakdown !== null,
    );

    if (breakdowns.length === 0) {
      return null;
    }

    const bucketNames = breakdowns[0].rule_categories.map(
      (category) => category.rule_category_name,
    );
    const totals = bucketNames.map((name) =>
      breakdowns.reduce(
        (sum, breakdown) =>
          sum +
          (breakdown.rule_categories.find(
            (category) => category.rule_category_name === name,
          )?.actual_amount ?? 0),
        0,
      ),
    );
    const percentages = calculatePercentages(totals, 2);
    const monthlyIncome =
      breakdowns.reduce((sum, breakdown) => sum + breakdown.income, 0) /
      breakdowns.length;
    const uncategorizedAmount =
      breakdowns.reduce(
        (sum, breakdown) => sum + (breakdown.uncategorized_amount ?? 0),
        0,
      ) / breakdowns.length;
    const spent =
      breakdowns.reduce((sum, breakdown) => sum + spentIn(breakdown), 0) /
      breakdowns.length;

    return {
      months: breakdowns.map((breakdown) => breakdown.month),
      monthlyIncome: roundMoney(monthlyIncome),
      uncategorizedAmount: roundMoney(uncategorizedAmount),
      spent: roundMoney(spent),
      buckets: bucketNames.map((name, index) => {
        const first = breakdowns[0].rule_categories.find(
          (category) => category.rule_category_name === name,
        );
        return {
          name,
          amount: roundMoney(totals[index] / breakdowns.length),
          percentage: percentages[index],
          targetPercentage: first?.target_percentage ?? 0,
          colorCode: first?.color_code,
        };
      }),
    };
  }

}

// Unmapped spending counts as Wants in the ratio, so it is a Wants contributor too; Ignore is left out.
function ruleLines(rule: BudgetRuleWithCategories): BucketLine[] {
  return rule.categories
    .filter((category) => bucketKey(category.name) !== "ignore")
    .map((category) => ({ bucket: category.name, line: category.percentage, colorCode: category.color_code }));
}

function bucketNameFor(ruleCategoryId: number | null, rule: BudgetRuleWithCategories): string | undefined {
  const bucket = ruleCategoryId === null
    ? rule.categories.find((category) => bucketKey(category.name) === "wants")?.name
    : rule.categories.find((category) => category.id === ruleCategoryId)?.name;
  return bucket && bucketKey(bucket) !== "ignore" ? bucket : undefined;
}

function toBucketSpendRows(spend: CategorySpend[], rule: BudgetRuleWithCategories): BucketSpendRow[] {
  return spend.flatMap(({ category, ruleCategoryId, amount }) => {
    const bucket = bucketNameFor(ruleCategoryId, rule);
    return bucket ? [{ category, bucket, amount }] : [];
  });
}

function pendingCategorySpend(pending: PendingPlan, buckets: Map<string, CategoryBucket>): CategorySpend[] {
  const planned = [...pending.spendByCategory].map(([category, amount]) => ({
    category,
    ruleCategoryId: buckets.get(category)?.ruleCategoryId ?? null,
    amount,
  }));
  const typical = pending.typical.map(({ category, ruleCategoryId, stillToCome }) => ({ category, ruleCategoryId, amount: stillToCome }));
  return [...planned, ...typical];
}

function monthPhase(month: string): MixPhase {
  const current = getCurrentMonth();
  if (month === current) return "current";
  return month < current ? "past" : "future";
}

function spentIn(breakdown: MonthlyRuleBreakdown): number {
  const bucketed = breakdown.rule_categories.reduce((sum, category) => sum + category.actual_amount, 0);
  return bucketed - breakdown.unassigned_amount + breakdown.no_category_amount;
}

function hasAnyMoney(breakdown: MonthlyRuleBreakdown): boolean {
  return (
    breakdown.income !== 0 ||
    breakdown.uncategorized_amount !== 0 ||
    breakdown.no_category_amount !== 0 ||
    breakdown.rule_categories.some((category) => category.actual_amount !== 0)
  );
}

function sumBreakdowns(label: string, breakdowns: MonthlyRuleBreakdown[]): MonthlyRuleBreakdown | null {
  if (breakdowns.length === 0) return null;
  const categories = breakdowns[0].rule_categories.map((category, i) => {
    const sum = (pick: (c: MonthlyRuleBreakdown["rule_categories"][number]) => number) =>
      roundMoney(breakdowns.reduce((total, b) => total + pick(b.rule_categories[i]), 0));
    const actual = sum((c) => c.actual_amount);
    const target = sum((c) => c.target_amount);
    return { ...category, actual_amount: actual, target_amount: target, difference: roundMoney(actual - target) };
  });
  const percentages = calculatePercentages(categories.map((c) => c.actual_amount), 2);
  return {
    month: label,
    income: roundMoney(breakdowns.reduce((total, b) => total + b.income, 0)),
    rule_categories: categories.map((category, i) => ({ ...category, percentage_actual: percentages[i] })),
    uncategorized_amount: roundMoney(breakdowns.reduce((total, b) => total + b.uncategorized_amount, 0)),
    unassigned_amount: roundMoney(breakdowns.reduce((total, b) => total + b.unassigned_amount, 0)),
    no_category_amount: roundMoney(breakdowns.reduce((total, b) => total + b.no_category_amount, 0)),
  };
}

function toMonthRatioSummary(
  breakdown: MonthlyRuleBreakdown,
  label: string,
  assumed: AssumedBucketAmount[] = [],
): BudgetRatioSummary {
  const assumedByBucket = new Map(assumed.map((entry) => [entry.bucket.toLowerCase(), entry.amount]));
  return {
    period: `${breakdown.month}_${breakdown.month}`,
    periodLabel: label,
    ratios: breakdown.rule_categories.map((category) => ({
      categoryName: category.rule_category_name,
      targetPercentage: category.target_percentage,
      actualPercentage: category.percentage_actual,
      variance: category.percentage_actual - category.target_percentage,
      colorCode: category.color_code,
      assumedAmount: assumedByBucket.get(category.rule_category_name.toLowerCase()) ?? 0,
    })),
    averageIncome: breakdown.income,
    monthsIncluded: 1,
    unassignedAmount: breakdown.unassigned_amount,
    uncategorizedAmount: breakdown.no_category_amount,
    actualAmounts: Object.fromEntries(
      breakdown.rule_categories.map((category) => [
        category.rule_category_name.toLowerCase(),
        category.actual_amount,
      ]),
    ),
  };
}

function withTypicalParts(summary: BudgetRatioSummary, lines: TypicalUnplannedLine[], rule: BudgetRuleWithCategories): BudgetRatioSummary {
  if (!summary.breakdown || lines.length === 0) return summary;
  const key = (bucket: string, category: string) => `${bucketKey(bucket)}|${category}`;
  const typical = new Map<string, number>();
  for (const line of lines) {
    const at = key(bucketNameFor(line.ruleCategoryId, rule) ?? "", line.category);
    typical.set(at, roundMoney((typical.get(at) ?? 0) + line.typical));
  }
  const label = (bucket: string) => (part: RatioBreakdownPart): RatioBreakdownPart => {
    const average = typical.get(key(bucket, part.category));
    return average === undefined ? part : { ...part, typical: average };
  };
  return {
    ...summary,
    breakdown: { ...summary.breakdown, buckets: summary.breakdown.buckets.map((bucket) => ({ ...bucket, parts: bucket.parts.map(label(bucket.bucket)) })) },
  };
}

function withPendingShares(summary: BudgetRatioSummary, pending: Map<string, number>): BudgetRatioSummary {
  return {
    ...summary,
    ratios: summary.ratios.map((ratio) => ({ ...ratio, pendingPercentage: pending.get(ratio.categoryName) ?? 0 })),
  };
}

function roomToSpend(
  actual: MonthlyRuleBreakdown | null,
  targets: MonthlyRuleBreakdown | null,
): RoomToSpend[] {
  if (!targets || targets.income <= 0) return [];
  return targets.rule_categories.map((category) => {
    const spent =
      actual?.rule_categories.find(
        (a) => a.rule_category_id === category.rule_category_id,
      )?.actual_amount ?? 0;
    return {
      name: category.rule_category_name,
      colorCode: category.color_code,
      target: category.target_amount,
      spent,
      left: roundMoney(category.target_amount - spent),
      isSavings: isSavingsBucket(category.rule_category_name),
    };
  });
}
