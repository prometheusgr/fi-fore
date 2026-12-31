import { AccountImportStatus } from "../models/Account";
import { getCurrentMonth } from "../utils/dateUtils";
import { AccountAttention, accountAttention } from "../utils/accountAttention";
import { accountUpdate } from "../utils/accountUpdate";
import type { UpdateAction, UpdateSource } from "../models/AccountUpdate";
import type { AccountService } from "./AccountService";
import type { BankService } from "./BankService";
import type { CheckInService } from "./CheckInService";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { DaysPageService } from "./DaysPageService";
import type { ForecastService } from "./ForecastService";
import type { MonthlySummaryService } from "./MonthlySummaryService";
import type { MonthTrendsService } from "./MonthTrendsService";
import type { ReconciliationService } from "./ReconciliationService";
import type { BudgetRatioSummary } from "../models/BudgetRatio";
import type { PlanActualGap, PlanVsActual } from "../models/MonthlySummary";
import type { TrendMonth } from "../models/MonthTrends";
import type { CashStatusData } from "../models/CashStatusBreakdown";
import type { RatioDollars, RatioGapReading } from "../models/RatioView";
import { largestRatioGap, ratioDollars } from "./ratioDollars";
import { addMonths } from "../utils/dateUtils";
import { cashStatusTotals } from "../utils/cashStatusMath";
import { CUSHION_NEEDS_MONTHS, cushionMonths } from "./cushionReading";
import { homeHeadline, type HomeHeadline } from "./homeHeadline";

export interface HomeRatio {
  month: string;
  hasForecast: boolean;
  ruleActive: boolean;
  forecast: BudgetRatioSummary | null;
  current: BudgetRatioSummary | null;
  currentBlendsPlan: boolean;
  spent: number;
  planned: number;
  planItemsOutsideBuckets: boolean; // the month has plan items but none of their categories sits in a bucket (#1380)
  dollars: RatioDollars[];
  largestGap: RatioGapReading | null;
}


export type NeedsYouItem =
  | { kind: "review"; month: string; count: number }
  | { kind: "link-accounts"; transactionCount: number; accountCount: number; hasAccounts: boolean }
  | {
      kind: "account";
      accountId: number;
      name: string;
      attention: AccountAttention;
      source: UpdateSource;
      bankName: string | null;
      action: UpdateAction;
    };

export interface NeedsYouOptions {
  today?: Date;
  // The bank browser opens only in the desktop app.
  bankSite: boolean;
}

export interface HomeServiceDeps {
  accountService: Pick<AccountService, "getAccountImportStatuses" | "getAllAccounts" | "getUnlinkedAccountNames">;
  reconciliationService: ReconciliationService;
  monthlySummaryService: MonthlySummaryService;
  monthTrendsService: Pick<MonthTrendsService, "getMonthFigures">;
  budgetRuleService: BudgetRuleService;
  forecastService: ForecastService;
  checkInService: Pick<CheckInService, "getCheckIn">;
  bankService: Pick<BankService, "getAllBanks">;
  cashStatus: Pick<DaysPageService, "getCashStatus">;
  // The month's Needs review count, as the Days tab counts it.
  countReview: (month: string) => Promise<number>;
}

const ATTENTION_ORDER: AccountAttention["reason"][] = ["reauth", "never", "old"];

// Needs you reports how current the data is; a balance below zero is the sidebar's flag, so the balance stays out.
function dataAttention(status: AccountImportStatus, today: Date): AccountAttention | null {
  if (status.closed_on) return null;
  const attention = accountAttention({ type: status.account_type, balance: 0, status }, today);
  if (status.is_loan && attention?.reason === "never") return null;
  return attention;
}

// Spent is Needs and Wants, as Trends counts it; with no rule nothing is Savings, so it is every expense.
function ratioSpending(planVsActual: PlanVsActual, trends: TrendMonth): Pick<PlanActualGap, "actual" | "planned"> {
  if (!planVsActual.ratios) return planVsActual.spending;
  return { actual: trends.actual?.spent ?? 0, planned: trends.plan.spent };
}

function attentionRank(attention: AccountAttention): number {
  return ATTENTION_ORDER.indexOf(attention.reason);
}

/** The Home page's cards, each built from the numbers the page it links to already shows */
export class HomeService {
  constructor(readonly deps: HomeServiceDeps) {}

  /** The month's Forecast and Current as Months › Mix shows them, and spent vs. planned as Trends and Month in Review count it (#2421) */
  async getRatio(month: string): Promise<HomeRatio> {
    const [reconciliation, forecastItems, figures] = await Promise.all([
      this.deps.reconciliationService.getMonthlyReconciliation(month),
      this.deps.forecastService.getAllForecastItems(),
      this.deps.monthTrendsService.getMonthFigures([month]),
    ]);
    const categories = await this.deps.reconciliationService.getCategoryReconciliation(month, undefined, reconciliation);
    const [planVsActual, projected] = await Promise.all([
      this.deps.monthlySummaryService.getPlanVsActual(month, reconciliation, categories),
      month === getCurrentMonth() ? this.deps.budgetRuleService.getProjectedMonthEndMix(month, reconciliation) : null,
    ]);
    const spending = ratioSpending(planVsActual, figures.months[0]);
    const blended = projected?.summary ?? null;
    const forecast = planVsActual.ratios?.planned ?? null;
    const current = blended ?? planVsActual.ratios?.actual ?? null;
    const dollars = ratioDollars(forecast, current);
    return {
      month,
      hasForecast: forecastItems.length > 0,
      ruleActive: planVsActual.ratios !== null,
      forecast,
      current,
      currentBlendsPlan: blended !== null,
      spent: spending.actual,
      planned: spending.planned,
      planItemsOutsideBuckets: forecast === null && reconciliation.forecast_items.length > 0,
      dollars,
      largestGap: largestRatioGap(dollars),
    };
  }

  /** The month's verdict for Home's headline, and the cash status its tiles draw; the cushion divides the Cash tile's cash by planned Needs (#2302) */
  async getHeadline(month: string): Promise<{ headline: HomeHeadline; cashStatus: CashStatusData; lastCheckInAt: string | null }> {
    const [cashStatus, planned, checkIn] = await Promise.all([
      this.deps.cashStatus.getCashStatus(month),
      Promise.all(Array.from({ length: CUSHION_NEEDS_MONTHS }, (_, i) => this.deps.budgetRuleService.getPlanBucketSpend(addMonths(month, i)))),
      this.deps.checkInService.getCheckIn(),
    ]);
    const cushion = cushionMonths(cashStatusTotals(cashStatus).currentCash, planned);
    return { headline: homeHeadline(cashStatus, cushion), cashStatus, lastCheckInAt: checkIn.lastReconciledAt };
  }

  /** Everything that needs you, one row each: Needs review counts, accounts naming a missing account, then accounts behind */
  async getNeedsYou(month: string, { today = new Date(), bankSite }: NeedsYouOptions): Promise<NeedsYouItem[]> {
    const statuses = await this.deps.accountService.getAccountImportStatuses();
    const [reviews, unlinked, accounts] = await Promise.all([
      this.reviewItems(month),
      this.unlinkedItem(statuses),
      this.accountItems(statuses, today, bankSite),
    ]);
    return [...reviews, ...(unlinked ? [unlinked] : []), ...accounts];
  }

  // This month, then each earlier month new imports left to review, newest first.
  private async reviewItems(month: string): Promise<NeedsYouItem[]> {
    const { attentionMonths } = await this.deps.checkInService.getCheckIn();
    const months = [month, ...attentionMonths.filter((m) => m < month).reverse()];
    const counts = await Promise.all(months.map((m) => this.deps.countReview(m)));
    return months.flatMap((m, i): NeedsYouItem[] => (counts[i] > 0 ? [{ kind: "review", month: m, count: counts[i] }] : []));
  }

  // Migration 076 waits on these rows, and Accounts links them in one click (#1724).
  private async unlinkedItem(statuses: AccountImportStatus[]): Promise<NeedsYouItem | null> {
    const unlinked = await this.deps.accountService.getUnlinkedAccountNames();
    if (unlinked.length === 0) return null;
    const transactionCount = unlinked.reduce((sum, u) => sum + u.count, 0);
    return { kind: "link-accounts", transactionCount, accountCount: unlinked.length, hasAccounts: statuses.some((status) => !status.closed_on) };
  }

  private async accountItems(statuses: AccountImportStatus[], today: Date, bankSite: boolean): Promise<NeedsYouItem[]> {
    const [accounts, banks] = await Promise.all([
      this.deps.accountService.getAllAccounts(),
      this.deps.bankService.getAllBanks(),
    ]);
    const bankOf = (accountId: number) => banks.find((bank) => bank.id === accounts.find((a) => a.id === accountId)?.bank_id) ?? null;
    return statuses
      .flatMap((status) => {
        const attention = dataAttention(status, today);
        if (!attention) return [];
        const { source, bankName, action } = accountUpdate({
          provider: status.source,
          reauth: attention.reason === "reauth",
          bank: bankOf(status.account_id),
          bankSite,
          importRoute: status.import_route ?? null,
        });
        return [{ kind: "account" as const, accountId: status.account_id, name: status.account_name, attention, source, bankName, action }];
      })
      .sort((a, b) => attentionRank(a.attention) - attentionRank(b.attention));
  }
}
