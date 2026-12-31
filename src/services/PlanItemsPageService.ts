import { DEFAULT_ACCOUNT_TYPES } from "../models/Account";
import { planWindow } from "../models/Scenario";
import type { CategoryWithPath, EffectiveBucket } from "../models/Category";
import { planItemTitle, type ForecastItem } from "../models/Forecast";
import { ownBudgetName, type MonthlyReconciliation } from "../models/Reconciliation";
import {
  DEFAULT_PLAN_GROUPING,
  PLAN_GROUPING_KEY,
  parsePlanGrouping,
  type PlanGrouping,
  type PlanItemsFilters,
  type PlanItemsOutcome,
  type PlanItemsPageData,
  type PlanLine,
  type PlanShow,
  type UpdatePlanData,
} from "../models/PlanItems";
import { NotFoundError } from "../errors/AppError";
import { addMonths } from "../utils/dateUtils";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { CategoryService } from "./CategoryService";
import type { ForecastService } from "./ForecastService";
import type { MonthTrendsService } from "./MonthTrendsService";
import type { MonthTrends } from "../models/MonthTrends";
import type { ReconciliationService } from "./ReconciliationService";
import type { RecurringProposalService } from "./RecurringProposalService";
import type { ScenarioService } from "./ScenarioService";
import type { UserPreferenceService } from "./UserPreferenceService";
import type { RemovedForecastRepository } from "../repositories/RemovedForecastRepository";
import { forecastMonthStatuses } from "./forecastOverview";
import { groupNeedsReview } from "./needsReviewGroups";
import {
  averageMonthly,
  categoryPlanLine,
  monthsLanding,
  filterHistory,
  foldSplitHistory,
  filterPlanItems,
  lineBucket,
  offPlanByItem,
  planAnswer,
  planLineStatus,
  planShowCounts,
  shownGroups,
  suggestedByItem,
  type PlanStatusInputs,
} from "./planItems";
import { updatePlanData } from "./planUpdate";

// A plan line covers every account, whatever account types Trends counts (#2698).
function everyAccountTrends(service: Pick<MonthTrendsService, "getTrends">): Promise<MonthTrends> {
  return service.getTrends(undefined, undefined, [...DEFAULT_ACCOUNT_TYPES]);
}

export interface PlanItemsPageDependencies {
  forecastService: Pick<ForecastService, "getAllForecastItems" | "getUnlinkedForecasts" | "getPlanChanges" | "getForecastItem">;
  reconciliationService: Pick<ReconciliationService, "getMonthlyReconciliation" | "generateShownMatchSuggestions">;
  monthTrendsService: Pick<MonthTrendsService, "getTrends">;
  recurringProposalService: Pick<RecurringProposalService, "proposals">;
  budgetRuleService: Pick<BudgetRuleService, "getPlanBucketing">;
  categoryService: Pick<CategoryService, "getCategoryTree" | "getAllCategoriesWithBuckets">;
  scenarioService: Pick<ScenarioService, "getAllScenarios">;
  userPreferenceService: Pick<UserPreferenceService, "getPreference" | "setPreference">;
  removedForecastRepository: Pick<RemovedForecastRepository, "removeKeepingSnapshot" | "restore">;
  householdClock: { currentMonth(): Promise<string>; today(): Promise<string> };
}

export interface PlanItemsRequest {
  month?: string;
  // A grouping the page asked for is saved as the household's choice.
  grouping?: PlanGrouping;
  show?: PlanShow;
  includeWhatIf: boolean;
  filters: PlanItemsFilters;
  outcome?: PlanItemsOutcome;
}

export interface UpdatePlanRequest {
  // The month the new amount starts; next month by default.
  from?: string;
  charge?: number;
}

interface MonthReading {
  // Null for a future month; undefined when its reconciliation failed.
  reconciliation: MonthlyReconciliation | null | undefined;
  suggested: PlanStatusInputs["suggested"];
}

function bucketsByCategoryName(categories: CategoryWithPath[]): Map<string, EffectiveBucket> {
  return new Map(categories.filter((c) => c.effectiveBucket).map((c) => [c.name, c.effectiveBucket!]));
}

// A category line's charges in the month, in the line's own direction.
function budgetSpent(reconciliation: MonthlyReconciliation | null | undefined): Map<number, number> {
  const spent = new Map<number, number>();
  for (const a of reconciliation?.category_forecast_aggregations ?? []) {
    spent.set(a.forecast.forecast_id, a.actualTotal * Math.sign(a.forecastAmount || -1));
  }
  return spent;
}

function descendantsOf(node: CategoryWithPath): string[] {
  return (node.children ?? []).flatMap((child) => [child.name, ...descendantsOf(child)]);
}

// A budget without a title reads "Food, other" while a subcategory budget is in effect in the month (#2556).
function nestedBudgetLabels(tree: CategoryWithPath[], reconciliation: MonthlyReconciliation | null | undefined): Map<string, string> {
  const active = new Set((reconciliation?.category_forecast_aggregations ?? []).map((a) => a.forecast.category));
  const labels = new Map<string, string>();
  const visit = (node: CategoryWithPath) => {
    const held = descendantsOf(node).filter((name) => active.has(name));
    if (active.has(node.name) && held.length > 0) labels.set(node.name, ownBudgetName(node.name, held));
    node.children?.forEach(visit);
  };
  tree.forEach(visit);
  return labels;
}

function nestedLabel(item: ForecastItem, labels: Map<string, string>): string | undefined {
  if (item.forecast_type !== "category" || item.scenario_id || planItemTitle(item)) return undefined;
  return labels.get(item.category);
}

// A reading the page can do without: logged, and the page shows the plan without it.
async function readOr<T>(read: () => Promise<T>, fallback: T, what: string): Promise<T> {
  try {
    return await read();
  } catch (err) {
    console.error(`Plan items: ${what} unavailable:`, err);
    return fallback;
  }
}

/** Plan items, decisions first (#2462): every line's state for the period month, the answer card and the page's choices */
export class PlanItemsPageService {
  constructor(private readonly deps: PlanItemsPageDependencies) {}

  async getGrouping(): Promise<PlanGrouping> {
    return parsePlanGrouping(await this.deps.userPreferenceService.getPreference(PLAN_GROUPING_KEY)) ?? DEFAULT_PLAN_GROUPING;
  }

  async getPage(request: PlanItemsRequest): Promise<PlanItemsPageData> {
    const { deps } = this;
    const [thisMonth, today] = await Promise.all([deps.householdClock.currentMonth(), deps.householdClock.today()]);
    const month = request.month ?? thisMonth;
    const grouping = await this.chooseGrouping(request.grouping);
    const [allItems, planItems, categories, bucketed, scenarios, reading, drift, proposals, bucketing, changes] = await Promise.all([
      request.includeWhatIf ? deps.forecastService.getAllForecastItems() : deps.forecastService.getUnlinkedForecasts(),
      deps.forecastService.getUnlinkedForecasts(),
      deps.categoryService.getCategoryTree({ usage: true }),
      deps.categoryService.getAllCategoriesWithBuckets(),
      deps.scenarioService.getAllScenarios(),
      this.readMonth(month, thisMonth),
      month === thisMonth ? readOr(async () => (await everyAccountTrends(deps.monthTrendsService)).drift, [], "month trends") : [],
      readOr(() => deps.recurringProposalService.proposals(thisMonth), [], "history"),
      readOr(() => deps.budgetRuleService.getPlanBucketing(), null, "Budget Rules"),
      deps.forecastService.getPlanChanges(),
    ]);
    const inputs: PlanStatusInputs = {
      month,
      thisMonth,
      statuses: reading.reconciliation === undefined ? null : forecastMonthStatuses(allItems, month, reading.reconciliation?.forecast_items ?? null, changes.cancellations),
      suggested: reading.suggested,
      offPlan: offPlanByItem(planItems, drift, thisMonth),
      budgetSpent: budgetSpent(reading.reconciliation),
    };
    const buckets = bucketsByCategoryName(bucketed);
    const scenarioNames = new Map(scenarios.map((s) => [s.id, s.name]));
    const scenarioWindows = new Map(scenarios.map((s) => [s.id, planWindow(s)]));
    const labels = nestedBudgetLabels(categories, reading.reconciliation);
    const scenarioWindowOf = (item: ForecastItem) => (item.scenario_id ? scenarioWindows.get(item.scenario_id) : undefined);
    const folded = foldSplitHistory(allItems);
    const toLine = (item: ForecastItem): PlanLine => ({
      item,
      status: planLineStatus(item, inputs, item.scenario_id ? scenarioNames.get(item.scenario_id) : undefined),
      monthly: averageMonthly(item, month, scenarioWindowOf(item)),
      lands: monthsLanding(item, month, scenarioWindowOf(item)),
      bucket: lineBucket(item, buckets),
      label: nestedLabel(item, labels),
      earlier: folded.earlier.get(item.id),
    });
    const lines = filterPlanItems(folded.shown, request.filters).map(toLine);
    const history = filterHistory(proposals, request.filters);
    return {
      month,
      today,
      grouping,
      show: request.show,
      includeWhatIf: request.includeWhatIf,
      filters: request.filters,
      lines,
      groups: shownGroups(lines, grouping, request.show),
      history,
      counts: planShowCounts(lines, history.length),
      answer: planAnswer(planItems, planItems.map(toLine), month, bucketing),
      planCount: planItems.length,
      categories,
      scenarios,
      outcome: request.outcome,
    };
  }

  /** Update plan (#2464): the line's months against its plan, with Month's drift rule, only on the line Month's Update plan moves */
  async updatePlan(id: number, request: UpdatePlanRequest): Promise<UpdatePlanData> {
    const { deps } = this;
    const [item, thisMonth] = await Promise.all([deps.forecastService.getForecastItem(id), deps.householdClock.currentMonth()]);
    if (!item) throw new NotFoundError("Plan item", id);
    const [planItems, trends] = await Promise.all([
      deps.forecastService.getUnlinkedForecasts(),
      readOr(() => everyAccountTrends(deps.monthTrendsService), null, "month trends"),
    ]);
    const movesThisLine = categoryPlanLine(planItems, item.category, thisMonth)?.id === id;
    const drift = (movesThisLine && trends?.drift.find((d) => d.category === item.category && d.kind !== "unplanned")) || null;
    const soFar = trends?.categories.find((row) => row.category === item.category)?.months.find((m) => m.month === thisMonth)?.actual ?? null;
    return updatePlanData(item, { thisMonth, from: request.from ?? addMonths(thisMonth, 1), drift, soFar, charge: request.charge });
  }

  /** Delete keeps a snapshot, so Undo puts the line back with its id, matches and labels */
  async removePlanItem(id: number): Promise<boolean> {
    return this.deps.removedForecastRepository.removeKeepingSnapshot(id);
  }

  async restorePlanItem(id: number): Promise<void> {
    await this.deps.removedForecastRepository.restore(id, async () => {}, "plan item");
  }

  private async chooseGrouping(asked?: PlanGrouping): Promise<PlanGrouping> {
    if (!asked) return this.getGrouping();
    await this.deps.userPreferenceService.setPreference(PLAN_GROUPING_KEY, asked);
    return asked;
  }

  // A future month has nothing to reconcile; a failed reconciliation still lets the page load.
  private async readMonth(month: string, thisMonth: string): Promise<MonthReading> {
    if (month > thisMonth) return { reconciliation: null, suggested: new Map() };
    try {
      const accountTypes = [...DEFAULT_ACCOUNT_TYPES];
      const reconciliation = await this.deps.reconciliationService.getMonthlyReconciliation(month, accountTypes);
      const suggestions = await this.deps.reconciliationService.generateShownMatchSuggestions(month, accountTypes, reconciliation, { withEvidence: false });
      const groups = groupNeedsReview({
        forecasts: reconciliation.unmatched_forecasts,
        transactions: reconciliation.unmatched_transactions,
        suggestions,
        transferSuggestions: reconciliation.transfer_suggestions,
        offAmount: [],
      });
      return { reconciliation, suggested: suggestedByItem(groups.suggested) };
    } catch (err) {
      console.error("Error reading the month for Plan items:", err);
      return { reconciliation: undefined, suggested: new Map() };
    }
  }
}
