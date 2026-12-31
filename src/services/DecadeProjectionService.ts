import { ProjectionSettingsRepository } from "../repositories/ProjectionSettingsRepository";
import { ForecastService } from "./ForecastService";
import { AccountService } from "./AccountService";
import { ScenarioService } from "./ScenarioService";
import {
  ProjectionSettings,
  ProjectionSettingsMap,
  YearlyProjection,
  DecadeProjection,
  ScenarioOverlay,
  AnnualBaseline,
  BaselineItem,
  SavingsWhatIf,
  YearCharges,
  YearChargesMonth,
  YearFlows,
} from "../models/ProjectionSettings";
import { planWindow, type Scenario } from "../models/Scenario";
import { getCurrentMonth } from "../utils/dateUtils";
import {
  forecastAppliesToMonth,
  occurrencesInYear,
  occurrencesPerYear,
  planItemRange,
  planOccurrencesInMonth,
  type PlanChanges,
} from "../utils/forecastApplicability";
import { savingsSplit, savingsSplitAdded, savingsSplitsByMonth, type ExpectedNetWorthMonth, type SavingsSplit } from "./expectedNetWorth";
import type { CategoryPlan, ForecastItem, SavingsBuckets } from "../models/Forecast";
import { AccountType, AccountWithStats, accountTypeOf } from "../models/Account";
import type { LoanPath } from "../models/Loan";
import type { LoanService } from "./LoanService";
import { projectLoan } from "./loanAmortization";
import { roundMoney } from "../utils/moneyUtils";
import { incomeGrowth, spendingGrowth } from "./projectionGrowth";
import { growthDefaultsOf, type AccountLedger } from "../models/AccountGrowth";
import type { OwnedAssetService } from "./OwnedAssetService";
import { ownedTotal } from "./ownedAssets";
import { ownedGroupPathsOf, ownedTotalsByYear } from "./ownedGrowth";
import { ownedRateDefaultsOf } from "../models/OwnedAsset";
import { buildLedger, growYear, landInto, startBalances, totalsOf } from "./accountGrowth";

const MONTHS_PER_YEAR = 12;

export interface DecadeProjectionOptions {
  // The household's month (#2465); the process clock when left out.
  currentMonth?: string;
  // What-ifs to add to the plan together, as one more overlay.
  combine?: number[];
  // The current year's money in and spent, actuals to date plus the plan still to come (#2482); the annual baseline when left out.
  currentYearFlows?: { income: number; spending: number };
}

interface PlanLines {
  items: ForecastItem[];
  scenarios: Map<number, Scenario>;
  savingsBuckets: SavingsBuckets;
}

// Every plan line, one-time items too, and the delays and cancellations that move them (#2332).
interface EveryCharge extends PlanLines {
  changes: PlanChanges;
}

interface OverlayBase {
  currentYear: number;
  yearsAhead: number;
  settings: ProjectionSettingsMap;
  ledger: AccountLedger;
  balances: { accounts: number[]; cards: number; loans: LoanTotals; owned: number[] };
  flows: YearFlows[];
  plans: CategoryPlan[];
}

interface OverlayPath {
  scenarioIds: number[];
  names: string[];
  yearlyNetWorth: Record<number, number>;
}

// One projected year: each account grows at its own rate (#2580), then grown income less inflated spending lands in cash and planned Savings moves from cash into investments.
function stepYear(start: number[], ledger: AccountLedger, settings: ProjectionSettingsMap, flows: YearFlows, yearIndex: number) {
  const grown = growYear(start, ledger);
  const adjustedSpending = flows.spending * spendingGrowth(settings, yearIndex);
  const adjustedIncome = flows.income * incomeGrowth(settings, yearIndex);
  return {
    balances: landInto(grown.balances, ledger, { cash: adjustedIncome - adjustedSpending - flows.savings, investment: flows.savings + flows.inflow }),
    growth: grown.growth,
    investmentGrowth: grown.investmentGrowth,
    savingsInterest: grown.cashGrowth,
    adjustedSpending,
    adjustedIncome,
  };
}

const NOTHING: { cash: number; investment: number } = { cash: 0, investment: 0 };

function sumOf(balances: number[]): number {
  return balances.reduce((sum, balance) => sum + balance, 0);
}

// A Savings leg the plan books on the investment account is part of the move, not income (#1835).
function flowsOf(
  baseline: Pick<AnnualBaseline, "annualIncome" | "annualExpenses" | "annualSavings" | "annualSavingsLeg" | "annualSavingsKept" | "annualInvestmentInflow">,
): YearFlows {
  return {
    income: baseline.annualIncome - baseline.annualSavingsLeg - baseline.annualSavingsKept - baseline.annualInvestmentInflow,
    spending: baseline.annualExpenses - baseline.annualSavings - baseline.annualSavingsKept,
    savings: baseline.annualSavings,
    inflow: baseline.annualInvestmentInflow,
  };
}

// All loans together by year index: what they owe at year end and the payments paid-off loans no longer take.
interface LoanTotals {
  balance: number[];
  cashBack: number[];
}

function loanTotalsOf(paths: LoanPath[], yearsAhead: number): LoanTotals {
  const sumAt = (pick: (path: LoanPath) => number[]) =>
    Array.from({ length: yearsAhead + 1 }, (_, i) => roundMoney(paths.reduce((sum, path) => sum + pick(path)[i], 0)));
  return { balance: sumAt((path) => path.yearEnd), cashBack: sumAt((path) => path.cashBack) };
}

function endNetWorthAt(projection: DecadeProjection, flowsAt: (yearIndex: number) => YearFlows): number {
  const [first] = projection.projections;
  const lastIndex = projection.projections.length - 1;
  const loans = loanTotalsOf(projection.loans, lastIndex);
  const ledger = projection.accountLedger;
  let balances = [...first.accountBalances];
  for (let i = 1; i <= lastIndex; i++) {
    const step = stepYear(balances, ledger, projection.settings, flowsAt(i), i);
    balances = landInto(step.balances, ledger, { ...NOTHING, cash: loans.cashBack[i] });
  }
  return sumOf(balances) + projection.cardBalance + loans.balance[lastIndex] + projection.projections[lastIndex].ownedValue;
}

type AnnualPlanLine = { category: string; account_type?: string | null; annualAmount: number };

function annualByCategory(items: AnnualPlanLine[]): CategoryPlan {
  const plan: CategoryPlan = { all: {}, investment: {} };
  const add = (byCategory: { [category: string]: number }, item: AnnualPlanLine) => {
    byCategory[item.category] = (byCategory[item.category] ?? 0) + item.annualAmount;
  };
  for (const item of items) {
    add(plan.all, item);
    if (accountTypeOf(item.account_type) === AccountType.INVESTMENT) add(plan.investment, item);
  }
  return plan;
}

function baselineOf(items: BaselineItem[], split: SavingsSplit): AnnualBaseline {
  const income = items.filter((item) => item.annualAmount > 0);
  const expenses = items.filter((item) => item.annualAmount < 0);
  const sum = (list: BaselineItem[]) => list.reduce((total, item) => total + item.annualAmount, 0);
  const { moved, paired, kept, loose } = split;
  return {
    income,
    expenses,
    annualIncome: sum(income),
    annualExpenses: Math.abs(sum(expenses)),
    annualSavings: moved + paired,
    annualSavingsLeg: paired,
    annualSavingsKept: kept,
    annualInvestmentInflow: loose,
  };
}

function monthsOf(year: number): string[] {
  return Array.from({ length: MONTHS_PER_YEAR }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

function rangeOf(item: ForecastItem, scenarios: Map<number, Scenario>) {
  const scenario = item.scenario_id ? scenarios.get(item.scenario_id) : undefined;
  const window = scenario ? planWindow(scenario) : undefined;
  return planItemRange({ ...item, scenario_start_month: window?.start, scenario_end_month: window?.end });
}

function appliesInMonth(item: ForecastItem, month: string, scenarios: Map<number, Scenario>): boolean {
  const range = rangeOf(item, scenarios);
  return forecastAppliesToMonth(item, month, range.startMonth, range.endMonth);
}

// A marked loan's payment runs on: the loan's payoff hands it back as cashBack, so its own end month would count it twice.
function annualAmountIn(item: ForecastItem, year: number, scenarios: Map<number, Scenario>, loanPaymentIds: Set<number>): number {
  if (loanPaymentIds.has(item.id)) return item.amount * occurrencesPerYear(item);
  const range = rangeOf(item, scenarios);
  return item.amount * occurrencesInYear(item, year, range.startMonth, range.endMonth);
}

function splitBaselineOf(items: BaselineItem[], savingsBuckets: SavingsBuckets): AnnualBaseline {
  return baselineOf(items, savingsSplit(annualByCategory(items), savingsBuckets));
}

function asMonthLines(items: ForecastItem[]): BaselineItem[] {
  return items.map((item) => ({ ...item, annualAmount: item.amount }));
}

function occurrencesIn(plan: EveryCharge, item: ForecastItem, month: string): number {
  const range = rangeOf(item, plan.scenarios);
  return planOccurrencesInMonth(item, month, range.startMonth, range.endMonth, plan.changes);
}

// Each charge as often as it lands in the month, by the one rule the plan ratio counts with (#2332).
function chargesInMonth(plan: EveryCharge, month: string): ForecastItem[] {
  return plan.items.flatMap((item) => {
    const occurrences = occurrencesIn(plan, item, month);
    return occurrences > 0 ? [{ ...item, amount: item.amount * occurrences }] : [];
  });
}

// One month's charges read as the baseline reads a year, so Savings-bucket items count as saved, not spent.
function monthFlows(items: ForecastItem[], split: SavingsSplit): Omit<YearChargesMonth, "month"> {
  const flows = flowsOf(baselineOf(asMonthLines(items), split));
  return {
    income: roundMoney(flows.income),
    spending: roundMoney(flows.spending),
    saved: roundMoney(flows.income - flows.spending),
  };
}

// A year's months, Savings legs paired in order with what a month leaves unpaired carried on, as the year's baseline pairs them (#2333).
function flowsOfYear(year: number, plan: EveryCharge): YearChargesMonth[] {
  const months = monthsOf(year);
  const charges = months.map((month) => chargesInMonth(plan, month));
  const splits = savingsSplitsByMonth(charges.map((items) => annualByCategory(asMonthLines(items))), plan.savingsBuckets);
  return months.map((month, i) => ({ month, ...monthFlows(charges[i], splits[i]) }));
}

// The current year's row counts the year's own money in and spent when the caller has them (#2482).
function currentYearRow(planned: YearFlows, flows: DecadeProjectionOptions["currentYearFlows"]): Pick<YearFlows, "income" | "spending"> {
  return flows ?? planned;
}

function relationOf(todayShare: number, standardShare: number): SavingsWhatIf["relation"] {
  const today = Math.round(todayShare);
  const standard = Math.round(standardShare);
  if (today === standard) return "at";
  return today > standard ? "above" : "below";
}

/** Decade-scale net worth projections from the plan's annual baseline and growth assumptions */
export class DecadeProjectionService {
  private settingsRepository: ProjectionSettingsRepository;
  private forecastService: ForecastService;
  private accountService: AccountService;
  private scenarioService: ScenarioService;
  private loanService?: LoanService;
  private ownedAssets?: Pick<OwnedAssetService, "list">;

  constructor(
    settingsRepository: ProjectionSettingsRepository,
    forecastService: ForecastService,
    accountService: AccountService,
    scenarioService: ScenarioService,
    loanService?: LoanService,
    ownedAssets?: Pick<OwnedAssetService, "list">,
  ) {
    this.settingsRepository = settingsRepository;
    this.forecastService = forecastService;
    this.accountService = accountService;
    this.scenarioService = scenarioService;
    this.loanService = loanService;
    this.ownedAssets = ownedAssets;
  }

  async hasProjectionInputs(): Promise<boolean> {
    const forecastItems = await this.forecastService.getAllForecastItems();
    if (forecastItems.some((item) => item.frequency !== "once")) return true;
    const balances = await this.accountService.getBalanceTotalsByType();
    return balances.cash !== 0 || balances.investment !== 0 || balances.credit !== 0;
  }

  /** Get projection settings as a key-value map */
  async getProjectionSettings(): Promise<ProjectionSettingsMap> {
    return this.settingsRepository.getSettingsMap();
  }

  /** Get all projection settings with metadata */
  async getAllProjectionSettings(): Promise<ProjectionSettings[]> {
    return this.settingsRepository.getAllSettings();
  }

  /** Update a single projection setting */
  async updateProjectionSetting(key: string, value: number): Promise<void> {
    await this.settingsRepository.updateSetting(key, value);
  }

  /** Reset all settings to defaults */
  async resetProjectionSettings(): Promise<void> {
    await this.settingsRepository.resetToDefaults();
  }

  /** December's expected balances from the monthly forecast, the Home › Where am I headed calculation */
  private async currentYearEnd(currentMonth: string): Promise<ExpectedNetWorthMonth> {
    const monthsLeft = MONTHS_PER_YEAR - Number(currentMonth.slice(5, 7)) + 1;
    const { months } = await this.forecastService.getExpectedNetWorth(monthsLeft, currentMonth);
    return months[months.length - 1];
  }

  /** Each loan the household marked, run over the horizon from today's balance (#1892) */
  private async projectLoans(
    accounts: AccountWithStats[],
    baseline: AnnualBaseline,
    yearsAhead: number,
    currentMonth: string,
  ): Promise<LoanPath[]> {
    if (!this.loanService) return [];
    const inputs = await this.loanService.getProjectionInputs(accounts, [...baseline.income, ...baseline.expenses]);
    return inputs.map((loan) => projectLoan(loan, yearsAhead, currentMonth));
  }

  /** Generate decade-scale net worth projection */
  async getDecadeProjection(
    yearsAhead: 5 | 10 | 20 = 10,
    includeScenarioIds: number[] = [],
    options: DecadeProjectionOptions = {},
  ): Promise<DecadeProjection> {
    const settings = await this.getProjectionSettings();
    const currentMonth = options.currentMonth ?? getCurrentMonth();
    const currentYear = Number(currentMonth.slice(0, 4));

    const [accounts, yearEnd, baseline] = await Promise.all([
      this.accountService.getAllAccountsWithStats(),
      this.currentYearEnd(currentMonth),
      this.annualisedPlan(),
    ]);
    const todayBalances = await this.accountService.getBalanceTotalsByType(accounts);
    const owned = (await this.ownedAssets?.list()) ?? [];
    const ownedValue = ownedTotal(owned);

    const loans = await this.projectLoans(accounts, baseline, yearsAhead, currentMonth);
    const loanTotals = loanTotalsOf(loans, yearsAhead);
    // Each owned thing gains or loses value at its rate while its loan pays down, so equity reads value less owed each year (#2611).
    const { paths: ownedPaths, groups: ownedGroups } = ownedGroupPathsOf(owned, ownedRateDefaultsOf(settings), { currentYear, yearsAhead }, loans);
    const ownedByYear = ownedTotalsByYear(ownedPaths, yearsAhead);
    const yearBaselines = await this.baselinesByYear(currentYear, yearsAhead, loans);
    const baselineIndex = Math.min(1, yearsAhead);
    const { annualIncome, annualExpenses, annualSavings, annualSavingsLeg, annualSavingsKept } = yearBaselines[baselineIndex];
    const yearFlows = yearBaselines.map(flowsOf);
    // December's credit already pays the loans down by their planned payments (#2149), so the cards are what is left of it.
    const cardBalance = roundMoney(yearEnd.credit - loanTotals.balance[0]);

    const years: number[] = [];
    const projections: YearlyProjection[] = [];

    const { ledger, today } = buildLedger(accounts, growthDefaultsOf(settings));
    const yearEndBalances = startBalances(today, ledger, yearEnd);
    let running = yearEndBalances;
    let startNetWorth = roundMoney(todayBalances.total + ownedValue);

    for (let i = 0; i <= yearsAhead; i++) {
      const year = currentYear + i;
      years.push(year);
      const rowFlows = i === 0 ? currentYearRow(yearFlows[0], options.currentYearFlows) : yearFlows[i];
      const step =
        i === 0
          ? { balances: [...running], growth: running.map(() => 0), investmentGrowth: 0, savingsInterest: 0, adjustedSpending: rowFlows.spending, adjustedIncome: rowFlows.income }
          : stepYear(running, ledger, settings, yearFlows[i], i);
      running = landInto(step.balances, ledger, { ...NOTHING, cash: loanTotals.cashBack[i] });
      const kinds = totalsOf(running, ledger);
      const loanBalance = loanTotals.balance[i];
      const endNetWorth = kinds.cash + kinds.investment + cardBalance + loanBalance + ownedByYear[i];

      projections.push({
        year,
        startNetWorth,
        endNetWorth,
        cashBalance: kinds.cash,
        investmentBalance: kinds.investment,
        creditBalance: cardBalance,
        loanBalance,
        ownedValue: ownedByYear[i],
        annualIncome: step.adjustedIncome,
        annualExpenses: step.adjustedSpending,
        investmentGrowth: step.investmentGrowth,
        savingsInterest: step.savingsInterest,
        inflationAdjustment: step.adjustedSpending - rowFlows.spending,
        accountBalances: [...running],
        accountGrowth: step.growth,
      });
      startNetWorth = endNetWorth;
    }

    const overlayBase: OverlayBase = {
      currentYear,
      yearsAhead,
      settings,
      ledger,
      balances: { accounts: yearEndBalances, cards: cardBalance, loans: loanTotals, owned: ownedByYear },
      flows: yearFlows,
      plans: yearBaselines.map((year) => annualByCategory([...year.income, ...year.expenses])),
    };
    const scenarioOverlays: ScenarioOverlay[] = [];
    for (const scenarioId of includeScenarioIds) {
      const overlay = await this.overlayOf([scenarioId], overlayBase);
      if (overlay) scenarioOverlays.push({ scenarioId, scenarioName: overlay.names[0], yearlyNetWorth: overlay.yearlyNetWorth });
    }
    const combined = options.combine ? await this.overlayOf([...new Set(options.combine)], overlayBase) : null;

    return {
      years,
      projections,
      settings,
      scenarioOverlays,
      combinedOverlay: combined ? { scenarioIds: combined.scenarioIds, yearlyNetWorth: combined.yearlyNetWorth } : null,
      baselineYear: currentYear + baselineIndex,
      baselineAnnualIncome: annualIncome,
      baselineAnnualExpenses: annualExpenses,
      baselineAnnualSavings: annualSavings,
      baselineAnnualSavingsLeg: annualSavingsLeg,
      baselineAnnualSavingsKept: annualSavingsKept,
      baselineAnnualInvestmentInflow: yearBaselines[baselineIndex].annualInvestmentInflow,
      yearFlows,
      yearPlans: overlayBase.plans,
      cardBalance,
      loans,
      accountLedger: ledger,
      ownedValue,
      ownedPaths,
      ownedGroups,
    };
  }

  /** Today's Savings share, income less spending with planned Savings kept as Home's Forecast reads it, and the standard's, through the same projection */
  getSavingsWhatIf(projection: DecadeProjection, standardShare: number): SavingsWhatIf | null {
    const today = flowsOf({
      annualIncome: projection.baselineAnnualIncome,
      annualExpenses: projection.baselineAnnualExpenses,
      annualSavings: projection.baselineAnnualSavings,
      annualSavingsLeg: projection.baselineAnnualSavingsLeg,
      annualSavingsKept: projection.baselineAnnualSavingsKept,
      annualInvestmentInflow: projection.baselineAnnualInvestmentInflow,
    });
    const income = today.income;
    if (income <= 0) return null;
    const todayShare = ((income - today.spending) / income) * 100;
    // Each year keeps its own flows; the standard moves spending by the share gap on that year's income.
    const gap = (todayShare - standardShare) / 100;
    const standardFlows = (yearIndex: number): YearFlows => {
      const year = projection.yearFlows[yearIndex];
      return { ...year, spending: year.spending + gap * year.income };
    };
    const last = projection.projections[projection.projections.length - 1];
    return {
      year: last.year,
      baselineYear: projection.baselineYear,
      relation: relationOf(todayShare, standardShare),
      today: { share: todayShare, endNetWorth: last.endNetWorth },
      standard: { share: standardShare, endNetWorth: endNetWorthAt(projection, standardFlows) },
      yearlyDifference: (Math.abs(standardShare - todayShare) / 100) * income,
    };
  }

  /** The recurring plan over one year (this year's by default), base and active scenarios, a line that ends counted only in its months (#2490) */
  async getAnnualBaseline(year?: number): Promise<AnnualBaseline> {
    const { items, scenarios, savingsBuckets } = await this.recurringPlan();
    const baselineYear = year ?? Number(getCurrentMonth().slice(0, 4));
    const inYear = items
      .map((item) => ({ ...item, annualAmount: annualAmountIn(item, baselineYear, scenarios, new Set<number>()) }))
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    return { ...splitBaselineOf(inYear, savingsBuckets), year: baselineYear };
  }

  // Every recurring line a full year, ending or not: the lines loans look their payments up in.
  private async annualisedPlan(): Promise<AnnualBaseline> {
    const { items, savingsBuckets } = await this.recurringPlan();
    const annualised = items.map((item) => ({ ...item, annualAmount: item.amount * occurrencesPerYear(item) }));
    return splitBaselineOf(annualised, savingsBuckets);
  }

  /** The plan month by month for one year, every charge counted (#2332), and the nearest years within `reach` that have any (#2319) */
  async getYearCharges(year: number, reach: { first: number; last: number }): Promise<YearCharges> {
    const plan = await this.everyCharge();
    const hasCharges = (y: number) => monthsOf(y).some((month) => plan.items.some((item) => occurrencesIn(plan, item, month) > 0));
    const nearest = (from: number, to: number, step: number) => {
      for (let y = from; step > 0 ? y <= to : y >= to; y += step) if (hasCharges(y)) return y;
      return null;
    };

    const months = flowsOfYear(year, plan);
    const sum = (key: "income" | "spending") => roundMoney(months.reduce((total, m) => total + m[key], 0));
    const total = { income: sum("income"), spending: sum("spending"), saved: roundMoney(sum("income") - sum("spending")) };
    return {
      year,
      months,
      total,
      previousYear: nearest(Math.min(year - 1, reach.last), reach.first, -1),
      nextYear: nearest(Math.max(year + 1, reach.first), reach.last, 1),
      hasCharges: hasCharges(year),
    };
  }

  /** Year › Charges' coming in, spending and saved for any months, so Month's planned line reads the same figures (#2430) */
  async getPlanMonthFlows(months: string[]): Promise<YearChargesMonth[]> {
    const plan = await this.everyCharge();
    const byMonth = new Map<string, YearChargesMonth>();
    for (const year of new Set(months.map((month) => Number(month.slice(0, 4))))) {
      for (const row of flowsOfYear(year, plan)) byMonth.set(row.month, row);
    }
    return months.map((month) => byMonth.get(month)!);
  }

  /** The recurring plan's lines that fall in each month, base and what-ifs in the plan, by the rule the baseline grows forward (#2465) */
  async getRecurringPlanByMonth(months: string[]): Promise<ForecastItem[][]> {
    const { items, scenarios } = await this.recurringPlan();
    return months.map((month) => items.filter((item) => appliesInMonth(item, month, scenarios)));
  }

  // Year by year, so a line counts from its start to its end month (#2465); index 0 is this year, which the monthly forecast holds.
  private async baselinesByYear(currentYear: number, yearsAhead: number, loans: LoanPath[]): Promise<AnnualBaseline[]> {
    const { items, scenarios, savingsBuckets } = await this.recurringPlan();
    const loanPaymentIds = new Set(loans.flatMap((loan) => (loan.paymentForecastId ? [loan.paymentForecastId] : [])));
    return Array.from({ length: yearsAhead + 1 }, (_, i) =>
      splitBaselineOf(
        items.map((item) => ({ ...item, annualAmount: annualAmountIn(item, currentYear + i, scenarios, loanPaymentIds) })),
        savingsBuckets,
      ),
    );
  }

  // Recurring base items and active-scenario items: what the baseline projects forward.
  private async recurringPlan(): Promise<PlanLines> {
    const plan = await this.planLines();
    return { ...plan, items: plan.items.filter((item) => item.frequency !== "once") };
  }

  private async everyCharge(): Promise<EveryCharge> {
    const [plan, changes] = await Promise.all([this.planLines(), this.forecastService.getPlanChanges()]);
    return { ...plan, changes };
  }

  // Base items and active-scenario items; inactive what-ifs stay overlays.
  private async planLines(): Promise<PlanLines> {
    const [forecastItems, activeScenarios, savingsBuckets] = await Promise.all([
      this.forecastService.getAllForecastItems(),
      this.scenarioService.getActiveScenarios(),
      this.forecastService.getSavingsBuckets(),
    ]);
    const scenarios = new Map(activeScenarios.map((s) => [s.id, s]));
    const items = forecastItems.filter((item) => !item.scenario_id || scenarios.has(item.scenario_id));
    return { items, scenarios, savingsBuckets };
  }

  /** Net worth with what-ifs' lines added to the plan, each what-if once; one already in the plan adds nothing more */
  private async overlayOf(scenarioIds: number[], base: OverlayBase): Promise<OverlayPath | null> {
    const found = (await Promise.all(scenarioIds.map((id) => this.scenarioService.getScenarioWithItems(id)))).filter(
      (data): data is NonNullable<typeof data> => data !== null,
    );
    if (found.length === 0) return null;
    const savingsBuckets = await this.forecastService.getSavingsBuckets();
    const lines = found.flatMap(({ scenario, items }) => (scenario.is_active ? [] : items.map((item) => ({ item, scenario }))));
    const { currentYear, yearsAhead, settings, ledger, balances: start } = base;

    const yearlyNetWorth: { [year: number]: number } = {};
    let balances = [...start.accounts];
    const heldAt = (i: number) => start.cards + start.loans.balance[i] + start.owned[i];
    yearlyNetWorth[currentYear] = sumOf(balances) + heldAt(0);

    for (let i = 1; i <= yearsAhead; i++) {
      const year = currentYear + i;
      const impact = lines.map(({ item, scenario }) => ({
        category: item.category,
        account_type: item.account_type,
        annualAmount: item.amount * occurrencesInYear(item, year, scenario.start_month, scenario.end_month),
      }));
      // A scenario's own items are a fixed event, so inflation stays on the base spending only.
      const scenarioNet = impact.reduce((sum, item) => sum + item.annualAmount, 0);
      const { moved, paired, loose } = savingsSplitAdded(base.plans[i], annualByCategory(impact), savingsBuckets);
      const step = stepYear(balances, ledger, settings, base.flows[i], i);
      balances = landInto(step.balances, ledger, {
        cash: scenarioNet - paired - loose + start.loans.cashBack[i],
        investment: moved + paired + loose,
      });
      yearlyNetWorth[year] = sumOf(balances) + heldAt(i);
    }

    return { scenarioIds: found.map(({ scenario }) => scenario.id), names: found.map(({ scenario }) => scenario.name), yearlyNetWorth };
  }
}
