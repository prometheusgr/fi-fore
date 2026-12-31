import { ValidationError } from "../errors/AppError";
import type { YearFigures } from "../models/MonthTrends";
import type { DecadeProjection, ProjectionSettings } from "../models/ProjectionSettings";
import { DEFAULT_YEAR_RANGE, YEAR_RANGE_KEY, parseYearRange, type YearPageData, type YearRange, type YearRow } from "../models/YearPage";
import type { BucketSplitShare } from "../models/WhatIfEffects";
import type { PlanBucketing } from "../models/BudgetRule";
import type { BudgetRuleService } from "./BudgetRuleService";
import type { DecadeProjectionService } from "./DecadeProjectionService";
import type { MonthTrendsService } from "./MonthTrendsService";
import type { ScenarioService } from "./ScenarioService";
import type { UserPreferenceService } from "./UserPreferenceService";
import { planYearSplit, splitReading } from "./yearSplit";
import { buildNetWorthBands } from "./netWorthBands";

export interface YearPageDependencies {
  decadeProjectionService: Pick<
    DecadeProjectionService,
    "hasProjectionInputs" | "getDecadeProjection" | "getSavingsWhatIf" | "getAllProjectionSettings" | "updateProjectionSetting"
  >;
  monthTrendsService: Pick<MonthTrendsService, "getYearFigures">;
  budgetRuleService: Pick<BudgetRuleService, "getPlanBucketing" | "getSavingsTarget">;
  scenarioService: Pick<ScenarioService, "getActiveScenarios">;
  userPreferenceService: Pick<UserPreferenceService, "getPreference" | "setPreference">;
  householdClock: { currentMonth(): Promise<string> };
}

function splitOfYear(projection: DecadeProjection, index: number, thisYear: YearFigures, bucketing: PlanBucketing | null): BucketSplitShare[] {
  if (index === 0) return thisYear.split;
  return bucketing ? planYearSplit(projection.yearPlans[index].all, bucketing, projection.settings, index, projection.yearPlans[index].investment) : [];
}

function rowsOf(projection: DecadeProjection, thisYear: YearFigures, bucketing: PlanBucketing | null): YearRow[] {
  return projection.projections.map((row, i) => ({
    year: row.year,
    netWorth: row.endNetWorth,
    grew: i === 0 ? null : row.endNetWorth - row.startNetWorth,
    split: splitOfYear(projection, i, thisYear, bucketing),
  }));
}

function assumptionValue(setting: ProjectionSettings, value: unknown): number {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : typeof value === "number" ? value : NaN;
  const min = setting.min_value ?? -Infinity;
  const max = setting.max_value ?? Infinity;
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new ValidationError(`${setting.display_name} takes a number from ${setting.min_value ?? "any"} to ${setting.max_value ?? "any"}.`);
  }
  return number;
}

/** Year, one long-view page (Y2, #2485): the plan's years with their split, its growth assumptions, and a year's months on #2484's figures */
export class YearPageService {
  constructor(private readonly deps: YearPageDependencies) {}

  async getRange(): Promise<YearRange> {
    return parseYearRange(await this.deps.userPreferenceService.getPreference(YEAR_RANGE_KEY)) ?? DEFAULT_YEAR_RANGE;
  }

  async setRange(value: unknown): Promise<YearRange> {
    const range = parseYearRange(value);
    if (range === null) throw new ValidationError("Pick a range of 5, 10 or 20 years.");
    await this.deps.userPreferenceService.setPreference(YEAR_RANGE_KEY, String(range));
    return range;
  }

  /** The page, `year`'s months open when it is in range; null with no plan and no balance to project */
  async getPage(year?: number): Promise<YearPageData | null> {
    if (!(await this.deps.decadeProjectionService.hasProjectionInputs())) return null;
    const [thisMonth, range] = await Promise.all([this.deps.householdClock.currentMonth(), this.getRange()]);
    const thisYear = Number(thisMonth.slice(0, 4));
    const figures = await this.deps.monthTrendsService.getYearFigures(thisYear);
    const projection = await this.deps.decadeProjectionService.getDecadeProjection(range, [], {
      currentMonth: thisMonth,
      currentYearFlows: { income: figures.total.moneyIn, spending: figures.total.spent },
    });
    const openYear = year !== undefined && year > thisYear && year <= thisYear + range ? year : thisYear;
    const [bucketing, savingsTarget, assumptions, active, openMonths] = await Promise.all([
      this.deps.budgetRuleService.getPlanBucketing(),
      this.deps.budgetRuleService.getSavingsTarget(),
      this.deps.decadeProjectionService.getAllProjectionSettings(),
      this.deps.scenarioService.getActiveScenarios(),
      openYear === thisYear ? figures : this.deps.monthTrendsService.getYearFigures(openYear),
    ]);
    const rows = rowsOf(projection, figures, bucketing);
    return {
      thisMonth,
      range,
      openYear,
      projection,
      bands: buildNetWorthBands(projection),
      rows,
      reading: splitReading(rows),
      savingsWhatIf: this.deps.decadeProjectionService.getSavingsWhatIf(projection, savingsTarget),
      assumptions,
      inPlan: active.map((scenario) => scenario.name),
      openMonths,
    };
  }

  /** A year's months, behind on what happened and ahead on the plan */
  getYearMonths(year: number): Promise<YearFigures> {
    return this.deps.monthTrendsService.getYearFigures(year);
  }

  /** A growth assumption a chip edits, in the projection settings it reads */
  async setAssumption(key: unknown, value: unknown): Promise<void> {
    const settings = await this.deps.decadeProjectionService.getAllProjectionSettings();
    const setting = settings.find((candidate) => candidate.setting_key === key);
    if (!setting) throw new ValidationError("Pick one of the growth assumptions.");
    await this.deps.decadeProjectionService.updateProjectionSetting(setting.setting_key, assumptionValue(setting, value));
  }
}
