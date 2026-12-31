import type { ReconciliationService } from "./ReconciliationService";
import type { CategoryService } from "./CategoryService";
import type { TransactionService } from "./TransactionService";
import type { MonthlySummaryService } from "./MonthlySummaryService";
import type { AccountService } from "./AccountService";
import type { ForecastService } from "./ForecastService";
import type { SurpriseService } from "./SurpriseService";
import type { MatchingService } from "./MatchingService";
import type { ScenarioService } from "./ScenarioService";
import type { BankBalanceService } from "./BankBalanceService";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { HouseholdClockService } from "./HouseholdClockService";
import type { CategoryRuleService } from "./CategoryRuleService";
import type { CardPaymentPatternService, PaidCardPaymentPlan } from "./CardPaymentPatternService";
import type { ReviewCountCache } from "./ReviewCountCache";
import type { MonthReconciler } from "./sharedReconciliation";
import type { MonthlyReconciliation, PastCharge, MatchSuggestion } from "../models/Reconciliation";
import type { OffAmountSurprise } from "./SurpriseService";
import { projectStartingCash } from "./futureMonthCash";
import { buildAccountBalances, cashForecastFromRows, cashStatusPlanRows, wholeMonthPlanNet, withCardPaymentRows } from "../utils/accountBalances";
import { buildPlanGap } from "../utils/planGap";
import { summarizeCashChurn } from "../utils/cashStatusMath";
import { buildCashStatusBreakdown } from "./cashStatusBreakdown";
import type {
  CashAccountBalance,
  CashBankGap,
  CashChurnTransaction,
  CashFreshness,
  CashPlanRows,
  CashStatusCell,
  PendingSpendLine,
  PlanGap,
} from "../models/CashStatusBreakdown";
import type { PaidCardPayment } from "../models/CardPaymentPattern";
import type { MonthlyForecast } from "../models/Forecast";
import { AccountType, AccountWithStats, DEFAULT_ACCOUNT_TYPES, isClosed } from "../models/Account";
import { accountBalance, cashAccountSource } from "../utils/accountSummary";
import { addMonths, getCurrentDate, getMonthEndDate, getMonthStartDate } from "../utils/dateUtils";
import { lastPaidDates } from "../utils/overduePlanItems";
import { cashFreshness } from "../utils/cashFreshness";
import { budgetedCategoriesOf, countMonthNeedsReview, countMonthToCheckIn } from "./needsReviewGroups";
import { defaultDaysTab, type DaysTab } from "../models/DaysTab";

export interface DaysPageServices {
  reconciliationService: ReconciliationService;
  categoryService: CategoryService;
  transactionService: TransactionService;
  monthlySummaryService: MonthlySummaryService;
  accountService: AccountService;
  forecastService: ForecastService;
  surpriseService: SurpriseService;
  matchingService: MatchingService;
  scenarioService: ScenarioService;
  bankBalanceService: Pick<BankBalanceService, "getPendingOnCashAccounts" | "getCashGaps">;
  budgetRuleService: Pick<BudgetRuleService, "labelBuckets" | "labelPlanBuckets">;
  householdClock: Pick<HouseholdClockService, "today">;
  cardPaymentPatternService: Pick<CardPaymentPatternService, "getPaidCardPayments" | "sharingReads">;
  categoryRuleService: Pick<CategoryRuleService, "uncategorizedCount">;
  reviewCountCache?: Pick<ReviewCountCache, "count">;
  sharedReconciliation?: MonthReconciler;
}

/** One month's Needs review parts, counted by `countNeedsReview()` as the Days tab counts them (#2335). */
export interface MonthReview {
  month: string;
  unmatchedForecasts: MonthlyReconciliation["unmatched_forecasts"];
  unmatchedTransactions: MonthlyReconciliation["unmatched_transactions"];
  matchSuggestions: MatchSuggestion[];
  transferSuggestions: MonthlyReconciliation["transfer_suggestions"];
  offAmount: OffAmountSurprise[];
  /** Before the household's month: its missed plan items are listed, not counted (#2677) */
  ended: boolean;
}

// Plan and off-amount reads lean on the household's day and the process's, so both are in the key.
function countKey(kind: string, month: string, accountTypes: string[], today: string): string {
  return [kind, month, accountTypes.join(","), today, getCurrentDate()].join("|");
}

export class DaysPageService {
  constructor(private services: DaysPageServices) {}

  /** Every month that holds transactions, newest first, with what its Needs review would list (#2335). */
  async getMonthReviews(accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES]): Promise<MonthReview[]> {
    const { reconciliationService, surpriseService, transactionService } = this.services;
    const reviews: MonthReview[] = [];
    const thisMonth = (await this.services.householdClock.today()).slice(0, 7);
    for (const month of await transactionService.getTransactionMonths()) {
      const reconciliation = await reconciliationService.getMonthlyReconciliation(month, accountTypes);
      const [matchSuggestions, offAmount] = await Promise.all([
        reconciliationService.generateShownMatchSuggestions(month, accountTypes, reconciliation, { withEvidence: false }),
        surpriseService.getOffAmount(reconciliation),
      ]);
      reviews.push({
        month,
        unmatchedForecasts: reconciliation.unmatched_forecasts,
        unmatchedTransactions: reconciliation.unmatched_transactions,
        matchSuggestions,
        transferSuggestions: reconciliation.transfer_suggestions,
        offAmount,
        ended: month < thisMonth,
      });
    }
    return reviews;
  }

  /** One month's Needs review count, as the Days tab pill counts it */
  async countReview(month: string, accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES]): Promise<number> {
    const today = await this.services.householdClock.today();
    return this.countOnce(countKey("review", month, accountTypes, today), async () =>
      countMonthNeedsReview(...(await this.reviewInputs(month, accountTypes)), month < today.slice(0, 7)),
    );
  }

  /** What is left before an ended month checks in: its plan items never seen don't count (#2670) */
  async countToCheckIn(month: string, accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES]): Promise<number> {
    const today = await this.services.householdClock.today();
    return this.countOnce(countKey("check-in", month, accountTypes, today), async () =>
      countMonthToCheckIn(...(await this.reviewInputs(month, accountTypes))),
    );
  }

  private countOnce(key: string, compute: () => Promise<number>): Promise<number> {
    const cache = this.services.reviewCountCache;
    return cache ? cache.count(key, compute) : compute();
  }

  private async reviewInputs(month: string, accountTypes: string[]): Promise<[MonthlyReconciliation, MatchSuggestion[], OffAmountSurprise[]]> {
    const { reconciliationService, surpriseService, sharedReconciliation } = this.services;
    const reconciliation = await (sharedReconciliation ?? reconciliationService).getMonthlyReconciliation(month, accountTypes);
    const [matchSuggestions, offAmount] = await Promise.all([
      reconciliationService.generateShownMatchSuggestions(month, accountTypes, reconciliation, { withEvidence: false }),
      surpriseService.getOffAmount(reconciliation),
    ]);
    return [reconciliation, matchSuggestions, offAmount];
  }

  /** What the Days page renders for one month: the header and tab pill on every tab, then the open tab's section alone (#2349). */
  async getPageData(month: string, accountTypes: string[], requestedTab?: DaysTab) {
    const { reconciliationService, categoryService, transactionService, surpriseService, scenarioService, householdClock } = this.services;
    // One reconciliation feeds the pill count and every section (#590).
    const reconciliation = await reconciliationService.getMonthlyReconciliation(month, accountTypes);
    const [matchSuggestions, offAmount, categories, scenarios, monthRange, today] = await Promise.all([
      reconciliationService.generateShownMatchSuggestions(month, accountTypes, reconciliation, {
        withEvidence: requestedTab === undefined || requestedTab === "review",
      }),
      surpriseService.getOffAmount(reconciliation),
      categoryService.getCategoryTree({ usage: true }),
      scenarioService.getAllScenarios(),
      transactionService.getTransactionMonthRange(),
      householdClock.today(),
    ]);
    const reviewCount = countMonthNeedsReview(reconciliation, matchSuggestions, offAmount, month < today.slice(0, 7));
    const tab = requestedTab ?? defaultDaysTab(reviewCount);

    return {
      currentMonth: month,
      accountTypes,
      reconciliation,
      matchSuggestions,
      offAmount,
      reviewCount,
      categories,
      scenarios,
      monthRange,
      today,
      ...(await this.tabData(tab, month, accountTypes, reconciliation, today)),
    };
  }

  private async tabData(tab: DaysTab, month: string, accountTypes: string[], reconciliation: MonthlyReconciliation, today: string) {
    if (tab === "cash") return this.getCashPosition(month, accountTypes, reconciliation);
    if (tab === "review") return this.reviewData(month, reconciliation);
    if (tab === "categories") return this.categoriesData(month, accountTypes, reconciliation, today);
    return {};
  }

  // Needs review's rows wear their budget bucket's tint (#2340), its plan items their earlier charges (#1554), it points at the month's uncategorized merchants (#2425) and offers budgets only where none is set (#2557).
  private async reviewData(month: string, reconciliation: MonthlyReconciliation) {
    const { matchingService, budgetRuleService, categoryRuleService } = this.services;
    const [pastCharges, uncategorizedCount] = await Promise.all([
      matchingService.getPastCharges(reconciliation),
      categoryRuleService.uncategorizedCount(getMonthStartDate(month), getMonthEndDate(month)),
      budgetRuleService.labelBuckets(reconciliation.unmatched_transactions),
      budgetRuleService.labelPlanBuckets(reconciliation.unmatched_forecasts),
    ]);
    return { pastCharges, uncategorizedCount, budgetedCategories: budgetedCategoriesOf(reconciliation) };
  }

  private async categoriesData(month: string, accountTypes: string[], reconciliation: MonthlyReconciliation, today: string) {
    const { reconciliationService } = this.services;
    const [categoryReconciliation, incomeReconciliation] = await Promise.all([
      reconciliationService.getCategoryReconciliation(month, accountTypes, reconciliation),
      reconciliationService.getIncomeCategoryReconciliation(month, accountTypes, reconciliation, today),
    ]);
    return { categoryReconciliation, incomeReconciliation };
  }

  /** The Days header's cash position: balances, the prior month's closing cash, churn, plan and projected start. */
  getCashPosition(month: string, accountTypes: string[], reconciliation: MonthlyReconciliation) {
    // The projection and the paid card payments both infer card habits; one load reads the history once (#2265).
    return this.services.cardPaymentPatternService.sharingReads(() =>
      this.cashPositionOf(month, accountTypes, reconciliation),
    );
  }

  private async cashPositionOf(month: string, accountTypes: string[], reconciliation: MonthlyReconciliation) {
    const { monthlySummaryService, accountService, transactionService, forecastService, reconciliationService } =
      this.services;
    // The household's day, not the server's (#1343); one balance scan feeds the summary and the prior-month cash balance (#690).
    const [today, accounts] = await Promise.all([this.services.householdClock.today(), accountService.getAllAccountsWithStats()]);
    const thisMonth = today.slice(0, 7);
    const monthlyBalances = accountService.getMonthlyBalancesByType(accounts);

    const cashForecastQuery = forecastService.getEffectiveMonthlyForecast(month, "cash");
    const [summary, priorMonthCashBalance, churn, cashForecast, cardPayments, paidCardPayments, pastCharges, pendingSpend, freshness, cashGaps] = await Promise.all([
      monthlyBalances.then((balances) =>
        monthlySummaryService.getUnifiedMonthlySummary({
          accountTypes,
          priorMonthCount: 0,
          futureMonthCount: 0,
          focusMonth: month,
          currentMonthReconciliation: reconciliation,
          monthlyBalances: balances,
          accounts,
        }),
      ),
      monthlyBalances.then((balances) =>
        accountService.getEndOfMonthCashBalance(addMonths(month, -1), balances),
      ),
      transactionService.getCashChurnTransactionsForMonth(month),
      cashForecastQuery,
      forecastService.getProjectedCardPayments(month, accounts, thisMonth),
      cashForecastQuery.then((forecast) =>
        this.services.cardPaymentPatternService.getPaidCardPayments(month, paidPaymentPlan(forecast, reconciliation), today),
      ),
      this.pastChargesForOverdue(month, thisMonth, accountTypes, reconciliation),
      this.pendingSpendFor(month, thisMonth, accountTypes),
      this.freshnessFor(month, thisMonth, accountTypes, accountService),
      this.cashGapsFor(month, thisMonth, accountTypes),
    ]);

    const accountBalances = buildAccountBalances(summary, month);
    // The summary's future-month balance already holds the months between; the projection adds them itself (#1911).
    const todayCash = (await accountService.getBalanceTotalsByType(accounts)).cash;
    const projectedStart = await projectStartingCash(
      { forecastService, reconciliationService },
      month,
      todayCash,
      thisMonth,
    );

    // Each total is summed from the rows its breakdown lists, so a cell and its rows cannot disagree (#1287).
    const due = { today, lastPaidDates: lastPaidDates(pastCharges) };
    const plan = withCardPaymentRows(
      cashStatusPlanRows(month, cashForecast, accountTypes.includes("cash") ? reconciliation : undefined, due, thisMonth),
      cardPayments,
      paidCardPayments,
    );

    return {
      today,
      accountBalances,
      cashAccounts: month >= thisMonth ? openCashAccounts(accounts) : undefined,
      priorMonthCashBalance,
      cashChurnData: summarizeCashChurn(churn),
      cashForecastData: cashForecastFromRows(month, plan, thisMonth),
      cardPayments,
      pendingSpend,
      freshness,
      cashGaps,
      projectedStart,
      rows: { churn, plan, gap: planGapFor(month, thisMonth, accountTypes, { churn, reconciliation, paidCardPayments, plan }) },
    };
  }

  // How current the figure is only matters for today's cash (#1885).
  private async freshnessFor(month: string, thisMonth: string, accountTypes: string[], accountService: AccountService): Promise<CashFreshness | undefined> {
    if (month !== thisMonth || !accountTypes.includes("cash")) return undefined;
    const open = (await accountService.getAccountImportStatuses()).filter((status) => !status.closed_on);
    return cashFreshness(open, new Date());
  }

  // The bank's pending rows describe today's cash only (#1889).
  private pendingSpendFor(month: string, thisMonth: string, accountTypes: string[]): Promise<PendingSpendLine[]> {
    const needed = month === thisMonth && accountTypes.includes("cash");
    return needed ? this.services.bankBalanceService.getPendingOnCashAccounts() : Promise.resolve([]);
  }

  // The bank's latest balance is compared with today's cash only (#1886); a failed comparison drops the line, never the cards.
  private async cashGapsFor(month: string, thisMonth: string, accountTypes: string[]): Promise<CashBankGap[]> {
    if (month !== thisMonth || !accountTypes.includes("cash")) return [];
    return this.services.bankBalanceService.getCashGaps().catch((err) => {
      console.error("Cash gap check error:", err instanceof Error ? err.name : typeof err);
      return [];
    });
  }

  // Only this month's cash plan can be past due (#1891).
  private pastChargesForOverdue(month: string, thisMonth: string, accountTypes: string[], reconciliation: MonthlyReconciliation) {
    const needed = month === thisMonth && accountTypes.includes("cash");
    return needed ? this.services.matchingService.getPastCharges(reconciliation) : Promise.resolve(new Map<number, PastCharge[]>());
  }

  /** Days' Cash Status for one month on the default account types; Home shows the same numbers (#1286). */
  async getCashStatus(month: string, accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES]) {
    const reconciliation = await this.services.reconciliationService.getMonthlyReconciliation(month, accountTypes);
    const cashPosition = await this.getCashPosition(month, accountTypes, reconciliation);
    return { currentMonth: month, accountTypes, ...cashPosition };
  }

  /** The rows behind one Cash Status cell, from the same cash position its card shows (#1287). */
  async getCashStatusBreakdown(
    month: string,
    cell: CashStatusCell,
    accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
  ) {
    return buildCashStatusBreakdown(await this.getCashStatus(month, accountTypes), cell);
  }
}

// The accounts behind today's Current Cash, as getBalanceTotalsByType counts them (#1888).
function openCashAccounts(accounts: AccountWithStats[]): CashAccountBalance[] {
  return accounts
    .filter((account) => account.account_type === AccountType.CASH && !isClosed(account))
    .map((account) => ({ name: account.name, balance: accountBalance(account), source: cashAccountSource(account) }));
}

function paidPaymentPlan(forecast: MonthlyForecast, reconciliation: MonthlyReconciliation): PaidCardPaymentPlan {
  return {
    items: [...forecast.income.items, ...forecast.expenses.items],
    matchedTransactionIds: new Set(reconciliation.forecast_items.flatMap((item) => (item.is_matched && item.transaction_id ? [item.transaction_id] : []))),
  };
}

interface PlanGapInputs {
  churn: CashChurnTransaction[];
  reconciliation: MonthlyReconciliation;
  paidCardPayments: PaidCardPayment[];
  plan: CashPlanRows;
}

// A month with actuals sets them against its whole cash plan; the reconciliation names the rows only when it holds cash (#1288).
function planGapFor(month: string, thisMonth: string, accountTypes: string[], inputs: PlanGapInputs): PlanGap | undefined {
  if (month > thisMonth || !accountTypes.includes("cash")) return undefined;
  return buildPlanGap({
    month,
    monthOpen: month === thisMonth,
    churn: inputs.churn,
    reconciliation: inputs.reconciliation,
    planNet: wholeMonthPlanNet(inputs.plan),
    cardPayments: inputs.plan.expense.filter((row) => row.kind === "card-payment"),
    paidCardPayments: inputs.paidCardPayments,
  });
}
