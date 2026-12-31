/** What-if's readings (#2466): the answer line, the bucket a what-if moves most, and the months a line runs */

import type { ForecastItem } from "../models/Forecast";
import type { Scenario } from "../models/Scenario";
import type { BucketSplitShare, EffectFigures, WhatIfEffects } from "../models/WhatIfEffects";
import type { SplitChange, WhatIfAnswer, WhatIfAnswerSubject } from "../models/WhatIfPage";
import { isSavingsBucket } from "./monthMixForecast";

// A move under one point rounds away on screen, so it isn't a change to highlight.
const MIN_SPLIT_CHANGE_POINTS = 1;

function lastYearOf(yearly: Record<number, number>): number {
  return Math.max(...Object.keys(yearly).map(Number));
}

function readingOf(effects: WhatIfEffects): { subject: WhatIfAnswerSubject; figures: EffectFigures } {
  if (effects.together) {
    const names = effects.together.scenarioIds.map((id) => effects.whatIfs.find((w) => w.scenarioId === id)?.name ?? "");
    return { subject: { kind: "together", names }, figures: effects.together };
  }
  const first = effects.whatIfs[0];
  if (first) return { subject: { kind: "one", name: first.name }, figures: first };
  return { subject: { kind: "plan" }, figures: effects.plan };
}

/** Together when chosen, else the first what-if, else the plan */
export function whatIfAnswer(effects: WhatIfEffects): WhatIfAnswer {
  const { subject, figures } = readingOf(effects);
  const lastYear = lastYearOf(figures.yearlyNetWorth);
  const lastNetWorth = figures.yearlyNetWorth[lastYear];
  const planLast = effects.plan.yearlyNetWorth[lastYear];
  return {
    subject,
    leftMonthly: figures.leftMonthly,
    from: figures.from && figures.from > effects.thisMonth ? figures.from : null,
    belowZeroYear: figures.belowZeroYear,
    lastYear,
    lastNetWorth,
    versusPlan: subject.kind === "plan" || planLast === undefined ? null : lastNetWorth - planLast,
  };
}

function moved(before: BucketSplitShare, after: BucketSplitShare): number {
  return before.share === null || after.share === null ? 0 : after.share - before.share;
}

// Over a ceiling or under a floor, read in whole points as the page shows them.
function outsideLine(share: number, line: number, isFloor: boolean): boolean {
  return isFloor ? Math.round(share) < line : Math.round(share) > line;
}

/** The bucket a what-if moves most; `from` is the month its recurring lines all run, where a crossing of the standard is read from */
export function splitChange(split: { before: BucketSplitShare[]; after: BucketSplitShare[] }, from: string | null = null): SplitChange | null {
  const pairs = split.after.map((after) => ({ after, before: split.before.find((b) => b.bucket === after.bucket) ?? after }));
  const most = pairs.reduce<(typeof pairs)[number] | null>((best, pair) => (!best || Math.abs(moved(pair.before, pair.after)) > Math.abs(moved(best.before, best.after)) ? pair : best), null);
  if (!most || Math.abs(moved(most.before, most.after)) < MIN_SPLIT_CHANGE_POINTS) return null;
  const isFloor = isSavingsBucket(most.after.bucket);
  const { line } = most.after;
  const crosses = outsideLine(most.before.share!, line, isFloor) !== outsideLine(most.after.share!, line, isFloor);
  return {
    bucket: most.after.bucket,
    before: most.before.share!,
    after: most.after.share!,
    line,
    isFloor,
    crosses,
    from: crosses ? from : null,
  };
}

/** A line's own months clipped to its what-if's; a one-time line runs its one month */
export function lineMonths(item: Pick<ForecastItem, "frequency" | "target_month" | "end_month">, scenario: Pick<Scenario, "start_month" | "end_month">): { from: string; until: string | null } {
  const start = item.target_month ?? scenario.start_month;
  const from = start > scenario.start_month ? start : scenario.start_month;
  if (item.frequency === "once") return { from: start, until: start };
  const ends = [item.end_month, scenario.end_month].filter((month): month is string => !!month).sort();
  return { from, until: ends[0] ?? null };
}
