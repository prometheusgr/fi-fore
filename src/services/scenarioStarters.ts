import { planItemLabel, type ForecastItem } from "../models/Forecast";
import {
  SCENARIO_STARTERS,
  type ResolvedScenarioStarter,
  type ScenarioStarterLine,
  type StarterItem,
  type StarterLine,
  type StarterPlanMatch,
} from "../models/ScenarioStarter";
import { forecastAppliesToMonth, monthsBetweenOccurrences } from "../utils/forecastApplicability";
import { addMonths } from "../utils/dateUtils";

type PlanItem = Pick<ForecastItem, "category" | "amount" | "frequency" | "target_month" | "end_month" | "interval_months" | "scenario_id" | "title" | "notes">;

const lower = (text: string | null | undefined) => (text ?? "").trim().toLowerCase();

// The starter tree's home and car leaves (STARTER_TREE), and the names banks and older seeds give them.
const HOME_CATEGORIES = new Set(["rent", "home mortgage", "mortgage", "mortgages"]);
const CAR_CATEGORIES = new Set(["automotive", "auto payment", "car payment", "auto loan", "car loan"]);
const FUEL_CATEGORIES = new Set(["gasoline/fuel", "gas & fuel", "gas", "fuel"]);
const CAR_WORDS = /\b(car|auto|vehicle|truck)\b/i;

const isMonthly = (item: PlanItem) => item.frequency === "monthly";
const namedForCar = (item: PlanItem) => CAR_WORDS.test(`${item.title ?? ""} ${item.notes ?? ""}`);

const MATCHES: Record<StarterPlanMatch, (item: PlanItem) => boolean> = {
  home: (item) => HOME_CATEGORIES.has(lower(item.category)),
  "car-payment": (item) => (CAR_CATEGORIES.has(lower(item.category)) && isMonthly(item)) || (lower(item.category) === "loans" && namedForCar(item)),
  fuel: (item) => FUEL_CATEGORIES.has(lower(item.category)),
  "car-insurance": (item) => lower(item.category) === "auto insurance" || (lower(item.category) === "insurance" && namedForCar(item)),
  "car-upkeep": (item) => CAR_CATEGORIES.has(lower(item.category)) && !isMonthly(item),
};

/** The plan's own recurring spending still running in `month`: what a lever can set itself against */
export function starterPlanItems<T extends PlanItem>(items: readonly T[], month: string): T[] {
  return items.filter(
    (item) => !item.scenario_id && item.amount < 0 && item.frequency !== "once" && !item.interval_months && (!item.end_month || item.end_month >= month),
  );
}

// The item's first due month from `month` on: null when it is `month` itself, undefined when it never comes again.
function nextDueMonth(item: PlanItem, month: string): string | null | undefined {
  if (item.target_month && item.target_month > month) return item.target_month;
  const interval = monthsBetweenOccurrences(item) ?? 1;
  for (let i = 0; i < interval; i++) {
    const candidate = addMonths(month, i);
    if (forecastAppliesToMonth(item, candidate, item.target_month || candidate)) return i === 0 ? null : candidate;
  }
  return undefined;
}

interface ResolveContext {
  categoryOf: (name: string) => string;
  plan: PlanItem[];
  month: string;
}

const replacement = (line: ScenarioStarterLine) => (line.replacedBy ? { replacedBy: line.replacedBy } : {});

function emptyLine(line: ScenarioStarterLine, category: string): StarterLine {
  return { label: line.label, category, frequency: line.frequency, direction: line.direction, amount: 0, month: null, endMonth: null, ...replacement(line) };
}

function stopLines(line: ScenarioStarterLine, matched: PlanItem[], context: ResolveContext): StarterLine[] {
  const lines = matched.flatMap((item): StarterLine[] => {
    const due = nextDueMonth(item, context.month);
    if (due === undefined || (due && item.end_month && due > item.end_month)) return [];
    const label = matched.length > 1 ? `${line.label} (${planItemLabel(item)})` : line.label;
    return [{ label, category: item.category, frequency: item.frequency, direction: line.direction, amount: Math.abs(item.amount), month: due, endMonth: item.end_month ?? null, ...replacement(line) }];
  });
  return lines.length ? lines : [emptyLine(line, context.categoryOf(line.category))];
}

function resolveLine(line: ScenarioStarterLine, context: ResolveContext): StarterLine[] {
  const matched = line.match ? context.plan.filter(MATCHES[line.match]) : [];
  if (line.fill === "stop") return stopLines(line, matched, context);
  return [emptyLine(line, matched[0]?.category ?? context.categoryOf(line.category))];
}

function firstToFill(lines: StarterLine[]): ResolvedScenarioStarter["opens"] {
  const unfilled = lines.filter((line) => line.category && line.amount === 0);
  const line = unfilled.find((l) => l.direction === "out") ?? unfilled[0];
  return line ? { title: line.label, sign: line.direction === "in" ? 1 : -1 } : null;
}

/** Each starter's lines as they open from `month`: the household's category spelling (blank when deleted), a lever's from its matching plan items (#2579) */
export function resolveScenarioStarters(categoryNames: readonly string[], planItems: readonly PlanItem[] = [], month = ""): ResolvedScenarioStarter[] {
  const stored = new Map(categoryNames.map((name) => [lower(name), name]));
  const context: ResolveContext = {
    categoryOf: (name) => stored.get(lower(name)) ?? "",
    plan: month ? starterPlanItems(planItems, month) : [],
    month,
  };
  return SCENARIO_STARTERS.map((starter) => {
    const lines = starter.lines.flatMap((line) => resolveLine(line, context));
    const items = starterScenarioItems(lines, month);
    return { ...starter, lines, items, opens: firstToFill(lines) };
  });
}

/** A starter's lines as POST /api/scenarios takes them, from `month`; a line without a category waits for the picker */
export function starterScenarioItems(lines: readonly StarterLine[], month: string): StarterItem[] {
  return lines
    .filter((line) => line.category)
    .map((line) => ({
      category: line.category,
      title: line.label,
      amount: line.direction === "in" || line.amount === 0 ? line.amount : -line.amount,
      frequency: line.frequency,
      target_month: line.month ?? month,
      ...(line.endMonth ? { end_month: line.endMonth } : {}),
    }));
}

/** Each starter line's title and the way its money goes: a $0 line keeps no sign, so its form reads it back by title */
export function starterLineSigns(starters: readonly ResolvedScenarioStarter[]): Record<string, 1 | -1> {
  return Object.fromEntries(starters.flatMap((starter) => starter.lines.map((line) => [line.label, line.direction === "in" ? 1 : -1] as const)));
}
