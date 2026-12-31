/** MonthlySummaryService - Aggregates data for the unified dashboard view */

import { TransactionService } from "./TransactionService";
import { ReconciliationService } from "./ReconciliationService";
import { ForecastService } from "./ForecastService";
import { AccountService } from "./AccountService";
import { BudgetRuleService } from "./BudgetRuleService";
import {
  UnifiedMonthlySummaryData,
  MonthlySummaryColumn,
  MonthlySummaryParams,
  ReconciliationVariance,
  PlanVsActual,
  PlanActualGap,
  CategoryGap,
} from "../models/MonthlySummary";
import { MonthlySummaryItem } from "../models/Transaction";
import { ForecastProjection, CategoryMonthlyForecast } from "../models/Forecast";
import {
  CategoryReconciliation,
  MonthlyReconciliation,
  TransactionWithMatch,
} from "../models/Reconciliation";
import { AccountType, MonthlyBalanceByType } from "../models/Account";
import { balanceAtEndOf, planAlreadyInBalanceByType } from "../utils/accountBalances";

/** Balance totals by account type */
interface BalanceTotals {
  cash: number;
  credit: number;
  investment: number;
  total: number;
}

import {
  addMonths,
  getCurrentMonth,
  formatMonthDisplay,
  isMonthInPast,
  monthPhase,
} from "../utils/dateUtils";

import { DEFAULT_ACCOUNT_TYPES } from "../models/Account";
// Enough to show where the money went without becoming a report builder (PRODUCT.md non-goals).
export const MONTH_GAP_ROWS = 5;

function toGap(planned: number, actual: number): PlanActualGap {
  return { planned: roundCents(planned), actual: roundCents(actual), gap: roundCents(actual - planned) };
}

// Adding 0 turns -0 into 0, so a zero never renders as -$0.00.
function roundCents(amount: number): number {
  return Math.round(amount * 100) / 100 + 0;
}

// A rolled-up parent total minus its children is what sits on the parent itself, so no spending is counted twice.
function ownSpendGaps(categories: CategoryReconciliation[]): CategoryGap[] {
  return categories.flatMap((category) => {
    const children = category.children ?? [];
    const own = {
      planned: -category.forecasted_total - children.reduce((sum, c) => sum - c.forecasted_total, 0),
      actual: -category.actual_total - children.reduce((sum, c) => sum - c.actual_total, 0),
    };
    const planned = roundCents(own.planned);
    const actual = roundCents(own.actual);
    const row: CategoryGap = { category: category.category, ...toGap(planned, actual), unplanned: planned === 0 };
    return [row, ...ownSpendGaps(children)];
  });
}

export class MonthlySummaryService {
  private transactionService: TransactionService;
  private reconciliationService: ReconciliationService;
  private forecastService: ForecastService;
  private accountService: AccountService;
  private budgetRuleService: BudgetRuleService;

  constructor(
    transactionService: TransactionService,
    reconciliationService: ReconciliationService,
    forecastService: ForecastService,
    accountService: AccountService,
    budgetRuleService: BudgetRuleService
  ) {
    this.transactionService = transactionService;
    this.reconciliationService = reconciliationService;
    this.forecastService = forecastService;
    this.accountService = accountService;
    this.budgetRuleService = budgetRuleService;
  }

  /** Planned vs. actual for one month, from the reconciliation the caller already loaded; ratios are Mix's own */
  async getPlanVsActual(
    month: string,
    reconciliation: MonthlyReconciliation,
    categories: CategoryReconciliation[]
  ): Promise<PlanVsActual> {
    const { summary } = reconciliation;
    const hasData = reconciliation.transactions.length > 0 || reconciliation.forecast_items.length > 0;
    const mix = await this.budgetRuleService.getMonthMix(month);
    const gaps = ownSpendGaps(categories)
      .filter((row) => row.gap !== 0)
      .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || a.category.localeCompare(b.category))
      .slice(0, MONTH_GAP_ROWS);

    return {
      month,
      phase: monthPhase(month),
      hasData,
      income: toGap(summary.total_forecasted_income, summary.total_actual_income),
      spending: toGap(-summary.total_forecasted_expenses, -summary.total_actual_expenses),
      net: toGap(summary.net_forecasted, summary.net_actual),
      gaps,
      ratios: mix.ruleActive ? { planned: mix.plan, actual: mix.actual } : null,
    };
  }

  /** Get unified monthly summary data combining historical, current, and future data */
  async getUnifiedMonthlySummary(
    params: MonthlySummaryParams = {}
  ): Promise<UnifiedMonthlySummaryData> {
    const {
      priorMonthCount = 3,
      futureMonthCount = 6,
      accountTypes = [...DEFAULT_ACCOUNT_TYPES],
      startMonth,
      endMonth,
      focusMonth,
      currentMonthReconciliation: suppliedReconciliation,
      monthlyBalances: suppliedMonthlyBalances,
    } = params;
    // The projection always needs account stats; one read feeds it and the balances (#1289).
    const accounts = params.accounts ?? (await this.accountService.getAllAccountsWithStats());

    const currentMonth = focusMonth || getCurrentMonth();
    // A closed month uses its own end balance, so today's balances aren't needed (#662).
    const focusClosed = isMonthInPast(currentMonth);
    const focusIsFuture = currentMonth > getCurrentMonth();

    // Calculate date range
    const calculatedStartMonth = startMonth || addMonths(currentMonth, -priorMonthCount);
    const calculatedEndMonth = endMonth || addMonths(currentMonth, futureMonthCount);

    // Generate list of all months to display
    const allMonths = this.generateMonthRange(
      calculatedStartMonth,
      calculatedEndMonth
    );

    // Build column definitions
    const columns = this.buildColumns(allMonths, currentMonth, focusIsFuture);

    // Initialize data structures
    const categoryData = new Map<string, Map<string, number>>();
    const accountBalances = new Map<string, Map<string, number>>();
    const reconciliationData: ReconciliationVariance[] = [];

    // Fetch all data in parallel
    const [
      historicalSummary,
      currentMonthReconciliation,
      forecastProjection,
      monthlyBalances,
      todayBalances,
      thisMonthReconciliation,
    ] = await Promise.all([
      this.transactionService.getMonthlySummary(accountTypes),
      suppliedReconciliation?.month === currentMonth
        ? suppliedReconciliation
        : this.reconciliationService.getMonthlyReconciliation(
            currentMonth,
            accountTypes
          ),
      this.forecastService.getForecastProjection(
        futureMonthCount + 1, // +1 to include current month
        currentMonth,
        true,
        accounts,
      ),
      suppliedMonthlyBalances ?? this.accountService.getMonthlyBalancesByType(accounts),
      focusClosed ? undefined : this.accountService.getBalanceTotalsByType(accounts),
      focusIsFuture ? this.reconciliationService.getMonthlyReconciliation(getCurrentMonth(), accountTypes) : undefined,
    ]);
    const realtimeBalances =
      todayBalances && thisMonthReconciliation
        ? openingBalancesOfFutureMonth(todayBalances, forecastProjection, thisMonthReconciliation)
        : todayBalances;

    // Process historical months (prior months only, not current)
    this.processHistoricalData(
      historicalSummary,
      allMonths,
      currentMonth,
      categoryData
    );

    // Process current month data (active, forecast, reconciliation)
    this.processCurrentMonthData(
      currentMonthReconciliation,
      forecastProjection,
      currentMonth,
      categoryData,
      reconciliationData
    );

    // Process future months (forecasts)
    this.processFutureData(
      forecastProjection,
      allMonths,
      currentMonth,
      categoryData
    );

    // Process account balances for all columns
    this.processAccountBalances(
      monthlyBalances,
      forecastProjection,
      currentMonthReconciliation,
      columns,
      accountTypes,
      accountBalances,
      focusClosed,
      realtimeBalances
    );

    return {
      columns,
      categoryData,
      accountBalances,
      reconciliationData,
      currentMonth,
      startMonth: calculatedStartMonth,
      endMonth: calculatedEndMonth,
      historicalMonthCount: priorMonthCount,
      futureMonthCount,
      accountTypes,
    };
  }

  /** Generate array of months from start to end (inclusive) */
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

  /** Build column definitions for the table */
  private buildColumns(
    allMonths: string[],
    currentMonth: string,
    focusIsFuture: boolean
  ): MonthlySummaryColumn[] {
    const columns: MonthlySummaryColumn[] = [];

    allMonths.forEach((month) => {
      if (month < currentMonth) {
        // Historical month (past)
        columns.push({
          month,
          type: "historical",
          label: formatMonthDisplay(month, "short"),
          key: month,
          timeframe: "past",
        });
      } else if (month === currentMonth && focusIsFuture) {
        // A future focus month has no actuals to reconcile: a projected opening and the forecast (#1923)
        const short = formatMonthDisplay(month, "short");
        columns.push(
          { month, type: "opening", label: `${short} opening (projected)`, key: `${month}-opening`, timeframe: "present" },
          { month, type: "forecast", label: `${short} planned`, key: `${month}-forecast`, timeframe: "present" }
        );
      } else if (month === currentMonth) {
        // Current month gets 3 columns: Active, Forecast, Reconciliation
        columns.push(
          {
            month,
            type: "active",
            label: `${formatMonthDisplay(month, "short")} Active`,
            key: `${month}-active`,
            timeframe: "present",
          },
          {
            month,
            type: "forecast",
            label: `${formatMonthDisplay(month, "short")} Planned`,
            key: `${month}-forecast`,
            timeframe: "present",
          },
          {
            month,
            type: "reconciliation",
            label: `${formatMonthDisplay(month, "short")} Recon`,
            key: `${month}-reconciliation`,
            timeframe: "present",
          }
        );
      } else {
        // Future month (forecast)
        columns.push({
          month,
          type: "forecast",
          label: formatMonthDisplay(month, "short"),
          key: `${month}-forecast`,
          timeframe: "future",
        });
      }
    });

    return columns;
  }

  /** Process historical transaction data (months before current) */
  private processHistoricalData(
    summary: MonthlySummaryItem[],
    allMonths: string[],
    currentMonth: string,
    categoryData: Map<string, Map<string, number>>
  ): void {
    summary.forEach((item) => {
      const { month, category, total } = item;

      // Only process if this is a past month in our range
      if (month < currentMonth && allMonths.includes(month)) {
        if (!categoryData.has(category)) {
          categoryData.set(category, new Map());
        }

        const categoryMap = categoryData.get(category)!;
        categoryMap.set(month, total);
      }
    });
  }

  /** Process current month data (active transactions, forecast, reconciliation) */
  private processCurrentMonthData(
    reconciliation: MonthlyReconciliation,
    forecastProjection: ForecastProjection,
    currentMonth: string,
    categoryData: Map<string, Map<string, number>>,
    reconciliationData: ReconciliationVariance[]
  ): void {
    // Process active transactions (actual data for current month)
    if (reconciliation.transactions) {
      const categoryTotals = new Map<string, number>();

      reconciliation.transactions.forEach((txn: TransactionWithMatch) => {
        const category = txn.category;
        const amount = txn.amount;

        if (!categoryTotals.has(category)) {
          categoryTotals.set(category, 0);
        }
        categoryTotals.set(category, categoryTotals.get(category)! + amount);
      });

      categoryTotals.forEach((total, category) => {
        if (!categoryData.has(category)) {
          categoryData.set(category, new Map());
        }
        const categoryMap = categoryData.get(category)!;
        categoryMap.set(`${currentMonth}-active`, total);
      });
    }

    // Process forecast data for current month
    if (forecastProjection.categoryForecasts) {
      forecastProjection.categoryForecasts.forEach((catForecast: CategoryMonthlyForecast) => {
        const { category, monthlyAmounts } = catForecast;
        const forecastAmount = monthlyAmounts[currentMonth] || 0;

        if (forecastAmount !== 0) {
          if (!categoryData.has(category)) {
            categoryData.set(category, new Map());
          }
          const categoryMap = categoryData.get(category)!;
          categoryMap.set(`${currentMonth}-forecast`, forecastAmount);
        }
      });
    }

    // Build reconciliation data
    const allCategories = new Set<string>();
    categoryData.forEach((_, category) => allCategories.add(category));

    allCategories.forEach((category) => {
      const categoryMap = categoryData.get(category)!;
      const actual = categoryMap.get(`${currentMonth}-active`) || 0;
      const forecast = categoryMap.get(`${currentMonth}-forecast`) || 0;

      // Note: We don't store anything in the reconciliation column in categoryData
      // The reconciliation column displays variance data from reconciliationData array

      // Calculate variance if either actual or forecast exists
      // This ensures parent categories can aggregate properly even when subcategories
      // have actual amounts without forecasts or vice versa
      if (actual !== 0 || forecast !== 0) {
        const variance = actual - forecast;
        const variancePercent =
          forecast !== 0
            ? (variance / Math.abs(forecast)) * 100
            : actual !== 0
            ? 100
            : 0; // 100% variance if only actual exists

        // Determine status (good/bad/neutral)
        let status: "good" | "bad" | "neutral" = "neutral";

        if (Math.abs(variancePercent) < 5) {
          // Within 5% is neutral/good
          status = "neutral";
        } else if (forecast < 0) {
          // Expense: actual MORE negative = bad, less negative = good
          status = actual < forecast ? "bad" : "good";
        } else if (forecast > 0) {
          // Income: actual MORE positive = good, less positive = bad
          status = actual > forecast ? "good" : "bad";
        } else {
          // forecast === 0, only actual exists
          // For unexpected income/expense, consider it neutral for now
          // Could be "bad" for unexpected expense or "good" for unexpected income
          status = actual < 0 ? "bad" : "good";
        }

        reconciliationData.push({
          category,
          actual,
          forecast,
          variance,
          variancePercent,
          status,
        });
      }
    });
  }

  /** Process future forecast data (months after current) */
  private processFutureData(
    forecastProjection: ForecastProjection,
    allMonths: string[],
    currentMonth: string,
    categoryData: Map<string, Map<string, number>>
  ): void {
    if (!forecastProjection.categoryForecasts) return;

    forecastProjection.categoryForecasts.forEach((catForecast: CategoryMonthlyForecast) => {
      const { category, monthlyAmounts } = catForecast;

      Object.keys(monthlyAmounts).forEach((month) => {
        // Only process future months in our range
        if (month > currentMonth && allMonths.includes(month)) {
          const amount = monthlyAmounts[month];

          if (amount !== 0) {
            if (!categoryData.has(category)) {
              categoryData.set(category, new Map());
            }
            const categoryMap = categoryData.get(category)!;
            categoryMap.set(`${month}-forecast`, amount);
          }
        }
      });
    });
  }

  /** A historical month with no transactions carries the last balance, as Days does (#1263) */
  private carryBalancesIntoQuietMonths(
    monthlyBalances: MonthlyBalanceByType[],
    columns: MonthlySummaryColumn[],
    accountTypes: string[],
    accountBalances: Map<string, Map<string, number>>
  ): void {
    columns
      .filter((col) => col.type === "historical")
      .forEach((col) => {
        accountTypes.forEach((accountType) => {
          const accountMap = accountBalances.get(accountType);
          if (!accountMap || accountMap.has(col.key)) return;
          const carried = balanceAtEndOf(monthlyBalances, accountType, col.month);
          if (carried !== null) accountMap.set(col.key, carried);
        });
      });
  }

  /** Process account balances for all columns */
  private processAccountBalances(
    monthlyBalances: MonthlyBalanceByType[],
    forecastProjection: ForecastProjection,
    _currentMonthReconciliation: MonthlyReconciliation,
    columns: MonthlySummaryColumn[],
    accountTypes: string[],
    accountBalances: Map<string, Map<string, number>>,
    focusClosed: boolean,
    realtimeBalances?: BalanceTotals
  ): void {
    // Initialize account balance maps
    accountTypes.forEach((accountType) => {
      accountBalances.set(accountType, new Map());
    });

    // Process historical balances from monthlyBalances
    monthlyBalances.forEach((balance) => {
      const { month, account_type, balance: balanceAmount } = balance;

      if (accountBalances.has(account_type)) {
        const accountMap = accountBalances.get(account_type)!;

        // Find the column for this month
        const column = columns.find(
          (col) => col.month === month && col.type === "historical"
        );
        if (column) {
          accountMap.set(column.key, balanceAmount);
        }
      }
    });

    this.carryBalancesIntoQuietMonths(
      monthlyBalances,
      columns,
      accountTypes,
      accountBalances
    );

    // Process current month balances using realtimeBalances
    const activeCol = columns.find(
      (col) => (col.type === "active" || col.type === "opening") && col.timeframe === "present"
    );
    const forecastCol = columns.find(
      (col) => col.type === "forecast" && col.timeframe === "present"
    );
    const reconCol = columns.find((col) => col.type === "reconciliation");

    if (activeCol) {
      // For each expected account type, attempt to set the active balance
      accountTypes.forEach((accountType) => {
        if (!accountBalances.has(accountType)) return;
        const accountMap = accountBalances.get(accountType)!;

        // Today's balances describe the current month and on; a past month closed at its own end balance (#662).
        const balanceKey = accountType as keyof BalanceTotals;
        const currentBalance = focusClosed
          ? (balanceAtEndOf(monthlyBalances, accountType, activeCol.month) ?? 0)
          : (realtimeBalances?.[balanceKey] ??
            accountMap.get(activeCol.key) ??
            0);

        accountMap.set(activeCol.key, currentBalance);

        // A closed month has nothing left to come, so it projects to its closing balance.
        if (forecastCol) {
          const netChange = focusClosed
            ? 0
            : forecastProjection.monthlyNetForecastByType?.[accountType]?.[
                forecastCol.month
              ] || 0;
          accountMap.set(forecastCol.key, currentBalance + netChange);
        }

        // Reconciliation column shows the current balance as well
        if (reconCol) {
          accountMap.set(reconCol.key, currentBalance);
        }
      });
    }

    if (forecastCol) {
      this.projectFutureBalances(forecastProjection, columns, accountBalances, forecastCol.key);
    }
  }

  // Per type, not per account: the projection's plan nets are per type (#1780, #1782).
  private projectFutureBalances(
    forecastProjection: ForecastProjection,
    columns: MonthlySummaryColumn[],
    accountBalances: Map<string, Map<string, number>>,
    presentForecastKey: string
  ): void {
    const futureCols = columns.filter((col) => col.type === "forecast" && col.timeframe === "future");
    accountBalances.forEach((accountMap, accountType) => {
      const netByMonth = forecastProjection.monthlyNetForecastByType?.[accountType] ?? {};
      let running = accountMap.get(presentForecastKey) ?? 0;
      for (const col of futureCols) {
        running += netByMonth[col.month] ?? 0;
        accountMap.set(col.key, running);
      }
    });
  }
}

// A future focus month opens at today's balance plus what's still to come this month and each month's plan before it (#1803).
function openingBalancesOfFutureMonth(
  today: BalanceTotals,
  projection: ForecastProjection,
  thisMonth: MonthlyReconciliation
): BalanceTotals {
  const alreadyIn = planAlreadyInBalanceByType(thisMonth);
  const opening = { ...today };
  for (const type of [AccountType.CASH, AccountType.CREDIT, AccountType.INVESTMENT] as const) {
    const stillToCome = (projection.leadNetByType?.[type] ?? 0) - (alreadyIn[type] ?? 0);
    opening[type] += stillToCome;
    opening.total += stillToCome;
  }
  return opening;
}
