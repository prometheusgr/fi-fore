/** What-if, the long view first (W5, #2466): the chosen what-ifs, their figures and lines, the answer and each split's change */

import type { ForecastItem } from "./Forecast";
import type { Scenario } from "./Scenario";
import type { ResolvedScenarioStarter } from "./ScenarioStarter";
import type { CategoryWithPath } from "./Category";
import type { WhatIfEffects } from "./WhatIfEffects";

export interface WhatIfLineData {
  item: ForecastItem;
  // Signed, an average month while it runs; 0 for a one-time line.
  monthly: number;
  // The months the line runs, its own clipped to its what-if's.
  from: string;
  until: string | null;
}

/** A what-if in the plan: the months it counts, shown only where they narrow its own, and where Take out starts */
export interface WhatIfInPlan {
  from: string | null;
  until: string | null;
  // Null once its months in the plan are behind it: there is nothing left to take out.
  takeOutFrom: string | null;
}

/** A plan item A plan item changes… can set against the plan: one of the plan's own that comes due while the what-if runs (#2748) */
export interface WhatIfPlanItemChoice {
  id: number;
  label: string;
  category: string;
  amount: number;
  frequency: ForecastItem["frequency"];
  interval_months: number | null;
  target_month: string | null;
  end_month: string | null;
}

export type PlanItemChange = "stop" | "amount";

export const PLAN_ITEM_CHANGES: readonly PlanItemChange[] = ["stop", "amount"];

/** The new line Changes to a new amount opens, unsaved, its amount left to type and saved the way the old one's money went */
export interface PlanItemReplacement {
  scenario_id: number;
  category: string;
  title: string;
  frequency: ForecastItem["frequency"];
  interval_months: number | null;
  target_month: string;
  end_month: string | null;
  account_type: ForecastItem["account_type"] | null;
  card_account_id: number | null;
  sign: 1 | -1;
}

export interface WhatIfGroup {
  scenario: Scenario;
  lines: WhatIfLineData[];
  // Null while it is being tried.
  plan: WhatIfInPlan | null;
  planItems: WhatIfPlanItemChoice[];
}

/** Add to plan… on a column, or Add both… on Together: the what-ifs it adds, from their first month (#2467) */
export interface WhatIfPlanAdd {
  ids: number[];
  names: string[];
  lines: number;
  from: string;
}

export type WhatIfAnswerSubject = { kind: "plan" } | { kind: "one"; name: string } | { kind: "together"; names: string[] };

/** What the answer line reads: whatever the figures say, below $0 or not */
export interface WhatIfAnswer {
  subject: WhatIfAnswerSubject;
  leftMonthly: number;
  // Shown only when it starts after this month.
  from: string | null;
  belowZeroYear: number | null;
  lastYear: number;
  lastNetWorth: number;
  // Last year's net worth against the plan's; null for the plan itself.
  versusPlan: number | null;
}

/** The bucket a what-if moves most, against its standard */
export interface SplitChange {
  bucket: string;
  before: number;
  after: number;
  line: number;
  // Savings reads as a floor; the others as a ceiling.
  isFloor: boolean;
  // The share moves from one side of its standard to the other (#2579).
  crosses: boolean;
  // The month a crossing is read from, when the what-if's recurring lines all run (its average month); null with no crossing.
  from: string | null;
}

export interface WhatIfPageData {
  thisMonth: string;
  // Where a new what-if starts by default: next month.
  newWhatIfMonth: string;
  whatIfs: Scenario[];
  compare: number[];
  together: boolean;
  effects: WhatIfEffects;
  groups: WhatIfGroup[];
  answer: WhatIfAnswer;
  // Keyed by what-if id, and "together".
  splitChanges: Record<string, SplitChange | null>;
  starters: ResolvedScenarioStarter[];
  // Starter line titles and the way their money goes, for a $0 line opened by hand (#2579).
  lineSigns: Record<string, 1 | -1>;
  categories: CategoryWithPath[];
  // Keyed like the columns: each what-if being tried, and "together" when two or more are.
  planAdds: Record<string, WhatIfPlanAdd>;
  // The months Add to plan and Take out of the plan offer, from this one on.
  planMonths: string[];
}

// Five years of months to choose from, the comparison's middle horizon.
export const PLAN_MONTH_CHOICES = 60;

export const TOGETHER_KEY = "together";

export const WHAT_IF_PAGE = "/api/scenarios";

/** The page's address for a choice; an empty compare is kept, so it shows the plan alone */
export function whatIfPageUrl(choice: { compare: number[]; together: boolean }): string {
  const together = choice.together && choice.compare.length >= 2 ? "&together=1" : "";
  return `${WHAT_IF_PAGE}?compare=${choice.compare.join(",")}${together}`;
}
