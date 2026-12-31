import { NotFoundError } from "../errors/AppError";
import type { PlanBucketing } from "../models/BudgetRule";
import type { ForecastItem } from "../models/Forecast";
import type { DecadeProjection } from "../models/ProjectionSettings";
import type { Scenario } from "../models/Scenario";
import {
  NET_WORTH_HORIZON_YEARS,
  PLAN_MONTH_WINDOW,
  type BucketSplitShare,
  type EffectFigures,
  type TogetherEffect,
  type WhatIfEffect,
  type WhatIfEffects,
  type WhatIfEffectsRequest,
} from "../models/WhatIfEffects";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { DecadeProjectionService } from "./DecadeProjectionService";
import type { ScenarioService } from "./ScenarioService";
import {
  addAmount,
  belowZeroYear,
  emptyTotals,
  horizonPoints,
  monthlyOf,
  paybackMonth,
  roundedYearly,
  runsFrom,
  splitOf,
  upFrontOf,
  withLines,
  type MonthTotals,
  type WhatIfLine,
} from "./whatIfEffects";
import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";

export interface WhatIfEffectDependencies {
  scenarioService: Pick<ScenarioService, "getScenarioWithItems">;
  decadeProjectionService: Pick<DecadeProjectionService, "getDecadeProjection" | "getRecurringPlanByMonth">;
  budgetRuleService: Pick<BudgetRuleService, "getPlanBucketing">;
  householdClock: { currentMonth(): Promise<string> };
}

const LONGEST_HORIZON = NET_WORTH_HORIZON_YEARS[2];

export interface PlanBase {
  thisMonth: string;
  currentYear: number;
  totals: MonthTotals;
  bucketing: PlanBucketing | null;
  split: BucketSplitShare[];
  paidOutMonthly: number;
  leftMonthly: number;
}

interface FoundWhatIf {
  scenario: Scenario;
  lines: WhatIfLine[];
}

function linesOf(scenario: Scenario, items: ForecastItem[]): WhatIfLine[] {
  return items.map((item) => ({ item, startMonth: scenario.start_month, endMonth: scenario.end_month ?? null }));
}

/** What each what-if does to the plan, and chosen ones together: the month, the 50/30/20 split and the years ahead (#2465) */
export class WhatIfEffectService {
  constructor(private readonly deps: WhatIfEffectDependencies) {}

  async getEffects(request: WhatIfEffectsRequest): Promise<WhatIfEffects> {
    const thisMonth = await this.deps.householdClock.currentMonth();
    const ids = [...new Set(request.compare)];
    const found = await this.whatIfs(ids);
    const combine = request.together && ids.length >= 2 ? ids : undefined;
    const trying = found.filter((whatIf) => !whatIf.scenario.is_active).map((whatIf) => whatIf.scenario.id);
    const [base, projection] = await Promise.all([
      this.planBase(thisMonth),
      this.deps.decadeProjectionService.getDecadeProjection(LONGEST_HORIZON, trying, { currentMonth: thisMonth, combine }),
    ]);
    const planYearly = Object.fromEntries(projection.projections.map((row) => [row.year, row.endNetWorth]));
    return {
      thisMonth,
      plan: this.planFigures(base, planYearly),
      whatIfs: found.map((whatIf) => this.whatIfFigures(base, whatIf, projection, planYearly)),
      together: combine ? this.togetherFigures(base, found, projection) : null,
    };
  }

  private async whatIfs(ids: number[]): Promise<FoundWhatIf[]> {
    return Promise.all(
      ids.map(async (id) => {
        const data = await this.deps.scenarioService.getScenarioWithItems(id);
        if (!data) throw new NotFoundError(`What-if ${id}`);
        return { scenario: data.scenario, lines: linesOf(data.scenario, data.items) };
      }),
    );
  }

  // The plan's average month over the next twelve, its recurring lines only, each by its frequency.
  async planBase(thisMonth: string): Promise<PlanBase> {
    const window = Array.from({ length: PLAN_MONTH_WINDOW }, (_, i) => addMonths(thisMonth, i));
    const [byMonth, bucketing] = await Promise.all([
      this.deps.decadeProjectionService.getRecurringPlanByMonth(window),
      this.deps.budgetRuleService.getPlanBucketing(),
    ]);
    const items = byMonth.flat();
    const average = (amount: number) => amount / PLAN_MONTH_WINDOW;
    const totals = bucketing ? items.reduce((sum, item) => addAmount(sum, item, average(item.amount), bucketing), emptyTotals()) : emptyTotals();
    return {
      thisMonth,
      currentYear: Number(thisMonth.slice(0, 4)),
      totals,
      bucketing,
      split: bucketing ? splitOf(totals, bucketing) : [],
      paidOutMonthly: roundMoney(average(items.reduce((sum, item) => (item.amount < 0 ? sum - item.amount : sum), 0))),
      leftMonthly: roundMoney(average(items.reduce((sum, item) => sum + item.amount, 0))),
    };
  }

  private planFigures(base: PlanBase, planYearly: Record<number, number>): EffectFigures {
    return {
      takesMonthly: base.paidOutMonthly,
      leftMonthly: base.leftMonthly,
      from: null,
      split: { before: base.split, after: base.split },
      upFront: 0,
      paidBackBy: null,
      ...this.years(base, planYearly),
    };
  }

  private years(base: PlanBase, yearly: Record<number, number>): Pick<EffectFigures, "netWorth" | "yearlyNetWorth" | "belowZeroYear"> {
    const rounded = roundedYearly(yearly);
    return { netWorth: horizonPoints(rounded, base.currentYear, NET_WORTH_HORIZON_YEARS), yearlyNetWorth: rounded, belowZeroYear: belowZeroYear(rounded) };
  }

  // Lines of what-ifs already in the plan are in its figures, so only the others add.
  private figuresOf(base: PlanBase, all: WhatIfLine[], adding: WhatIfLine[], yearly: Record<number, number>): EffectFigures {
    const after = base.bucketing ? splitOf(withLines(base.totals, adding, base.bucketing), base.bucketing) : [];
    return {
      takesMonthly: roundMoney(-monthlyOf(all)),
      leftMonthly: roundMoney(base.leftMonthly + monthlyOf(adding)),
      from: runsFrom(all),
      split: { before: base.split, after },
      upFront: upFrontOf(all),
      paidBackBy: paybackMonth(all, `${base.currentYear + LONGEST_HORIZON}-12`),
      ...this.years(base, yearly),
    };
  }

  private whatIfFigures(base: PlanBase, { scenario, lines }: FoundWhatIf, projection: DecadeProjection, planYearly: Record<number, number>): WhatIfEffect {
    const overlay = projection.scenarioOverlays.find((row) => row.scenarioId === scenario.id);
    const yearly = scenario.is_active || !overlay ? planYearly : overlay.yearlyNetWorth;
    const figures = this.figuresOf(base, lines, scenario.is_active ? [] : lines, yearly);
    return { scenarioId: scenario.id, name: scenario.name, inPlan: !!scenario.is_active, ...figures };
  }

  private togetherFigures(base: PlanBase, found: FoundWhatIf[], projection: DecadeProjection): TogetherEffect {
    const all = found.flatMap((whatIf) => whatIf.lines);
    const adding = found.filter((whatIf) => !whatIf.scenario.is_active).flatMap((whatIf) => whatIf.lines);
    const yearly = projection.combinedOverlay?.yearlyNetWorth ?? {};
    return { scenarioIds: found.map((whatIf) => whatIf.scenario.id), ...this.figuresOf(base, all, adding, yearly) };
  }
}
