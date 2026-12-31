import type { ForecastItem } from "./Forecast";

// A goal names an amount by a month; its plan item carries the monthly amount (#2301).
export interface SavingsGoal {
  id: number;
  name: string;
  amount: number;
  target_month: string;
  account_id: number | null;
  forecast_id: number | null;
}

export interface SavingsGoalInput {
  name: string;
  amount: number;
  target_month: string;
  category: string;
  account_id: number | null;
}

// A name longer than this is a paste, not a goal.
export const MAX_GOAL_NAME_LENGTH = 100;

export type GoalPlanItem = Pick<ForecastItem, "amount" | "frequency" | "interval_months" | "end_month">;

export type GoalStatus = "on-pace" | "past-plan-end" | "reached" | "no-plan-item";

export interface GoalProgress {
  saved: number;
  left: number;
  monthlyPace: number | null;
  reachedMonth: string | null;
  status: GoalStatus;
  planEndMonth: string | null;
}

export interface GoalPreview {
  monthly: number | null;
  firstMonth: string;
  months: number;
}

export interface GoalRestatement {
  changes: boolean;
  from: { monthly: number | null; endMonth: string | null };
  to: { monthly: number; endMonth: string };
}

export interface SavingsGoalView {
  goal: SavingsGoal;
  category: string | null;
  accountName: string | null;
  progress: GoalProgress;
}
