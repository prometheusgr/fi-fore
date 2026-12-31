import { planWindow, type Scenario } from "../models/Scenario";
import { MAX_COMPARED_WHAT_IFS } from "../models/WhatIfEffects";
import {
  PLAN_MONTH_CHOICES,
  TOGETHER_KEY,
  type SplitChange,
  type WhatIfGroup,
  type WhatIfInPlan,
  type WhatIfPageData,
  type WhatIfPlanAdd,
} from "../models/WhatIfPage";
import type { CategoryService } from "./CategoryService";
import type { ForecastService } from "./ForecastService";
import type { ScenarioService } from "./ScenarioService";
import type { WhatIfEffectService } from "./WhatIfEffectService";
import { resolveScenarioStarters, starterLineSigns } from "./scenarioStarters";
import { planItemChoices, withPermanentEnds } from "./planItemChanges";
import type { ForecastItem } from "../models/Forecast";
import { monthlyAmount } from "./whatIfEffects";
import { lineMonths, splitChange, whatIfAnswer } from "./whatIfReading";
import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";

export interface WhatIfPageDependencies {
  scenarioService: Pick<ScenarioService, "getAllScenarios" | "getScenarioWithItems">;
  whatIfEffectService: Pick<WhatIfEffectService, "getEffects">;
  categoryService: Pick<CategoryService, "getCategoryTree" | "getCategoryNames">;
  forecastService: Pick<ForecastService, "getAllForecastItems" | "getAllCancellations">;
  householdClock: { currentMonth(): Promise<string> };
}

export interface WhatIfPageRequest {
  // Left out: the address chose nothing, so the first what-if being tried is shown.
  compare?: number[];
  together: boolean;
}

function defaultCompare(whatIfs: Scenario[]): number[] {
  const first = whatIfs.find((w) => !w.is_active) ?? whatIfs[0];
  return first ? [first.id] : [];
}

const laterOf = (a: string, b: string) => (a > b ? a : b);

function inPlan(scenario: Scenario, thisMonth: string): WhatIfInPlan | null {
  if (!scenario.is_active) return null;
  const window = planWindow(scenario);
  return {
    from: window.start > scenario.start_month ? window.start : null,
    until: scenario.plan_until ? window.end : null,
    takeOutFrom: window.end && window.end < thisMonth ? null : laterOf(window.start, thisMonth),
  };
}

/** Add to plan… for each what-if being tried, and Add both… when two or more are (#2467) */
function planAdds(groups: WhatIfGroup[], together: boolean, thisMonth: string): Record<string, WhatIfPlanAdd> {
  const trying = groups.filter(({ plan, scenario }) => !plan && !(scenario.end_month && scenario.end_month < thisMonth));
  const adds: Record<string, WhatIfPlanAdd> = Object.fromEntries(
    trying.map(({ scenario, lines }) => [
      String(scenario.id),
      { ids: [scenario.id], names: [scenario.name], lines: lines.length, from: laterOf(scenario.start_month, thisMonth) },
    ]),
  );
  if (together && trying.length >= 2) {
    const each = trying.map((group) => adds[String(group.scenario.id)]);
    adds[TOGETHER_KEY] = {
      ids: each.flatMap((add) => add.ids),
      names: each.flatMap((add) => add.names),
      lines: each.reduce((sum, add) => sum + add.lines, 0),
      from: each.map((add) => add.from).sort()[0],
    };
  }
  return adds;
}

function planMonths(thisMonth: string, defaults: string[]): string[] {
  const last = [addMonths(thisMonth, PLAN_MONTH_CHOICES - 1), ...defaults].sort().pop()!;
  const months = [thisMonth];
  while (months[months.length - 1] < last) months.push(addMonths(months[months.length - 1], 1));
  return months;
}

function chosenIds(asked: number[] | undefined, whatIfs: Scenario[]): number[] {
  if (asked === undefined) return defaultCompare(whatIfs);
  const known = new Set(whatIfs.map((w) => w.id));
  return [...new Set(asked)].filter((id) => known.has(id)).slice(0, MAX_COMPARED_WHAT_IFS);
}

/** What-if, the long view first (W5, #2466): the chosen what-ifs' figures, lines, answer and split changes */
export class WhatIfPageService {
  constructor(private readonly deps: WhatIfPageDependencies) {}

  async getPage(request: WhatIfPageRequest): Promise<WhatIfPageData> {
    const [whatIfs, thisMonth, categories, categoryNames, planItems, cancellations] = await Promise.all([
      this.deps.scenarioService.getAllScenarios(),
      this.deps.householdClock.currentMonth(),
      this.deps.categoryService.getCategoryTree({ usage: true }),
      this.deps.categoryService.getCategoryNames(),
      this.deps.forecastService.getAllForecastItems(),
      this.deps.forecastService.getAllCancellations(),
    ]);
    const newWhatIfMonth = addMonths(thisMonth, 1);
    const starters = resolveScenarioStarters(categoryNames, planItems, newWhatIfMonth);
    const compare = chosenIds(request.compare, whatIfs);
    const together = request.together && compare.length >= 2;
    const [effects, groups] = await Promise.all([this.deps.whatIfEffectService.getEffects({ compare, together }), this.groups(compare, thisMonth, withPermanentEnds(planItems, cancellations))]);
    const adds = planAdds(groups, together, thisMonth);
    const defaults = [...Object.values(adds).map((add) => add.from), ...groups.flatMap((group) => (group.plan?.takeOutFrom ? [group.plan.takeOutFrom] : []))];
    const splitChanges: Record<string, SplitChange | null> = Object.fromEntries(effects.whatIfs.map((w) => [String(w.scenarioId), splitChange(w.split, w.from)]));
    if (effects.together) splitChanges[TOGETHER_KEY] = splitChange(effects.together.split, effects.together.from);
    return {
      thisMonth,
      newWhatIfMonth,
      whatIfs,
      compare,
      together,
      effects,
      groups,
      answer: whatIfAnswer(effects),
      splitChanges,
      starters,
      lineSigns: starterLineSigns(starters),
      categories,
      planAdds: adds,
      planMonths: planMonths(thisMonth, defaults),
    };
  }

  private async groups(ids: number[], thisMonth: string, planItems: ForecastItem[]): Promise<WhatIfGroup[]> {
    const found = await Promise.all(ids.map((id) => this.deps.scenarioService.getScenarioWithItems(id)));
    return found
      .filter((data): data is NonNullable<typeof data> => data !== null)
      .map(({ scenario, items }) => ({
        scenario,
        lines: items.map((item) => ({ item, monthly: roundMoney(monthlyAmount(item)), ...lineMonths(item, scenario) })),
        plan: inPlan(scenario, thisMonth),
        planItems: planItemChoices(planItems, scenario, items),
      }));
  }
}
