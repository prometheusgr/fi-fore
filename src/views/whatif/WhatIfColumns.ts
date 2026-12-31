/** What-if's columns (#2466): the plan, each chosen what-if and Together, one key each for the chart, the splits and the table */

import type { EffectFigures } from "../../models/WhatIfEffects";
import { TOGETHER_KEY, type WhatIfPageData } from "../../models/WhatIfPage";
import type { NetWorthLineStyle } from "../components/NetWorthChart";
import { formatMoney } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";

export const PLAN_KEY = "plan";
const MINUS = "−";

export interface WhatIfColumn {
  key: string;
  label: string;
  // Under the name: what's in the plan, or whether it's being tried and from when.
  sub: string;
  style: NetWorthLineStyle;
  figures: EffectFigures;
  // On a phone one what-if shows at a time against the plan.
  phoneHidden: boolean;
}

/** Whole dollars with a true minus */
export function signedDollars(amount: number): string {
  const text = formatMoney(Math.abs(amount), { whole: true });
  return amount < 0 && text !== "$0" ? `${MINUS}${text}` : text;
}

export function joinAnd(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function planSub(data: WhatIfPageData): string {
  const inPlan = data.whatIfs.filter((w) => w.is_active).map((w) => w.name);
  return inPlan.length ? `${joinAnd(inPlan)} included` : "Your plan items";
}

function whatIfSub(inPlan: boolean, from: string | null, thisMonth: string): string {
  if (inPlan) return "In the plan";
  return from && from > thisMonth ? `Trying · from ${formatMonthDisplay(from)}` : "Trying";
}

export function columnsOf(data: WhatIfPageData): WhatIfColumn[] {
  const { effects } = data;
  const plan: WhatIfColumn = { key: PLAN_KEY, label: "Plan as it is", sub: planSub(data), style: "solid", figures: effects.plan, phoneHidden: false };
  const whatIfs = effects.whatIfs.map((w, i) => ({
    key: String(w.scenarioId),
    label: w.name,
    sub: whatIfSub(w.inPlan, w.from, data.thisMonth),
    style: "dashed" as const,
    figures: w,
    phoneHidden: i > 0,
  }));
  const together = effects.together
    ? [{ key: TOGETHER_KEY, label: effects.whatIfs.map((w) => w.name).join(" + "), sub: "Together", style: "dotted" as const, figures: effects.together, phoneHidden: true }]
    : [];
  return [plan, ...whatIfs, ...together];
}

/** The class that keeps a column off a phone until it is picked */
export function phoneClass(column: WhatIfColumn): string {
  return column.phoneHidden ? " is-phone-hidden" : "";
}
