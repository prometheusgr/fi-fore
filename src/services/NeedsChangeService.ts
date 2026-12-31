import { ValidationError } from "../errors/AppError";
import { bucketKey } from "../models/Bucket";
import type { ForecastItem } from "../models/Forecast";
import type { NeedsChangeAmounts, NeedsChangeLine, NeedsChangeOverview, NeedsChangePreview, NeedsShare } from "../models/NeedsChange";
import type { Scenario } from "../models/Scenario";
import type { ResolvedScenarioStarter, StarterLine } from "../models/ScenarioStarter";
import type { BucketSplitShare } from "../models/WhatIfEffects";
import type { CategoryService } from "./CategoryService";
import type { ForecastService } from "./ForecastService";
import type { ScenarioService } from "./ScenarioService";
import type { PlanBase, WhatIfEffectService } from "./WhatIfEffectService";
import { resolveScenarioStarters, starterScenarioItems } from "./scenarioStarters";
import { runsFrom, splitOf, withLines, type WhatIfLine } from "./whatIfEffects";
import { splitChange } from "./whatIfReading";
import { addMonths } from "../utils/dateUtils";

export interface NeedsChangeDependencies {
  whatIfEffectService: Pick<WhatIfEffectService, "planBase">;
  categoryService: Pick<CategoryService, "getCategoryNames">;
  forecastService: Pick<ForecastService, "getAllForecastItems">;
  scenarioService: Pick<ScenarioService, "createScenarioWithItems">;
  householdClock: { currentMonth(): Promise<string> };
}

const isNeeds = (share: BucketSplitShare) => bucketKey(share.bucket) === "needs";

// A line with a category the household fills: one the plan had nothing to set it against.
const isInput = (line: StarterLine) => !!line.category && line.amount === 0;

function needsOf(split: BucketSplitShare[]): BucketSplitShare | null {
  const needs = split.find(isNeeds);
  return needs && needs.share !== null ? needs : null;
}

const isBlank = (value: unknown) => value === undefined || value === null || value === "";

function amountOf(value: unknown): number {
  if (isBlank(value)) return 0;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new ValidationError("Enter an amount of $0 or more.");
  return amount;
}

function changeLine(line: StarterLine, index: number): NeedsChangeLine {
  return { index, label: line.label, frequency: line.frequency, direction: line.direction, amount: line.amount };
}

function asWhatIfLine(item: ReturnType<typeof starterScenarioItems>[number], month: string): WhatIfLine {
  const planned: ForecastItem = { id: 0, ...item };
  return { item: planned, startMonth: month, endMonth: null };
}

/** Month › Needs › Try a change (#2582): a need's starter set against the plan's average month, saved only when kept */
export class NeedsChangeService {
  constructor(private readonly deps: NeedsChangeDependencies) {}

  async overview(): Promise<NeedsChangeOverview | null> {
    const base = await this.base();
    const needs = needsOf(base.split);
    if (!needs) return null;
    const shown: NeedsShare = { bucket: needs.bucket, share: Math.round(needs.share!), line: needs.line };
    const { starters } = await this.starters(base.thisMonth);
    return { needs: shown, levers: starters.map((s) => ({ key: s.key, name: s.name })) };
  }

  async preview(key: string, amounts: NeedsChangeAmounts): Promise<NeedsChangePreview> {
    const base = await this.base();
    const { starter, month } = await this.starter(key, base.thisMonth);
    const lines = this.filled(starter, amounts);
    const entered = this.entered(starter, amounts);
    const whatIfLines = entered ? starterScenarioItems(this.applied(starter, amounts), month).map((item) => asWhatIfLine(item, month)) : [];
    const after = base.bucketing ? splitOf(withLines(base.totals, whatIfLines, base.bucketing), base.bucketing) : [];
    const [needsBefore, needsAfter] = [needsOf(base.split), needsOf(after)];
    if (!needsBefore || !needsAfter) throw new ValidationError("The plan has no money in to read Needs against.");
    return {
      key: starter.key,
      name: starter.name,
      reason: starter.reason,
      month,
      stops: starter.lines.flatMap((line, index) => (line.category && line.amount > 0 ? [changeLine(line, index)] : [])),
      inputs: lines.flatMap((line, index) => (isInput(starter.lines[index]) ? [changeLine(line, index)] : [])),
      entered,
      split: { before: base.split, after },
      needs: { bucket: needsAfter.bucket, before: needsBefore.share!, after: needsAfter.share!, line: needsAfter.line },
      change: splitChange({ before: [needsBefore], after: [needsAfter] }, runsFrom(whatIfLines)),
    };
  }

  /** Keep as what-if: the starter's lines, with the amounts entered, as a what-if being tried from next month */
  async keep(key: string, amounts: NeedsChangeAmounts): Promise<Scenario> {
    const thisMonth = await this.deps.householdClock.currentMonth();
    const { starter, month } = await this.starter(key, thisMonth);
    this.filled(starter, amounts);
    if (!this.entered(starter, amounts)) throw new ValidationError("Enter an amount to keep this change.");
    const items = starterScenarioItems(this.applied(starter, amounts), month);
    return this.deps.scenarioService.createScenarioWithItems({ name: starter.name, is_active: false, start_month: month }, items);
  }

  private async base(): Promise<PlanBase> {
    return this.deps.whatIfEffectService.planBase(await this.deps.householdClock.currentMonth());
  }

  // A new what-if starts next month, as on What-if.
  private async starters(thisMonth: string): Promise<{ starters: ResolvedScenarioStarter[]; month: string }> {
    const month = addMonths(thisMonth, 1);
    const [names, plan] = await Promise.all([this.deps.categoryService.getCategoryNames(), this.deps.forecastService.getAllForecastItems()]);
    return { starters: resolveScenarioStarters(names, plan, month).filter((s) => s.kind === "needs-lever" && s.lines.some(isInput)), month };
  }

  private async starter(key: string, thisMonth: string): Promise<{ starter: ResolvedScenarioStarter; month: string }> {
    const { starters, month } = await this.starters(thisMonth);
    const starter = starters.find((s) => s.key === key);
    if (!starter) throw new ValidationError("Pick one of the changes to a need.");
    return { starter, month };
  }

  private entered(starter: ResolvedScenarioStarter, amounts: NeedsChangeAmounts): boolean {
    return starter.lines.some((line, index) => isInput(line) && !isBlank(amounts[String(index)]));
  }

  // Blank means unchanged (#2606): a blank new cost is left out, and so is the stopped cost it would replace.
  private applied(starter: ResolvedScenarioStarter, amounts: NeedsChangeAmounts): StarterLine[] {
    const blank = new Set(starter.lines.flatMap((line, index) => (isInput(line) && isBlank(amounts[String(index)]) ? [line.label] : [])));
    return this.filled(starter, amounts).filter((line, index) => {
      const original = starter.lines[index];
      return !(isInput(original) && blank.has(original.label)) && !(original.replacedBy && blank.has(original.replacedBy));
    });
  }

  private filled(starter: ResolvedScenarioStarter, amounts: NeedsChangeAmounts): StarterLine[] {
    return starter.lines.map((line, index) => (isInput(line) ? { ...line, amount: amountOf(amounts[String(index)]) } : line));
  }
}
