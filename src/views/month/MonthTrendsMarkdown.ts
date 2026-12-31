import type { CategoryTrend, MonthTrends, TrendMonth } from "../../models/MonthTrends";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { moneyDefinition, whole } from "./monthLabels";
import { wantsMarkdown } from "./WantsWhereItGoes";

interface Figures {
  actual: number | null;
  plan: number;
}

function cell(month: TrendMonth, figures: Figures): string {
  if (month.kind === "ahead") return whole(figures.plan);
  const actual = figures.actual === null ? "—" : whole(figures.actual);
  return month.kind === "current" ? `${actual} / ${whole(figures.plan)}` : actual;
}

function heading(month: TrendMonth): string {
  const name = formatMonthDisplay(month.month, "short");
  if (month.kind === "current") return `${name} (so far / plan)`;
  return month.kind === "ahead" ? `${name} (plan)` : name;
}

function row(label: string, cells: string[]): string {
  return `| ${[label.replace(/\|/g, "\\|"), ...cells].join(" | ")} |`;
}

function categoryRow(category: CategoryTrend, months: TrendMonth[], indent = ""): string {
  const byMonth = new Map(category.months.map((m) => [m.month, m]));
  return row(`${indent}${category.category}`, months.map((month) => cell(month, byMonth.get(month.month) ?? { actual: null, plan: 0 })));
}

const MONEY: { line: "moneyIn" | "spent" | "saved"; label: string }[] = [
  { line: "moneyIn", label: "Money in" },
  { line: "spent", label: "Spent" },
  { line: "saved", label: "Saved" },
];

/** Month's trends as Markdown: the readings, the months side by side, then where Wants went */
export function monthTrendsMarkdown(trends: MonthTrends): string {
  const months = trends.months;
  const lines = [
    `# Trends, ${formatMonthDisplay(trends.thisMonth, "long")} (${trends.range} months)`,
    "",
    moneyDefinition(trends.accountTypes),
    "",
    ...trends.readings.map((reading) => `- ${reading.text}`),
    "",
    row("Line", months.map(heading)),
    `|${" --- |".repeat(months.length + 1)}`,
    ...MONEY.map((money) => row(money.label, months.map((month) => cell(month, { actual: month.actual ? month.actual[money.line] : null, plan: month.plan[money.line] })))),
    ...trends.groups.flatMap((group) => [categoryRow(group, months), ...group.children.map((child) => categoryRow(child, months, "↳ "))]),
    "",
    ...wantsMarkdown(trends.wants),
  ];
  return lines.join("\n");
}
