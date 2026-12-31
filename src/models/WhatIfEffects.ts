/** What a what-if does to the plan: the month, the 50/30/20 split and the years ahead (#2465) */

// The review's columns (#2414): the end of next year, then 5 and 10 years out.
export const NET_WORTH_HORIZON_YEARS = [1, 5, 10] as const;

// Three columns beside the plan fit at 1280 (#2466), and Together sums two or three.
export const MAX_COMPARED_WHAT_IFS = 3;

// A year holds every season's bills once, so the plan's average month is the next twelve.
export const PLAN_MONTH_WINDOW = 12;

export interface BucketSplitShare {
  bucket: string;
  // Percent of money in; null with no money in.
  share: number | null;
  // The Budget Rules standard for the bucket, in percent.
  line: number;
}

export interface NetWorthAt {
  year: number;
  netWorth: number;
}

export interface EffectFigures {
  // Plan: what it pays out in an average month. What-if: what its lines take a month while they run; below 0 gives back.
  takesMonthly: number;
  // Money in less every line going out, savings included, in an average month.
  leftMonthly: number;
  // The month all its recurring lines run; null for the plan or a what-if with none.
  from: string | null;
  split: { before: BucketSplitShare[]; after: BucketSplitShare[] };
  // One-time lines, as money paid.
  upFront: number;
  // The month its running total turns back to $0 or more after money up front; null when it never does.
  paidBackBy: string | null;
  netWorth: NetWorthAt[];
  // Net worth at the end of each year, this year first, for a chart.
  yearlyNetWorth: Record<number, number>;
  belowZeroYear: number | null;
}

export interface WhatIfEffect extends EffectFigures {
  scenarioId: number;
  name: string;
  // In the plan already, so its lines are in the plan's figures and add nothing more.
  inPlan: boolean;
}

export interface TogetherEffect extends EffectFigures {
  scenarioIds: number[];
}

export interface WhatIfEffects {
  thisMonth: string;
  plan: EffectFigures;
  whatIfs: WhatIfEffect[];
  together: TogetherEffect | null;
}

export interface WhatIfEffectsRequest {
  compare: number[];
  together: boolean;
}
