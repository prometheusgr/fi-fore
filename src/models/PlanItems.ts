/** Plan items, decisions first (P4, #2462): each plan line's state for the period month, the answer card and the page's choices */

import type { ForecastItem } from "./Forecast";
import type { RecurringProposal } from "./RecurringProposal";
import type { CategoryWithPath } from "./Category";
import type { Scenario } from "./Scenario";
import { EVERY_N_MONTHS } from "../utils/forecastApplicability";

export type PlanShow = "off-plan" | "suggested" | "not-seen" | "matched" | "not-due" | "history";

export const PLAN_SHOWS: PlanShow[] = ["off-plan", "suggested", "not-seen", "matched", "not-due", "history"];

export function parsePlanShow(value: unknown): PlanShow | undefined {
  return PLAN_SHOWS.find((show) => show === value);
}

export type PlanGrouping = "state" | "bucket" | "frequency";

export const PLAN_GROUPINGS: PlanGrouping[] = ["state", "bucket", "frequency"];

export const DEFAULT_PLAN_GROUPING: PlanGrouping = "state";

export const PLAN_GROUPING_KEY = "plan_items.group";

export function parsePlanGrouping(value: unknown): PlanGrouping | null {
  return PLAN_GROUPINGS.find((grouping) => grouping === value) ?? null;
}

export interface PlanDrift {
  direction: "over" | "under";
  gap: number;
  average: number;
  monthsRunning: number;
}

/** What a plan line did in the period month, or why it needs a decision */
export type PlanLineStatus =
  | { kind: "off-plan"; drift: PlanDrift; newAmount: number }
  | { kind: "suggested"; transactionId: number; description: string; amount: number; delayedFrom?: string }
  | { kind: "matched"; date?: string }
  | { kind: "budget"; spent: number; soFar: boolean }
  | { kind: "reviewed" }
  | { kind: "not-seen"; delayedFrom?: string }
  | { kind: "upcoming" }
  | { kind: "delayed"; to: string }
  | { kind: "skipped" }
  | { kind: "not-due"; next: string | null }
  | { kind: "unavailable" }
  | { kind: "what-if"; scenarioId: number; scenarioName: string };

export type PlanLineState = Exclude<PlanShow, "history"> | "what-if";

export function planLineState(status: PlanLineStatus): PlanLineState {
  switch (status.kind) {
    case "off-plan":
    case "suggested":
    case "what-if":
      return status.kind;
    case "matched":
    case "budget":
    case "reviewed":
      return "matched";
    case "not-seen":
    case "upcoming":
    case "unavailable":
      return "not-seen";
    default:
      return "not-due";
  }
}

export interface PlanLine {
  item: ForecastItem;
  status: PlanLineStatus;
  // Signed, an average month over the year from the period month; a yearly bill spread over 12.
  monthly: number;
  // The next 12 months it lands in, only on a line that skips months.
  lands?: string[];
  bucket?: string;
  bucketColor?: string;
  // The name shown in place of the item's own, as "Food, other" beside subcategory budgets (#2556).
  label?: string;
  // Earlier amounts Change from kept on history lines, oldest first (#2546).
  earlier?: { amount: number; until: string }[];
}

export interface PlanGroup {
  key: string;
  lines: PlanLine[];
  // Signed, the lines' average month together.
  monthly: number;
}

export interface PlanSplitShare {
  bucket: string;
  amount: number;
  // Percent of money in; null with no money in.
  share: number | null;
  line: number;
  colorCode?: string;
}

/** The plan in an average month against the Budget Rules lines; what money in no line spends is its own share */
export interface PlanSplit {
  moneyIn: number;
  buckets: PlanSplitShare[];
  noPlanLine: number;
  noPlanShare: number | null;
}

/** The answer card: the decisions, the split, and the month's four facts */
export interface PlanAnswer {
  offPlan: number;
  suggested: number;
  moneyIn: number;
  plannedOut: number;
  // Money in the month's lines leave unspent.
  leftOver: number;
  yearlyBills: number;
  split: PlanSplit | null;
}

export type PlanShowCounts = Record<PlanShow, number>;

export interface PlanItemsFilters {
  q?: string;
  accountType?: string;
  frequency?: string;
  category?: string;
}

export interface PlanItemsOutcome {
  added?: number[];
  dismissed?: { key: string; label: string };
}

/** One month behind Update plan's number: the category's spend, this month so far */
export interface UpdatePlanBar {
  month: string;
  actual: number;
  soFar: boolean;
}

export type UpdatePlanChoiceKey = "charge" | "average" | "highest";

/** A new amount Update plan offers, signed as the line; months names the run it reads */
export interface UpdatePlanChoice {
  key: UpdatePlanChoiceKey;
  amount: number;
  months: string[];
}

/** Update plan (#2464): the months behind the line's number and the short choice of a new amount from a month */
export interface UpdatePlanData {
  item: ForecastItem;
  label: string;
  bars: UpdatePlanBar[];
  // The monthly plan the bars stand against; null without drift.
  plan: number | null;
  drift: PlanDrift | null;
  choices: UpdatePlanChoice[];
  otherAmount: number;
  from: string;
  thisMonth: string;
}

export interface PlanItemsPageData {
  month: string;
  today: string;
  grouping: PlanGrouping;
  show?: PlanShow;
  includeWhatIf: boolean;
  filters: PlanItemsFilters;
  // Every line the filters keep; the Show chip narrows what's drawn, not the counts.
  lines: PlanLine[];
  // The lines the Show chip keeps, grouped as Group asks.
  groups: PlanGroup[];
  history: RecurringProposal[];
  counts: PlanShowCounts;
  answer: PlanAnswer;
  planCount: number;
  categories: CategoryWithPath[];
  scenarios: Scenario[];
  outcome?: PlanItemsOutcome;
  assign?: { amount: number; month: string; category?: string };
  // Arrived from Month's Update plan (#2464): a way back, and the line whose dialog opens.
  backTo?: "month";
  openUpdate?: number;
}

/** How often a plan item runs, as Filters and the Frequency grouping name it */
export const FREQUENCY_OPTIONS: [string, string][] = [
  ["monthly", "Monthly"],
  [EVERY_N_MONTHS, "Every few months"],
  ["quarterly", "Quarterly"],
  ["yearly", "Yearly"],
  ["once", "One-time"],
];
