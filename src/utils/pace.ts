/** Inside the noise of one shop, so a single big shop doesn't flip the wording. */
export const PACE_BAND = 0.05;

export type PaceState = "ahead" | "on" | "under";

export interface Pace {
  spentPercent: number;
  elapsedPercent: number;
  /** Absolute distance from the linear spend for today, in plan currency. */
  amount: number;
  state: PaceState;
}

/** Linear by day of month: plan * day / daysInMonth is where spending should be today. */
export function paceOf(plan: number, spent: number, day: number, daysInMonth: number): Pace | null {
  if (!(plan > 0)) return null;
  const expected = (plan * day) / daysInMonth;
  const off = spent - expected;
  const state: PaceState =
    Math.abs(off) <= plan * PACE_BAND ? "on" : off > 0 ? "ahead" : "under";
  return {
    spentPercent: Math.round((spent / plan) * 100),
    elapsedPercent: Math.round((day / daysInMonth) * 100),
    amount: Math.abs(off),
    state,
  };
}
