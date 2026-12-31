// A what-if: lines stored as plan items with its scenario_id, counted in the plan once it is active.
export interface Scenario {
  id: number;
  name: string;
  description?: string;
  is_active: boolean; // Whether this scenario should be included in forecasts
  start_month: string; // YYYY-MM format
  end_month?: string; // YYYY-MM format, optional for open-ended scenarios
  // In the plan: the month it was added from, and its last month before it was taken out (#2467).
  plan_from?: string | null;
  plan_until?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ScenarioImpact {
  scenario_id: number;
  scenario_name: string;
  month: string; // YYYY-MM format
  category: string;
  amount: number;
}

/** A what-if's place in the plan before a change, so the notice's Undo can put it back */
export interface ScenarioPlanState {
  id: number;
  is_active: boolean;
  plan_from: string | null;
  plan_until: string | null;
}

export interface ScenarioPlanChange {
  before: ScenarioPlanState[];
}

type WindowFields = Pick<Scenario, "start_month" | "end_month" | "plan_from" | "plan_until">;

function later(a: string, b: string | null | undefined): string {
  return b && b > a ? b : a;
}

function earlier(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b || null;
  if (!b) return a;
  return a < b ? a : b;
}

/** The months a what-if in the plan counts: its own, narrowed to the months it was added for */
export function planWindow(scenario: WindowFields): { start: string; end: string | null } {
  return { start: later(scenario.start_month, scenario.plan_from), end: earlier(scenario.end_month, scenario.plan_until) };
}
