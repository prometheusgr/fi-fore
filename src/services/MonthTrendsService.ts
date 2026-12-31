import { AccountType } from "../models/Account";
import { bucketKey } from "../models/Bucket";
import { ValidationError } from "../errors/AppError";
import { cardLinkOf } from "../models/Forecast";
import {
  DEFAULT_MONTH_TRENDS_RANGE,
  DEFAULT_TRENDS_ACCOUNT_TYPES,
  MONTH_TRENDS_ACCOUNT_TYPES_KEY,
  MONTH_TRENDS_RANGE_KEY,
  parseMonthTrendsRange,
  type CategoryTrend,
  type MonthTrends,
  type MonthTrendsRange,
  type PlanLineAction,
  type TrendMonth,
  type CategoryDrift,
  type WantsWhereItGoes,
  type YearFigures,
} from "../models/MonthTrends";
import { coversEveryAccountType, isAccountType } from "../models/Account";
import type { YearChargesMonth } from "../models/ProjectionSettings";
import type { AccountService } from "./AccountService";
import type { CategoryService } from "./CategoryService";
import type { BudgetRuleService, TrendBreakdownMonth } from "./BudgetRuleService";
import type { DecadeProjectionService } from "./DecadeProjectionService";
import type { ForecastService } from "./ForecastService";
import type { UserPreferenceService } from "./UserPreferenceService";
import type { MonthlyBucketSpendRow } from "./BudgetRuleService";
import {
  actualFlows,
  categoryDrift,
  categoryTrends,
  groupCategoryTrends,
  monthKind,
  planFlows,
  planOnlyMonth,
  splitOf,
  countedBucketSpend,
  sumBucketSpend,
  trendReadings,
  trendWindow,
  yearFigureMonth,
  yearFiguresOf,
} from "./monthTrends";
import { categoryPlanLine } from "./planItems";
import { yearSplitOf } from "./yearSplit";
import { whereWantsGo } from "./wantsWhereItGoes";
import { expenseParents } from "../utils/categoryParents";
import { balanceAtEndOf } from "../utils/accountBalances";
import { monthsBetween } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";

export type MonthFigures = Pick<MonthTrends, "months" | "lines" | "categories">;

export interface PlanLineChange {
  category: string;
  action: PlanLineAction;
  // The category's new plan a month.
  amount: number;
  // The plan line it touched, and its amount before an update, so Undo can put it back.
  itemId: number;
  previousAmount: number | null;
}

export interface MonthTrendsDependencies {
  budgetRuleService: Pick<BudgetRuleService, "getTrendBreakdowns" | "getActualBucketSpendByMonth" | "getPlanBucketSpend" | "getActualBucketCharges">;
  decadeProjectionService: Pick<DecadeProjectionService, "getPlanMonthFlows">;
  accountService: Pick<AccountService, "getMonthlyBalancesByType">;
  forecastService: Pick<ForecastService, "getExpectedNetWorth" | "getUnlinkedForecasts" | "createForecastItem" | "updateForecastItem" | "getForecastItem" | "deleteForecastItem">;
  userPreferenceService: Pick<UserPreferenceService, "getPreference" | "setPreference">;
  householdClock: { currentMonth(): Promise<string> };
  categoryService: Pick<CategoryService, "getAllCategories">;
}

/** Month's trends over a 6, 12 or 24-month range, on one definition of money in, spent and saved (#2430) */
export class MonthTrendsService {
  constructor(private readonly deps: MonthTrendsDependencies) {}

  async getRange(): Promise<MonthTrendsRange> {
    return parseMonthTrendsRange(await this.deps.userPreferenceService.getPreference(MONTH_TRENDS_RANGE_KEY)) ?? DEFAULT_MONTH_TRENDS_RANGE;
  }

  async setRange(value: unknown): Promise<MonthTrendsRange> {
    const range = parseMonthTrendsRange(value);
    if (range === null) throw new ValidationError("Pick a range of 6, 12 or 24 months.");
    await this.deps.userPreferenceService.setPreference(MONTH_TRENDS_RANGE_KEY, String(range));
    return range;
  }

  async getAccountTypes(): Promise<string[]> {
    const stored = await this.deps.userPreferenceService.getPreference(MONTH_TRENDS_ACCOUNT_TYPES_KEY);
    if (stored === null) return [...DEFAULT_TRENDS_ACCOUNT_TYPES];
    const parsed = stored.split(",").filter(isAccountType);
    return parsed.length > 0 ? parsed : [...DEFAULT_TRENDS_ACCOUNT_TYPES];
  }

  async setAccountTypes(types: string[]): Promise<string[]> {
    const valid = types.filter(isAccountType);
    if (valid.length === 0) throw new ValidationError("Pick at least one account type.");
    await this.deps.userPreferenceService.setPreference(MONTH_TRENDS_ACCOUNT_TYPES_KEY, valid.join(","));
    return valid;
  }

  /** The trends over `range`, or the household's saved range; a `year` shows that calendar year's twelve months instead; `accountTypes` overrides the household's pick */
  async getTrends(range?: MonthTrendsRange, year?: number, accountTypes?: string[]): Promise<MonthTrends> {
    const [saved, thisMonth, counted] = await Promise.all([range ?? this.getRange(), this.deps.householdClock.currentMonth(), accountTypes ?? this.getAccountTypes()]);
    const chosen = year === undefined ? saved : 12;
    const window = year === undefined ? trendWindow(thisMonth, chosen) : trendWindow(`${year}-06`, chosen);
    const [breakdowns, planFlowsByMonth, cash, spend, planItems] = await Promise.all([
      this.deps.budgetRuleService.getTrendBreakdowns(window, thisMonth, counted),
      this.deps.decadeProjectionService.getPlanMonthFlows(window),
      this.cashAtEnd(window, thisMonth),
      this.categorySpend(window, thisMonth, counted),
      this.deps.forecastService.getUnlinkedForecasts(),
    ]);
    const months = window.map((month, i) =>
      this.trendMonth(month, thisMonth, breakdowns?.months[i] ?? null, planFlowsByMonth[i], cash.get(month) ?? null),
    );
    const lines = breakdowns?.lines ?? [];
    const fullMonths = months.filter((row) => row.kind === "past" && row.actual !== null).map((row) => row.month);
    const drift = await this.householdDrift(counted, { fullMonths, thisMonth }, spend);
    const lineIds = new Map<string, number>();
    for (const d of drift) {
      const line = categoryPlanLine(planItems, d.category, thisMonth);
      if (line) lineIds.set(d.category, line.id);
    }
    const withLine = (row: CategoryTrend): CategoryTrend => (row.action === "update" ? { ...row, planLineId: lineIds.get(row.category) } : row);
    const categories = categoryTrends(months, spend.actual, spend.plan, lines, drift, new Set(lineIds.keys())).map(withLine);
    const parents = expenseParents(await this.deps.categoryService.getAllCategories());
    return {
      range: chosen,
      thisMonth,
      months,
      lines,
      drift,
      categories,
      groups: groupCategoryTrends(categories, parents, months, lines),
      readings: trendReadings(months, lines, thisMonth),
      wants: await this.wantsWhereItGoes(fullMonths, lines.map((line) => line.bucket), spend.actual, counted),
      accountTypes: counted,
    };
  }

  /** Some months' money, split and categories on Trends' definitions, without the range's readings or cash: the month in review's figures (#2631) */
  async getMonthFigures(window: string[]): Promise<MonthFigures> {
    const thisMonth = await this.deps.householdClock.currentMonth();
    const [breakdowns, planFlowsByMonth, spend] = await Promise.all([
      this.deps.budgetRuleService.getTrendBreakdowns(window, thisMonth),
      this.deps.decadeProjectionService.getPlanMonthFlows(window),
      this.categorySpend(window, thisMonth),
    ]);
    const months = window.map((month, i) => this.trendMonth(month, thisMonth, breakdowns?.months[i] ?? null, planFlowsByMonth[i], null));
    const lines = breakdowns?.lines ?? [];
    return { months, lines, categories: categoryTrends(months, spend.actual, spend.plan, lines, [], new Set()) };
  }

  // The last full month's Wants by parent category and merchant, against the range's full months (#2581, #2697).
  private async wantsWhereItGoes(fullMonths: string[], buckets: string[], history: MonthlyBucketSpendRow[], accountTypes?: string[]): Promise<WantsWhereItGoes | null> {
    const wants = buckets.find((bucket) => bucketKey(bucket) === "wants");
    const month = fullMonths[fullMonths.length - 1];
    if (!wants || !month) return null;
    const [charges, categories] = await Promise.all([this.deps.budgetRuleService.getActualBucketCharges(month, wants, accountTypes), this.deps.categoryService.getAllCategories()]);
    return whereWantsGo(month, fullMonths, charges, history.filter((row) => bucketKey(row.bucket) === "wants"), expenseParents(categories));
  }

  /** The year's money in, spent and saved on the same definition: actuals to date plus the plan still to come (#2484) */
  async getYearFigures(year: number): Promise<YearFigures> {
    const thisMonth = await this.deps.householdClock.currentMonth();
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    const [breakdowns, plans] = await Promise.all([
      this.deps.budgetRuleService.getTrendBreakdowns(months, thisMonth),
      this.deps.decadeProjectionService.getPlanMonthFlows(months),
    ]);
    if (!breakdowns) return yearFiguresOf(year, thisMonth, months.map((month, i) => ({ ...planOnlyMonth(month, monthKind(month, thisMonth), planFlows(plans[i])), split: null })));
    const rows = months.map((month, i) => {
      const { actual, plan } = breakdowns.months[i];
      const kind = monthKind(month, thisMonth);
      const row = yearFigureMonth(month, kind, actual ? actualFlows(actual) : null, planFlows(plans[i]));
      return { ...row, split: kind === "ahead" ? splitOf(plan) : actual ? splitOf(actual) : null };
    });
    const spend = sumBucketSpend(rows.map((row, i) => countedBucketSpend(row, breakdowns.months[i].actual, breakdowns.months[i].plan)));
    const moneyIn = rows.reduce((sum, row) => sum + row.counted.moneyIn, 0);
    return yearFiguresOf(year, thisMonth, rows, yearSplitOf(moneyIn, spend, breakdowns.lines));
  }

  /** Update plan moves the category's monthly plan line by its gap; Add to plan plans it at its average from this month */
  async applyPlanLine(category: string): Promise<PlanLineChange> {
    const trends = await this.getTrends();
    const row = trends.categories.find((candidate) => candidate.category === category);
    if (!row?.drift || !row.action) throw new ValidationError(`${category} isn't off its plan line, so there's nothing to change.`);
    const amount = roundMoney(row.drift.average);
    if (row.action === "add") {
      const created = await this.deps.forecastService.createForecastItem({
        category,
        amount: -amount,
        frequency: "monthly",
        target_month: trends.thisMonth,
        forecast_type: "category",
      });
      return { category, action: row.action, amount, itemId: created.id, previousAmount: null };
    }
    const items = await this.deps.forecastService.getUnlinkedForecasts();
    const line = categoryPlanLine(items, category, trends.thisMonth)!;
    await this.deps.forecastService.updateForecastItem(line.id, { ...line, card_account_id: cardLinkOf(line), amount: roundMoney(line.amount - row.drift.gap) });
    return { category, action: row.action, amount, itemId: line.id, previousAmount: line.amount };
  }

  // Undo of Update plan / Add to plan: the amount back, or the added line removed.
  async undoPlanLine(itemId: number, previousAmount: number | null): Promise<void> {
    const forecast = this.deps.forecastService;
    const line = await forecast.getForecastItem(itemId);
    if (!line) throw new ValidationError("That plan line is already gone.");
    if (previousAmount === null) await forecast.deleteForecastItem(itemId);
    else await forecast.updateForecastItem(itemId, { ...line, card_account_id: cardLinkOf(line), amount: previousAmount });
  }

  private trendMonth(month: string, thisMonth: string, breakdown: TrendBreakdownMonth | null, plan: YearChargesMonth, cashAtEnd: number | null): TrendMonth {
    return {
      month,
      kind: monthKind(month, thisMonth),
      actual: breakdown?.actual ? actualFlows(breakdown.actual) : null,
      plan: planFlows(plan),
      split: { actual: breakdown?.actual ? splitOf(breakdown.actual) : null, plan: breakdown ? splitOf(breakdown.plan) : [] },
      cashAtEnd,
    };
  }

  // Past months from the balances, this month on from Home's projection, which pays loans by their planned payment (#2149).
  private async cashAtEnd(window: string[], thisMonth: string): Promise<Map<string, number>> {
    const past = window.filter((month) => month < thisMonth);
    const ahead = window.filter((month) => month >= thisMonth);
    const [balances, projected] = await Promise.all([
      past.length ? this.deps.accountService.getMonthlyBalancesByType() : [],
      ahead.length ? this.deps.forecastService.getExpectedNetWorth(monthsBetween(thisMonth, ahead[ahead.length - 1]) + 1, thisMonth) : null,
    ]);
    const cash = new Map<string, number>();
    for (const month of past) {
      const balance = balanceAtEndOf(balances, AccountType.CASH, month);
      if (balance !== null) cash.set(month, roundMoney(balance));
    }
    for (const row of projected?.months ?? []) if (ahead.includes(row.month)) cash.set(row.month, roundMoney(row.cash));
    return cash;
  }

  // Actuals through this month and the plan for every month, by category, as the Mix places them.
  private async categorySpend(window: string[], thisMonth: string, accountTypes?: string[]): Promise<CategorySpend> {
    const [actual, plan] = await Promise.all([
      this.actualSpend(window, thisMonth, accountTypes),
      Promise.all(window.map(async (month) => (await this.deps.budgetRuleService.getPlanBucketSpend(month)).map((row) => ({ ...row, month })))),
    ]);
    return { actual, plan: plan.flat() };
  }

  // Drift reads every account, since a plan line covers them all (#2698).
  private async householdDrift(counted: string[], window: { fullMonths: string[]; thisMonth: string }, spend: CategorySpend): Promise<CategoryDrift[]> {
    const { fullMonths, thisMonth } = window;
    if (fullMonths.length === 0) return [];
    const actual = coversEveryAccountType(counted) ? spend.actual : await this.actualSpend(fullMonths, thisMonth);
    return categoryDrift(fullMonths, actual, spend.plan);
  }

  private async actualSpend(window: string[], thisMonth: string, accountTypes?: string[]): Promise<MonthlyBucketSpendRow[]> {
    const behind = window.filter((month) => month <= thisMonth);
    return behind.length ? this.deps.budgetRuleService.getActualBucketSpendByMonth(behind[0], behind[behind.length - 1], accountTypes) : [];
  }
}

interface CategorySpend {
  actual: MonthlyBucketSpendRow[];
  plan: MonthlyBucketSpendRow[];
}
