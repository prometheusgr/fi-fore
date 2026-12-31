import { ForecastRepository } from "../repositories/ForecastRepository";
import {
  ForecastItem,
  ForecastInput,
  ForecastDelay,
  ForecastCancellation,
  MonthlyForecast,
  ForecastProjection,
  CategoryMonthlyForecast,
  AccountProjection,
  CategoryPlan,
  SavingsBuckets,
  isSplitFrom,
  cardLinkOf,
} from "../models/Forecast";
import { AccountService } from "./AccountService";
import { CategoryService } from "./CategoryService";
import { ScenarioService } from "./ScenarioService";
import { accountBalance } from "../utils/accountSummary";
import { addMonths, getCurrentDate, getCurrentMonth, generateMonths, monthsBetween } from "../utils/dateUtils";
import { isValidMonth } from "../utils/validation";
import { buildIncomeCategorySet, countsAsIncome } from "../utils/CategoryClassificationUtils";
import {
  forecastAppliesToMonth,
  itemOccursInMonth,
  EVERY_N_MONTHS,
  MIN_INTERVAL_MONTHS,
  MAX_INTERVAL_MONTHS,
  isCancelledInMonth,
  isDelayedAwayFromMonth,
  pinKey,
  pinnedKeys,
  delayedInPinKey,
} from "../utils/forecastApplicability";
import { AppError, ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { categoryPlanOf, ExpectedNetWorth, expectedNetWorthByMonth, NO_SAVINGS_BUCKETS } from "./expectedNetWorth";
import { COMING_UP_HORIZON_MONTHS, ComingUpItem, selectComingUp } from "./comingUp";

import { AccountType, AccountWithStats, accountTypeOf, isAccountType, isClosed } from "../models/Account";
import { CardPaymentBases, CardRef, PlannedCardPayment, ProjectedCardPayment } from "../models/CardPaymentPattern";
import { coversCardPayment, projectCardPayments } from "./cardPaymentProjection";
import type { LoanProjectionInput } from "../models/Loan";
import type { LoanRepository } from "../repositories/LoanRepository";
import { loanMonths } from "./loanAmortization";
const FREQUENCIES = ["monthly", "quarterly", "yearly", "once"];

// Past every YYYY-MM, so "months before it" takes all of a line's months.
const ALL_MONTHS = "9999-99";

/** What Change from did, enough for its Undo: the history line it split off, or the amount it replaced in place */
export interface AmountChange {
  item: ForecastItem;
  historyId: number | null;
  previousAmount: number;
}

/** The form's "every N months" choice is stored as monthly with an interval (#1362) */
function resolveRepeat(
  frequency: string,
  interval_months: number | null | undefined,
  target_month: string | undefined,
): { frequency: string; interval_months: number | null } {
  if (frequency !== EVERY_N_MONTHS) {
    if (!FREQUENCIES.includes(frequency)) {
      throw new ValidationError(`Invalid frequency. Must be one of: ${FREQUENCIES.join(", ")}`);
    }
    return { frequency, interval_months: null };
  }
  const interval = Number(interval_months);
  if (!Number.isInteger(interval) || interval < MIN_INTERVAL_MONTHS || interval > MAX_INTERVAL_MONTHS) {
    throw new ValidationError(`Repeat every ${MIN_INTERVAL_MONTHS} to ${MAX_INTERVAL_MONTHS} months`);
  }
  if (!target_month) {
    throw new ValidationError("Pick the first month an every-N-months item occurs");
  }
  return { frequency: "monthly", interval_months: interval };
}

/** Extended forecast item with scenario date range information */
type ForecastItemWithScenarioDates = ForecastItem & {
  scenario_start_month?: string;
  scenario_end_month?: string | null;
};

// Reconciliation depends on this service, so the container hands in a lookup instead of the service (#1388).
export type PlanAlreadyInToday = (month: string) => Promise<{
  byType: { [accountType: string]: number };
  byCategory: CategoryPlan;
}>;

// The active budget rule decides which plan categories are Savings (#1822); the container hands in its lookup.
export type SavingsBucketsLookup = () => Promise<SavingsBuckets>;

// A monthly card's next payment falls this month or next, whichever its last payment left.
const NEXT_CARD_PAYMENT_MONTHS = 2;
// Months › Cash's default horizon, so Credit View lists the card payments that lens listed (#2431).
const CARD_PAYMENTS_AHEAD_MONTHS = 6;

// Each inferred card's pattern and what it owes (#1865); the container hands in the lookup.
export type CardPaymentBasesLookup = (today: string) => Promise<CardPaymentBases>;

// LoanService depends on this service, so the container hands in its lookup of the loans and their planned payments (#2149).
export type LoanInputsLookup = (accounts: AccountWithStats[], items: ForecastItem[]) => Promise<LoanProjectionInput[]>;

type PlanChanges = {
  delays: ForecastDelay[];
  cancellations: ForecastCancellation[];
  pinned: Set<string>;
};

// Cash steps at most five years ahead: further out the plan is guesswork, and each step projects every month in between.
export const MAX_PROJECTION_LEAD_MONTHS = 60;

// Three occurrences smooth one odd bill yet still follow a price change.
export const RECENT_ACTUALS_WINDOW = 3;

export type CategoryChangeScope = "series" | "occurrence";

export type RecentActuals = { count: number; average: number; last: number };

export type ChargeHistory = {
  firstSeen: string | null;
  lastCharge: { date: string; amount: number } | null;
  average: number | null;
  averageCount: number;
};

// Rows delayed before #2495 end with this suffix in notes; cancel-delay clears it
const LEGACY_DELAY_NOTE = /\s*\[Delayed from \d{4}-\d{2} to \d{4}-\d{2}(?::[^\]]*)?\]\s*$/;

function stripLegacyDelayNote(notes: string | undefined): string {
  return (notes ?? "").replace(LEGACY_DELAY_NOTE, "");
}

function paysCards(input: Pick<ForecastInput, "account_type" | "amount">): boolean {
  return accountTypeOf(input.account_type) === AccountType.CASH && input.amount < 0;
}

// The household's pick (#2731): a card kept, or None sent for cash going out; a card thrown away records nothing.
function isCardChoice(input: ForecastInput, card: number | null | undefined): boolean {
  return typeof card === "number" || (input.card_account_id === null && paysCards(input));
}

// A card dropped for not paying one goes back to the words; a card left alone keeps its choice.
function cardChoiceUpdate(input: ForecastInput, card: number | null | undefined): boolean | undefined {
  if (isCardChoice(input, card)) return true;
  return card === null ? false : undefined;
}

export class ForecastService {
  private repository: ForecastRepository;
  private accountService: AccountService;
  private categoryService: CategoryService;
  private planAlreadyInToday?: PlanAlreadyInToday;
  private savingsBuckets?: SavingsBucketsLookup;
  private cardPaymentBases?: CardPaymentBasesLookup;
  private loanInputs?: LoanInputsLookup;
  private scenarioService: ScenarioService;

  constructor(
    repository: ForecastRepository,
    accountService: AccountService,
    scenarioService: ScenarioService,
    categoryService: CategoryService,
    planAlreadyInToday?: PlanAlreadyInToday,
    savingsBuckets?: SavingsBucketsLookup,
    cardPaymentBases?: CardPaymentBasesLookup,
    loanInputs?: LoanInputsLookup,
    private readonly loanRepository?: Pick<LoanRepository, "isLoan">,
  ) {
    this.repository = repository;
    this.accountService = accountService;
    this.scenarioService = scenarioService;
    this.categoryService = categoryService;
    this.planAlreadyInToday = planAlreadyInToday;
    this.savingsBuckets = savingsBuckets;
    this.cardPaymentBases = cardPaymentBases;
    this.loanInputs = loanInputs;
  }

  /** Get all forecast items grouped into income and expenses for a specific month */
  async getMonthlyForecast(
    month?: string,
    accountType?: string,
  ): Promise<MonthlyForecast> {
    return (await this.loadMonthlyForecast(month, accountType)).forecast;
  }

  private async loadMonthlyForecast(
    month: string | undefined,
    accountType: string | undefined,
  ): Promise<{
    forecast: MonthlyForecast;
    allIncome: ForecastItem[];
    allExpenses: ForecastItem[];
  }> {
    const targetMonth = month || getCurrentMonth();

    const [allIncome, allExpenses, scenarioItems] = await Promise.all([
      this.repository.getIncome(accountType),
      this.repository.getExpenses(accountType),
      this.scenarioService.getActiveScenarioForecastsForMonth(targetMonth),
    ]);

    // Scenario items are added separately below, within their scenario's range
    const filterForMonth = (item: ForecastItem) =>
      !item.scenario_id && itemOccursInMonth(item, targetMonth);

    const income = allIncome.filter(filterForMonth);
    const expenses = allExpenses.filter(filterForMonth);

    // Scenario items: same income rule as the plan rows (#1502)
    const categoryTree = await this.categoryService.getCategoryTree();
    const incomeCategoryNames = buildIncomeCategorySet(categoryTree);

    scenarioItems.forEach((scenarioItem) => {
      if (accountType && accountTypeOf(scenarioItem.account_type) !== accountType) return;

      const shouldInclude = forecastAppliesToMonth(
        scenarioItem,
        targetMonth,
        scenarioItem.scenario_start_month,
        scenarioItem.scenario_end_month,
      );

      if (!shouldInclude) return;

      if (countsAsIncome(scenarioItem.category, scenarioItem.amount, incomeCategoryNames)) {
        income.push(scenarioItem);
      } else {
        expenses.push(scenarioItem);
      }
    });

    const incomeTotal = this.sumAmounts(income);
    const expensesTotal = this.sumAmounts(expenses);

    const forecast = {
      month: targetMonth, // YYYY-MM format
      income: {
        total: incomeTotal,
        items: income,
      },
      expenses: {
        total: expensesTotal,
        items: expenses,
      },
      netForecast: incomeTotal + expensesTotal, // expenses are negative
    };
    return { forecast, allIncome, allExpenses };
  }

  /** The month's forecast after delays and cancellations; raw getMonthlyForecast keeps them for reconciliation to show and undo. */
  async getEffectiveMonthlyForecast(
    month?: string,
    accountType?: string,
  ): Promise<MonthlyForecast> {
    const targetMonth = month || getCurrentMonth();
    const { forecast, incomeCandidates, expenseCandidates, adjustment } =
      await this.loadMonthAdjustment(targetMonth, accountType);

    const adjust = (items: ForecastItem[], candidates: ForecastItem[]) => {
      const candidateIds = new Set(candidates.map((c) => c.id));
      return [
        ...items.filter((item) => !adjustment.excludedIds.has(item.id)),
        ...adjustment.delayedIn
          .filter(({ item }) => candidateIds.has(item.id))
          .map(({ item, delay }) => ({ ...item, delayed_from: delay.from_month })),
      ];
    };
    const income = adjust(forecast.income.items, incomeCandidates);
    const expenses = adjust(forecast.expenses.items, expenseCandidates);
    const incomeTotal = this.sumAmounts(income);
    const expensesTotal = this.sumAmounts(expenses);

    return {
      month: targetMonth,
      income: { total: incomeTotal, items: income },
      expenses: { total: expensesTotal, items: expenses },
      netForecast: incomeTotal + expensesTotal,
    };
  }

  /** Big yearly, quarterly and one-time charges from fromMonth on, largest first (#1015). */
  async getComingUp(
    fromMonth: string,
    months: number = COMING_UP_HORIZON_MONTHS,
  ): Promise<ComingUpItem[]> {
    const forecasts = await Promise.all(
      generateMonths(fromMonth, months).map((month) => this.getEffectiveMonthlyForecast(month)),
    );
    return selectComingUp(forecasts);
  }

  /** Recurring occurrences planned in the month after being delayed into it; each sits beside the month's own (#447). */
  async getDelayedInOccurrences(
    month: string,
  ): Promise<Array<{ item: ForecastItem; delay: ForecastDelay }>> {
    const [allIncome, allExpenses, scenarioItems, planChanges] = await Promise.all([
      this.repository.getIncome(),
      this.repository.getExpenses(),
      this.scenarioService.getActiveScenarioForecastsForMonth(month),
      this.getPlanChanges(),
    ]);
    const candidates = [
      ...[...allIncome, ...allExpenses].filter((item) => !item.scenario_id),
      ...scenarioItems.filter((item) =>
        forecastAppliesToMonth(
          item,
          month,
          item.scenario_start_month,
          item.scenario_end_month,
        ),
      ),
    ];
    return this.getMonthAdjustment(month, planChanges, candidates).delayedIn;
  }

  private async loadMonthAdjustment(
    targetMonth: string,
    accountType: string | undefined,
  ) {
    const [{ forecast, allIncome, allExpenses }, planChanges] =
      await Promise.all([
        this.loadMonthlyForecast(targetMonth, accountType),
        this.getPlanChanges(),
      ]);
    // Scenario forecasts can only move in while their scenario is active.
    const incomeCandidates = [
      ...allIncome.filter((item) => !item.scenario_id),
      ...forecast.income.items,
    ];
    const expenseCandidates = [
      ...allExpenses.filter((item) => !item.scenario_id),
      ...forecast.expenses.items,
    ];
    const adjustment = this.getMonthAdjustment(targetMonth, planChanges, [
      ...incomeCandidates,
      ...expenseCandidates,
    ]);
    return { forecast, incomeCandidates, expenseCandidates, adjustment };
  }

  /** Every delay, cancellation and matched occurrence, as the plan's months count them */
  async getPlanChanges(): Promise<PlanChanges> {
    const [delays, cancellations, pinnedOccurrences] = await Promise.all([
      this.repository.getAllDelays(),
      this.repository.getAllCancellations(),
      this.repository.getPinnedOccurrences(),
    ]);
    return {
      delays,
      cancellations,
      pinned: pinnedKeys(pinnedOccurrences),
    };
  }

  /** Leavers and delayed-in occurrences; a match pins a delayed or cancelled occurrence to its month, and one-time delays moved target_month instead. */
  private getMonthAdjustment(
    month: string,
    { delays, cancellations, pinned }: PlanChanges,
    candidates: ForecastItem[],
  ): {
    excludedIds: Set<number>;
    delayedIn: Array<{ item: ForecastItem; delay: ForecastDelay }>;
  } {
    const recurringById = new Map(
      candidates
        .filter((item) => item.frequency !== "once")
        .map((item) => [item.id, item]),
    );
    const excludedIds = new Set(
      candidates
        .filter(
          (item) =>
            isCancelledInMonth(item, month, cancellations, pinned) ||
            isDelayedAwayFromMonth(item, month, delays, pinned),
        )
        .map((item) => item.id),
    );

    const delayedIn: Array<{ item: ForecastItem; delay: ForecastDelay }> = [];
    delays.forEach((delay) => {
      const item = recurringById.get(delay.forecast_id);
      if (!item || delay.to_month !== month) return;
      if (
        isCancelledInMonth(item, delay.from_month, cancellations) &&
        !pinned.has(delayedInPinKey(delay.forecast_id, delay.from_month, delay.to_month))
      )
        return;
      if (pinned.has(pinKey(delay.forecast_id, delay.from_month))) return;
      delayedIn.push({ item, delay });
    });

    return { excludedIds, delayedIn };
  }

  private sumAmounts(items: ForecastItem[]): number {
    return items.reduce((sum, item) => sum + item.amount, 0);
  }

  /** Get all forecast items */
  /** Average and latest of each forecast's last matched actuals; forecasts with none are left out */
  async getRecentActuals(forecastIds: number[]): Promise<Map<number, RecentActuals>> {
    const rows = await this.repository.getRecentMatchedAmounts(forecastIds, RECENT_ACTUALS_WINDOW);
    const amountsById = new Map<number, number[]>();
    for (const { forecast_id, amount } of rows) {
      amountsById.set(forecast_id, [...(amountsById.get(forecast_id) ?? []), amount]);
    }
    const result = new Map<number, RecentActuals>();
    for (const [id, amounts] of amountsById) {
      const average = amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length;
      result.set(id, { count: amounts.length, average: Math.round(average * 100) / 100, last: amounts[0] });
    }
    return result;
  }

  // Unlinked look-alike charges can date first seen before the first link; one matched to another forecast cannot.
  async getChargeHistory(forecastId: number, pastCharges: { id?: number; date: string }[] = []): Promise<ChargeHistory> {
    const pastIds = pastCharges.map((charge) => charge.id).filter((id): id is number => id !== undefined);
    const [recent, firstMatched, matchedElsewhere] = await Promise.all([
      this.repository.getRecentMatchedCharges(forecastId, RECENT_ACTUALS_WINDOW),
      this.repository.getFirstMatchedDate(forecastId),
      this.repository.getTransactionIdsMatchedElsewhere(forecastId, pastIds),
    ]);
    const ownPast = pastCharges.filter((charge) => charge.id === undefined || !matchedElsewhere.has(charge.id));
    const seen = [firstMatched, ...ownPast.map((charge) => charge.date)].filter((date): date is string => Boolean(date));
    const total = recent.reduce((sum, charge) => sum + charge.amount, 0);
    return {
      firstSeen: seen.length ? seen.sort()[0] : null,
      lastCharge: recent.length ? { date: recent[0].date, amount: recent[0].amount } : null,
      average: recent.length ? Math.round((total / recent.length) * 100) / 100 : null,
      averageCount: recent.length,
    };
  }

  async getAllForecastItems(): Promise<ForecastItem[]> {
    return await this.repository.getAll();
  }

  async getAllCancellations(): Promise<ForecastCancellation[]> {
    return await this.repository.getAllCancellations();
  }

  /** Get forecast items that qualify as expenses by category classification */
  async getExpenseForecastItems(): Promise<ForecastItem[]> {
    return await this.repository.getExpenses();
  }

  /** Get a specific forecast item */
  async getForecastItem(id: number): Promise<ForecastItem | null> {
    return await this.repository.getById(id);
  }

  /** Create a new forecast item */
  async createForecastItem(input: ForecastInput): Promise<ForecastItem> {
    const repeat = await this.validateForecastInput(input);
    const cardAccountId = await this.newItemCard(input);
    return await this.repository.create(
      input.category,
      input.amount,
      repeat.frequency,
      input.notes,
      input.target_month,
      input.scenario_id,
      input.forecast_type,
      input.account_type,
      input.end_month,
      repeat.interval_months,
      input.title,
      cardAccountId,
    );
  }

  /** Creates every item or, when one fails, none (#1039) */
  async createForecastItems(inputs: ForecastInput[]): Promise<ForecastItem[]> {
    const resolved: ForecastInput[] = [];
    for (const input of inputs) {
      const repeat = await this.validateForecastInput(input);
      resolved.push({ ...input, frequency: repeat.frequency, interval_months: repeat.interval_months, card_account_id: await this.newItemCard(input) });
    }
    return await this.repository.createMany(resolved);
  }

  /** Deletes these forecast items together; how many existed */
  async deleteForecastItems(ids: number[]): Promise<number> {
    return await this.repository.deleteMany(ids);
  }

  /** Update an existing forecast item */
  async updateForecastItem(id: number, input: ForecastInput): Promise<ForecastItem | null> {
    const repeat = await this.validateForecastInput(input, id);
    const cardAccountId = await this.cardAccountFor(input);
    return await this.repository.update(
      id,
      input.category,
      input.amount,
      repeat.frequency,
      input.notes,
      input.target_month,
      input.scenario_id,
      input.forecast_type,
      input.account_type,
      input.end_month,
      repeat.interval_months,
      input.title,
      cardAccountId,
      cardChoiceUpdate(input, cardAccountId),
    );
  }

  // excludeId lets an update keep its own category forecast's month.
  private async validateForecastInput(input: ForecastInput, excludeId?: number) {
    const { category, target_month, forecast_type, account_type, end_month } = input;
    const repeat = resolveRepeat(input.frequency, input.interval_months, target_month);

    if (repeat.frequency === "once" && !target_month) {
      throw new ValidationError("target_month is required for one-time forecast items");
    }
    if (repeat.frequency === "yearly" && !target_month) {
      throw new ValidationError(
        "target_month is required for yearly forecast items to specify which month they occur",
      );
    }
    if (forecast_type && !["transaction", "category"].includes(forecast_type)) {
      throw new ValidationError("Invalid forecast_type. Must be 'transaction' or 'category'");
    }
    if (account_type && !isAccountType(account_type)) {
      throw new ValidationError("Invalid account_type. Must be 'cash', 'credit', or 'investment'");
    }
    if (forecast_type === "category") {
      const effectiveMonth = target_month || getCurrentMonth();
      const existing = await this.repository.getCategoryForecast(category, effectiveMonth);
      if (existing && existing.id !== excludeId) {
        throw new ValidationError(
          `A category forecast already exists for ${category} in ${effectiveMonth}. Only one category forecast per category per month is allowed.`,
        );
      }
    }
    if (end_month && target_month && end_month < target_month) {
      throw new ValidationError("End month must be on or after the start month");
    }
    return repeat;
  }

  // A new item with no card it can keep is left to its words (#2731).
  private async newItemCard(input: ForecastInput): Promise<number | null | undefined> {
    const card = await this.cardAccountFor(input);
    return isCardChoice(input, card) ? card : undefined;
  }

  // Only cash going out pays a card, and only a card is paid; undefined keeps the stored one (#1908).
  private async cardAccountFor(input: ForecastInput): Promise<number | null | undefined> {
    if (!paysCards(input)) return null;
    const id = input.card_account_id;
    if (id === undefined || id === null) return id;
    const account = await this.accountService.getAccountById(id);
    if (!account || accountTypeOf(account.account_type) !== AccountType.CREDIT) return null;
    // A loan is paid by its planned payment, never as a card (#2149, #2752)
    return (await this.loanRepository?.isLoan(id)) ? null : id;
  }

  /** Change a forecast's category: for every month, or for one month by skipping it and planning a one-time copy */
  async changeForecastCategory(
    id: number,
    category: string,
    scope: CategoryChangeScope = "series",
    month?: string,
  ): Promise<ForecastItem> {
    if (!category.trim()) throw new ValidationError("Category is required");
    if (scope !== "series" && scope !== "occurrence") {
      throw new ValidationError("Scope must be 'series' or 'occurrence'");
    }
    const forecast = await this.repository.getById(id);
    if (!forecast) throw new NotFoundError("Forecast item", id);
    if (forecast.forecast_type === "category") {
      throw new ValidationError("A category budget is edited as a budget, not recategorized");
    }
    if (scope === "series" || forecast.frequency === "once") {
      return (await this.repository.updateCategory(id, category.trim()))!;
    }
    if (!isValidMonth(month)) {
      throw new ValidationError("A single-month change needs the month, as YYYY-MM");
    }
    if (await this.repository.isCancelledForMonth(id, month)) {
      throw new ValidationError(`Forecast is already cancelled for ${month}`);
    }
    const copy = await this.repository.create(
      category.trim(),
      forecast.amount,
      "once",
      forecast.notes ?? undefined,
      month,
      forecast.scenario_id ?? undefined,
      forecast.forecast_type,
      forecast.account_type,
      undefined,
      undefined,
      forecast.title,
      cardLinkOf(forecast),
    );
    try {
      await this.cancelForecast(id, month, false, `Moved to ${category.trim()} for ${month}`);
    } catch (err) {
      await this.repository.delete(copy.id);
      throw err;
    }
    return copy;
  }

  /** Change from (#2463): a new amount from the month on; months before it go to a history line that keeps the old amount */
  async changeAmountFrom(id: number, month: string, amount: number): Promise<AmountChange> {
    const item = await this.requireRepeatingLine(id, month);
    if (!Number.isFinite(amount)) throw new ValidationError("Amount must be a valid number");
    if (item.target_month && item.target_month >= month) {
      await this.repository.updateAmountAndStart(id, amount, item.target_month);
      return { item: (await this.repository.getById(id))!, historyId: null, previousAmount: item.amount };
    }
    if (await this.repository.hasSavingsGoal(id)) {
      throw new ConflictError("A savings goal counts its progress on this line; change it under Savings goals");
    }
    const start = await this.firstRunningMonth(item, month);
    const historyId = await this.repository.inTransaction(async () => {
      const history = await this.repository.create(
        item.category,
        item.amount,
        item.frequency,
        item.notes ?? undefined,
        item.target_month ?? undefined,
        item.scenario_id ?? undefined,
        item.forecast_type,
        item.account_type,
        addMonths(month, -1),
        item.interval_months,
        item.title,
        cardLinkOf(item),
      );
      await this.repository.updateAmountAndStart(id, amount, start);
      await this.repository.moveMonthRows(id, history.id, month);
      await this.repository.copyLabels(id, history.id);
      return history.id;
    });
    return { item: (await this.repository.getById(id))!, historyId, previousAmount: item.amount };
  }

  /** Undo of Change from: the history line's months and amount back on the line */
  async undoChangeAmountFrom(id: number, change: Pick<AmountChange, "historyId" | "previousAmount">): Promise<ForecastItem> {
    const item = await this.repository.getById(id);
    if (!item) throw new NotFoundError("Plan item", id);
    if (change.historyId === null) {
      if (!Number.isFinite(change.previousAmount)) throw new ValidationError("Amount must be a valid number");
      await this.repository.updateAmountAndStart(id, change.previousAmount, item.target_month ?? null);
      return (await this.repository.getById(id))!;
    }
    const history = await this.repository.getById(change.historyId);
    if (!history || !isSplitFrom(history, item)) throw new ConflictError("This change can no longer be undone");
    await this.repository.inTransaction(async () => {
      await this.repository.updateAmountAndStart(id, history.amount, history.target_month ?? null);
      await this.repository.moveMonthRows(history.id, id, ALL_MONTHS);
      await this.repository.delete(history.id);
    });
    return (await this.repository.getById(id))!;
  }

  /** End after (#2463), and its Undo: the line's last month, or none */
  async setEndMonth(id: number, endMonth: string | null): Promise<{ item: ForecastItem; previous: string | null }> {
    if (endMonth !== null && !isValidMonth(endMonth)) throw new ValidationError("Invalid month format. Expected YYYY-MM");
    const item = await this.repository.getById(id);
    if (!item) throw new NotFoundError("Plan item", id);
    if (item.frequency === "once") throw new ValidationError("A one-time plan item has no end month");
    if (endMonth && item.target_month && endMonth < item.target_month) {
      throw new ValidationError(`This plan item can't end before it starts in ${item.target_month}`);
    }
    await this.repository.updateEndMonth(id, endMonth);
    return { item: (await this.repository.getById(id))!, previous: item.end_month ?? null };
  }

  private async requireRepeatingLine(id: number, month: string): Promise<ForecastItem> {
    if (!isValidMonth(month)) throw new ValidationError("Invalid month format. Expected YYYY-MM");
    const item = await this.repository.getById(id);
    if (!item) throw new NotFoundError("Plan item", id);
    if (item.frequency === "once") throw new ValidationError("A one-time plan item changes in its own form");
    if (item.scenario_id) throw new ValidationError("A what-if line changes on What-if");
    return item;
  }

  // The line's first month at or after `month`, on its own cadence; refused once it has ended.
  private async firstRunningMonth(item: ForecastItem, month: string): Promise<string> {
    const cancellations = await this.repository.getCancellationsByForecast(item.id);
    const endedFor = cancellations.some((c) => c.is_permanent && c.cancelled_month <= month);
    const start = [...Array(MAX_INTERVAL_MONTHS).keys()].map((offset) => addMonths(month, offset)).find((m) => itemOccursInMonth(item, m));
    if (endedFor || !start) throw new ValidationError("This plan item has ended; add a new one instead");
    return start;
  }

  /** Delete a forecast item */
  async deleteForecastItem(id: number): Promise<boolean> {
    return await this.repository.delete(id);
  }

  /** Link a forecast item to a scenario */
  async linkForecastToScenario(
    forecastId: number,
    scenarioId: number,
  ): Promise<ForecastItem | null> {
    // Verify the scenario exists
    const scenario =
      await this.scenarioService["repository"].getScenarioById(scenarioId);
    if (!scenario) {
      throw new AppError(
        404,
        `Scenario with id ${scenarioId} does not exist`,
        "NOT_FOUND",
      );
    }

    return await this.repository.linkToScenario(forecastId, scenarioId);
  }

  /** Unlink a forecast item from its scenario */
  async unlinkForecastFromScenario(
    forecastId: number,
  ): Promise<ForecastItem | null> {
    return await this.repository.unlinkFromScenario(forecastId);
  }

  /** Get all forecast items linked to a specific scenario */
  async getForecastsByScenario(scenarioId: number): Promise<ForecastItem[]> {
    return await this.repository.getByScenario(scenarioId);
  }

  /** Get all forecast items that are not linked to any scenario */
  async getUnlinkedForecasts(): Promise<ForecastItem[]> {
    return await this.repository.getUnlinked();
  }

  /** Get summary statistics */
  async getSummary(): Promise<{
    totalIncome: number;
    totalExpenses: number;
    netForecast: number;
    itemCount: number;
  }> {
    const [totalIncome, totalExpenses, allItems] = await Promise.all([
      this.repository.getTotalIncome(),
      this.repository.getTotalExpenses(),
      this.repository.getAll(),
    ]);

    return {
      totalIncome,
      totalExpenses,
      netForecast: totalIncome + totalExpenses,
      itemCount: allItems.length,
    };
  }

  /** Get forecast projection for multiple months showing category details and projected account balances */
  async getForecastProjection(
    monthsAhead: number = 6,
    startMonth?: string,
    includeScenarios: boolean = true,
    suppliedAccounts?: AccountWithStats[],
  ): Promise<ForecastProjection> {
    const currentMonth = getCurrentMonth();
    // Balances run from today, so a later start still counts the plan in between.
    if (startMonth && startMonth > currentMonth) {
      const lead = Math.min(monthsBetween(currentMonth, startMonth), MAX_PROJECTION_LEAD_MONTHS);
      const full = await this.getForecastProjection(
        lead + monthsAhead,
        currentMonth,
        includeScenarios,
        suppliedAccounts,
      );
      return trimProjection(full, lead);
    }

    const baseMonth = startMonth || currentMonth;
    const months = generateMonths(baseMonth, monthsAhead);
    const allItems = await this.repository.getAll();

    const categoryMap = new Map<string, CategoryMonthlyForecast>();
    const monthlyNetForecast: { [month: string]: number } = Object.fromEntries(months.map((month) => [month, 0]));
    const categoryOf = (name: string): CategoryMonthlyForecast => {
      if (!categoryMap.has(name)) categoryMap.set(name, { category: name, monthlyAmounts: {} });
      return categoryMap.get(name)!;
    };
    const addTo = (category: CategoryMonthlyForecast, month: string, amount: number) => {
      category.monthlyAmounts[month] = (category.monthlyAmounts[month] ?? 0) + amount;
      monthlyNetForecast[month] += amount;
    };

    const scenarioRepository = this.scenarioService["repository"];
    const scenarioItems = includeScenarios
      ? await scenarioRepository.getActiveScenarioForecastsInRange(
          baseMonth,
          months[months.length - 1],
        )
      : [];
    const planChanges = await this.getPlanChanges();
    const regularItems = allItems.filter((item) => !item.scenario_id);
    const adjustments = new Map(
      months.map((month) => [
        month,
        this.getMonthAdjustment(month, planChanges, [
          ...regularItems,
          ...scenarioItems.filter(
            (item) =>
              item.scenario_start_month <= month &&
              (!item.scenario_end_month || month <= item.scenario_end_month),
          ),
        ]),
      ]),
    );
    const isExcluded = (item: ForecastItem, month: string) =>
      adjustments.get(month)!.excludedIds.has(item.id);

    // Scenario items are added in the scenario pass below.
    for (const item of regularItems) {
      const categoryForecast = categoryOf(item.category);
      const target = item.target_month;
      if (item.frequency === "once") {
        if (target && months.includes(target) && !isExcluded(item, target)) addTo(categoryForecast, target, item.amount);
        continue;
      }
      for (const month of months) {
        if (forecastAppliesToMonth(item, month, baseMonth, null) && !isExcluded(item, month)) {
          addTo(categoryForecast, month, item.amount);
        }
      }
    }

    if (includeScenarios) {
      for (const item of scenarioItems) {
        const categoryForecast = categoryOf(item.category);
        for (const month of months) {
          const applies = forecastAppliesToMonth(item, month, item.scenario_start_month, item.scenario_end_month);
          if (applies && !isExcluded(item, month)) addTo(categoryForecast, month, item.amount);
        }
      }
    }

    for (const month of months) {
      for (const { item } of adjustments.get(month)!.delayedIn) addTo(categoryOf(item.category), month, item.amount);
    }

    // Get accounts with current balances
    const accountsWithStats =
      suppliedAccounts ?? (await this.accountService.getAllAccountsWithStats());

    // Scenario forecasts come only from scenarioItems, which holds active scenarios only
    const allForecasts: ForecastItemWithScenarioDates[] = [
      ...regularItems,
      ...scenarioItems,
    ];

    const { monthlyNetForecastByType, monthlyInvestmentByCategory, itemsByMonth } = this.planNetsByMonth(
      months,
      allForecasts,
      (month) => adjustments.get(month)!.delayedIn.map(({ item }) => item),
      isExcluded,
      baseMonth,
    );
    const { cardPayments, plannedCardPayments } = await this.takeCardPayments(months, itemsByMonth, monthlyNetForecastByType);
    await this.payDownLoans(months, accountsWithStats, allForecasts, monthlyNetForecastByType);

    // Balances only; a type's plan net lives once in monthlyNetForecastByType, never per account (#1782).
    const accountProjections: AccountProjection[] = accountsWithStats.filter((account) => !isClosed(account)).map((account) => ({
      accountId: account.id,
      accountName: account.name,
      accountType: account.account_type,
      currentBalance: accountBalance(account),
    }));

    return {
      months,
      categoryForecasts: Array.from(categoryMap.values()).sort(incomeFirstThenByName),
      accountProjections,
      monthlyNetForecast,
      monthlyNetForecastByType,
      monthlyInvestmentByCategory,
      cardPayments,
      plannedCardPayments,
      leadNet: 0,
    };
  }

  /** The projection plus this month's plan already in today's balances, for sums that run from today (#1388) */
  async getForecastProjectionFromToday(monthsAhead: number, startMonth?: string): Promise<ForecastProjection> {
    const projection = await this.getForecastProjection(monthsAhead, startMonth, true);
    const currentMonth = getCurrentMonth();
    const runsPastToday = projection.months[projection.months.length - 1] >= currentMonth;
    if (!runsPastToday || !this.planAlreadyInToday) return projection;
    const already = await this.planAlreadyInToday(currentMonth);
    return { ...projection, alreadyInToday: already.byType, alreadyInTodayByCategory: already.byCategory };
  }

  // The same plan as the opening cash and Months › Cash, active what-ifs included, so one payment reads one amount (#1865).
  async getProjectedCardPayments(month: string, accounts?: AccountWithStats[], thisMonth: string = getCurrentMonth()): Promise<ProjectedCardPayment[]> {
    if (month < thisMonth) return [];
    const { cardPayments = [] } = await this.getForecastProjection(1, month, true, accounts);
    return cardPayments.filter((payment) => payment.month === month);
  }

  // Each card's first projected payment, the one Credit View describes (#1866).
  async getNextCardPayments(): Promise<ProjectedCardPayment[]> {
    const { cardPayments = [] } = await this.getForecastProjection(NEXT_CARD_PAYMENT_MONTHS, getCurrentMonth(), true);
    return cardPayments.filter((payment, i) => cardPayments.findIndex((p) => p.cardAccountId === payment.cardAccountId) === i);
  }

  // Every card payment over the next months, inferred in date order and planned by hand: a card's page (#2431, #2471).
  async getCardPaymentPlan(): Promise<{ payments: ProjectedCardPayment[]; planned: PlannedCardPayment[] }> {
    const { cardPayments = [], plannedCardPayments = [] } = await this.getForecastProjection(CARD_PAYMENTS_AHEAD_MONTHS, getCurrentMonth(), true);
    return { payments: cardPayments, planned: plannedCardPayments };
  }

  /** The active rule's Savings categories, whose plan outflows move into investments (#1822), and the income ones (#1835) */
  async getSavingsBuckets(): Promise<SavingsBuckets> {
    return (await this.savingsBuckets?.()) ?? NO_SAVINGS_BUCKETS;
  }

  /** Expected net worth at each month end, on the Months › Cash projection (#1170) */
  async getExpectedNetWorth(monthsAhead: number, startMonth?: string): Promise<ExpectedNetWorth> {
    return this.expectedNetWorthOf(await this.getForecastProjectionFromToday(monthsAhead, startMonth));
  }

  /** The same for a projection already loaded from today, as Months › Cash's Projected Totals show it (#1836) */
  async expectedNetWorthOf(projection: ForecastProjection, buckets?: SavingsBuckets): Promise<ExpectedNetWorth> {
    return expectedNetWorthByMonth(projection, buckets ?? (await this.getSavingsBuckets()));
  }

  // Per-type nets, so a cash projection never takes a credit-card plan item (#680).
  private planNetsByMonth(
    months: string[],
    forecasts: ForecastItemWithScenarioDates[],
    delayedInFor: (month: string) => ForecastItem[],
    isExcluded: (item: ForecastItem, month: string) => boolean,
    baseMonth: string,
  ): Pick<ForecastProjection, "monthlyNetForecastByType" | "monthlyInvestmentByCategory"> & {
    itemsByMonth: Map<string, ForecastItem[]>;
  } {
    const monthlyNetForecastByType: { [accountType: string]: { [month: string]: number } } = {};
    const monthlyInvestmentByCategory: { [month: string]: { [category: string]: number } } = {};
    const itemsByMonth = new Map<string, ForecastItem[]>();
    for (const month of months) {
      const items = [...this.itemsInMonth(month, forecasts, isExcluded, baseMonth), ...delayedInFor(month)];
      const { byType, investmentByCategory } = this.netForecastByAccountType(items);
      byType.forEach((amount, accountType) => {
        (monthlyNetForecastByType[accountType] ??= {})[month] = amount;
      });
      monthlyInvestmentByCategory[month] = investmentByCategory;
      itemsByMonth.set(month, items);
    }
    return { monthlyNetForecastByType, monthlyInvestmentByCategory, itemsByMonth };
  }

  private itemsInMonth(
    month: string,
    forecasts: ForecastItemWithScenarioDates[],
    isExcluded: (item: ForecastItem, month: string) => boolean,
    baseMonth: string,
  ): ForecastItem[] {
    return forecasts.filter((item) => {
      const itemStartMonth = item.scenario_start_month || item.target_month || baseMonth;
      const hasNoStart = !item.scenario_start_month && !item.target_month;
      if (item.frequency === "once" && hasNoStart) return false;
      return forecastAppliesToMonth(item, month, itemStartMonth, item.scenario_end_month) && !isExcluded(item, month);
    });
  }

  /** One month's net forecast per account type, and the investment accounts' plan per category */
  private netForecastByAccountType(
    items: ForecastItem[],
  ): { byType: Map<string, number>; investmentByCategory: { [category: string]: number } } {
    const byType = new Map<string, number>();
    const investmentByCategory: { [category: string]: number } = {};
    for (const item of items) {
      const type = accountTypeOf(item.account_type);
      byType.set(type, (byType.get(type) ?? 0) + item.amount);
      if (type === AccountType.INVESTMENT) {
        investmentByCategory[item.category] = (investmentByCategory[item.category] ?? 0) + item.amount;
      }
    }
    return { byType, investmentByCategory };
  }

  // A card payment is a transfer: cash pays it and the card's balance owed drops by as much (#1865).
  private async takeCardPayments(
    months: string[],
    itemsByMonth: Map<string, ForecastItem[]>,
    byType: ForecastProjection["monthlyNetForecastByType"],
  ): Promise<{ cardPayments: ProjectedCardPayment[]; plannedCardPayments: PlannedCardPayment[] }> {
    const today = getCurrentDate();
    const reachesThisMonth = months.length > 0 && months[months.length - 1] >= today.slice(0, 7);
    if (!this.cardPaymentBases || !reachesThisMonth) return { cardPayments: [], plannedCardPayments: [] };
    const { cardNames, bases, cards = [] } = await this.cardPaymentBases(today);
    const paying = (card: CardRef, month: string) => (itemsByMonth.get(month) ?? []).filter((item) => coversCardPayment(item, card, cardNames));
    const plannedCardPayments = cards.flatMap((card) =>
      months.flatMap((month) => {
        const items = paying(card, month);
        const { cardAccountId } = card;
        if (items.length === 0) return [];
        return [{ cardAccountId, month, items: items.map((item) => ({ id: item.id as number, amount: -item.amount })) }];
      }),
    );
    if (bases.length === 0) return { cardPayments: [], plannedCardPayments };
    const nameOf = new Map(bases.map((basis) => [basis.pattern.cardAccountId, basis.pattern.cardName]));
    const payments = projectCardPayments({
      bases,
      today,
      months,
      creditPlanOutflow: (month) => Math.max(0, -(byType[AccountType.CREDIT]?.[month] ?? 0)),
      suppressed: (cardAccountId, month) => paying({ cardAccountId, cardName: nameOf.get(cardAccountId)! }, month).length > 0,
    });
    const cash = (byType[AccountType.CASH] ??= {});
    const credit = (byType[AccountType.CREDIT] ??= {});
    for (const { month, amount } of payments) {
      cash[month] = (cash[month] ?? 0) - amount;
      credit[month] = (credit[month] ?? 0) + amount;
    }
    return { cardPayments: payments, plannedCardPayments };
  }

  // A loan's planned payment already leaves cash; what it owes falls by the payment less interest, from next month as in Years (#2149).
  private async payDownLoans(
    months: string[],
    accounts: AccountWithStats[],
    items: ForecastItem[],
    byType: ForecastProjection["monthlyNetForecastByType"],
  ): Promise<void> {
    const ahead = months.filter((month) => month > getCurrentMonth());
    if (!this.loanInputs || ahead.length === 0) return;
    const loans = await this.loanInputs(accounts, items);
    const credit = (byType[AccountType.CREDIT] ??= {});
    const cash = (byType[AccountType.CASH] ??= {});
    for (const loan of loans) {
      loanMonths(loan, ahead.length).forEach(({ principal, kept }, i) => {
        if (principal !== 0) credit[ahead[i]] = (credit[ahead[i]] ?? 0) + principal;
        if (kept !== 0) cash[ahead[i]] = (cash[ahead[i]] ?? 0) + kept;
      });
    }
  }

  /** Runs several writes as one: all land or none do */
  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    return this.repository.inTransaction(work);
  }

  /** Delay a forecast from one month to another */
  async delayForecast(
    forecastId: number,
    fromMonth: string,
    toMonth: string,
    reason?: string,
    occurrenceMonth: string = fromMonth,
  ): Promise<{ delay: ForecastDelay; forecast: ForecastItem }> {
    // Get the forecast to understand its type
    const forecast = await this.repository.getById(forecastId);
    if (!forecast) {
      throw new NotFoundError("Plan item", forecastId);
    }

    // Validate months
    if (toMonth <= fromMonth) {
      throw new ValidationError("Target month must be after the source month");
    }

    if (occurrenceMonth !== fromMonth) {
      const delayedIn = await this.getDelayInto(forecast, occurrenceMonth, fromMonth);
      const delay = await this.repository.moveDelay(delayedIn.id, toMonth, reason || delayedIn.reason);
      if (!delay) throw new NotFoundError("Delay", delayedIn.id);
      return { delay, forecast };
    }

    // Check if already delayed from this month
    const existingDelay = await this.repository.getDelay(forecastId, fromMonth);
    if (existingDelay) {
      throw new ConflictError(
        `Forecast ${forecastId} is already delayed from ${fromMonth}`,
      );
    }

    const scenario = forecast.scenario_id
      ? await this.scenarioService.getScenarioById(forecast.scenario_id)
      : null;
    const occursInFromMonth = scenario
      ? forecastAppliesToMonth(
          forecast,
          fromMonth,
          scenario.start_month,
          scenario.end_month,
        )
      : itemOccursInMonth(forecast, fromMonth);
    if (!occursInFromMonth) {
      throw new ValidationError(
        `Forecast ${forecastId} does not occur in ${fromMonth}`,
      );
    }
    // A cancelled occurrence is dropped from delayedIn, so a delay would store an orphan row
    if (await this.repository.isCancelledForMonth(forecastId, fromMonth)) {
      throw new ValidationError(
        `Forecast ${forecastId} is cancelled in ${fromMonth}`,
      );
    }

    // Moving target_month past end_month would hide the forecast from every month
    if (
      forecast.frequency === "once" &&
      forecast.end_month &&
      toMonth > forecast.end_month
    ) {
      throw new ValidationError(
        `Cannot delay forecast ${forecastId} past its end month ${forecast.end_month}`,
      );
    }

    // For one-time forecasts, update the target_month directly
    if (forecast.frequency === "once") {
      return this.repository.inTransaction(async () => {
        const delay = await this.repository.createDelay(forecastId, fromMonth, toMonth, reason);
        const updatedForecast = await this.repository.update(
          forecastId,
          forecast.category,
          forecast.amount,
          forecast.frequency,
          forecast.notes,
          toMonth,
          forecast.scenario_id,
          forecast.forecast_type,
          forecast.account_type,
          forecast.end_month,
        );
        return { delay, forecast: updatedForecast! };
      });
    }

    // For recurring forecasts, just create the delay record
    const delay = await this.repository.createDelay(
      forecastId,
      fromMonth,
      toMonth,
      reason,
    );

    return { delay, forecast };
  }

  /** Get all delays from a specific month */
  async getDelaysFromMonth(month: string): Promise<ForecastDelay[]> {
    return await this.repository.getDelaysFromMonth(month);
  }

  /** Get all delays to a specific month */
  async getDelaysToMonth(month: string): Promise<ForecastDelay[]> {
    return await this.repository.getDelaysToMonth(month);
  }

  /** Check if a forecast is delayed from a specific month */
  async isForecastDelayedFromMonth(
    forecastId: number,
    month: string,
  ): Promise<boolean> {
    return await this.repository.isDelayedFromMonth(forecastId, month);
  }

  /** Get delay details for a forecast from a specific month */
  async getForecastDelay(
    forecastId: number,
    fromMonth: string,
  ): Promise<ForecastDelay | null> {
    return await this.repository.getDelay(forecastId, fromMonth);
  }

  /** Cancel a delay; a one-time forecast moves back to its original month */
  async cancelDelay(delayId: number): Promise<boolean> {
    const delay = await this.repository.getDelayById(delayId);
    const deleted = await this.repository.deleteDelay(delayId);
    if (delay) await this.restoreOneTimeForecast(delay);
    return deleted;
  }

  private async restoreOneTimeForecast(delay: ForecastDelay): Promise<void> {
    const forecast = await this.repository.getById(delay.forecast_id);
    if (
      !forecast ||
      forecast.frequency !== "once" ||
      forecast.target_month !== delay.to_month
    ) {
      return;
    }
    await this.repository.update(
      forecast.id,
      forecast.category,
      forecast.amount,
      forecast.frequency,
      stripLegacyDelayNote(forecast.notes),
      delay.from_month,
      forecast.scenario_id,
      forecast.forecast_type,
      forecast.account_type,
      forecast.end_month,
    );
  }

  /** The delay that put an occurrence into a month: a delayed-in row's actions act on it alone (#1006) */
  private async getDelayInto(
    forecast: ForecastItem,
    occurrenceMonth: string,
    month: string,
  ): Promise<ForecastDelay> {
    // A one-time delay moved target_month, so the forecast's own row is that occurrence.
    const delay =
      forecast.frequency === "once"
        ? null
        : await this.repository.getDelay(forecast.id, occurrenceMonth);
    if (!delay || delay.to_month !== month) {
      throw new ValidationError(
        `Forecast ${forecast.id}'s ${occurrenceMonth} occurrence is not delayed into ${month}`,
      );
    }
    return delay;
  }

  /** Cancel a forecast for a specific month or permanently */
  async cancelForecast(
    forecastId: number,
    month: string,
    isPermanent: boolean,
    reason?: string,
    occurrenceMonth: string = month,
  ): Promise<ForecastCancellation> {
    // Validate forecast exists
    const forecast = await this.repository.getById(forecastId);
    if (!forecast) {
      throw new NotFoundError("Plan item", forecastId);
    }

    // Validate month format
    if (!isValidMonth(month)) {
      throw new ValidationError("Invalid month format. Expected YYYY-MM");
    }

    if (occurrenceMonth !== month) {
      if (isPermanent) {
        throw new ValidationError(
          "A delayed-in occurrence is cancelled on its own; end the forecast from its own row",
        );
      }
      await this.getDelayInto(forecast, occurrenceMonth, month);
    }

    // Keyed by the month the occurrence was due, so a delayed-in one is skipped alone.
    const existingCancellation = await this.repository.getCancellation(
      forecastId,
      occurrenceMonth,
    );
    if (existingCancellation) {
      throw new ValidationError(
        `Forecast is already cancelled for ${occurrenceMonth}${existingCancellation.is_permanent ? " (permanent)" : ""}`,
      );
    }

    const cancellation = await this.repository.createCancellation(
      forecastId,
      occurrenceMonth,
      isPermanent,
      reason,
    );

    return cancellation;
  }

  /** Get all cancellations for a specific forecast */
  async getCancellationsByForecast(
    forecastId: number,
  ): Promise<ForecastCancellation[]> {
    return await this.repository.getCancellationsByForecast(forecastId);
  }

  /** Get all cancellations affecting a specific month */
  async getCancellationsForMonth(
    month: string,
  ): Promise<ForecastCancellation[]> {
    return await this.repository.getCancellationsForMonth(month);
  }

  /** Check if a forecast is cancelled for a specific month */
  async isForecastCancelledForMonth(
    forecastId: number,
    month: string,
  ): Promise<boolean> {
    return await this.repository.isCancelledForMonth(forecastId, month);
  }

  /** Remove a cancellation (allows forecast to appear again) */
  async removeCancellation(cancellationId: number): Promise<boolean> {
    return await this.repository.deleteCancellation(cancellationId);
  }

}

function planTotal(category: CategoryMonthlyForecast): number {
  return Object.values(category.monthlyAmounts).reduce((sum, amount) => sum + amount, 0);
}

function incomeFirstThenByName(a: CategoryMonthlyForecast, b: CategoryMonthlyForecast): number {
  const aTotal = planTotal(a);
  const bTotal = planTotal(b);
  if (aTotal > 0 && bTotal < 0) return -1;
  if (aTotal < 0 && bTotal > 0) return 1;
  return a.category.localeCompare(b.category);
}

function trimProjection(full: ForecastProjection, lead: number): ForecastProjection {
  const months = full.months.slice(lead);
  const pick = (values: { [month: string]: number }) =>
    Object.fromEntries(months.map((month) => [month, values[month] ?? 0]));
  return {
    months,
    monthlyNetForecast: pick(full.monthlyNetForecast),
    monthlyNetForecastByType: Object.fromEntries(
      Object.entries(full.monthlyNetForecastByType).map(([accountType, values]) => [
        accountType,
        pick(values),
      ]),
    ),
    categoryForecasts: full.categoryForecasts
      .map((category) => ({ ...category, monthlyAmounts: pick(category.monthlyAmounts) }))
      .filter((category) => Object.values(category.monthlyAmounts).some((amount) => amount !== 0)),
    monthlyInvestmentByCategory: Object.fromEntries(
      months.map((month) => [month, full.monthlyInvestmentByCategory?.[month] ?? {}]),
    ),
    accountProjections: full.accountProjections,
    leadNet: full.months
      .slice(0, lead)
      .reduce((sum, month) => sum + (full.monthlyNetForecast[month] ?? 0), 0),
    leadNetByType: Object.fromEntries(
      Object.entries(full.monthlyNetForecastByType).map(([accountType, values]) => [
        accountType,
        full.months.slice(0, lead).reduce((sum, month) => sum + (values[month] ?? 0), 0),
      ]),
    ),
    leadPlans: full.months.slice(0, lead).map((month) => categoryPlanOf(full, month)),
    cardPayments: (full.cardPayments ?? []).filter((payment) => months.includes(payment.month)),
  };
}
