import type { MoneyFlows, MonthTrends, TrendMonth, TrendReading, TrendReadingKind } from "../../models/MonthTrends";
import { escapeHtml, formatMoney } from "../BaseView";
import { htmxLink } from "../components/MonthLensBar";
import { renderSparkline } from "./Sparkline";
import { readsFromPlan, whole } from "./monthLabels";

type FlowLine = "moneyIn" | "spent" | "saved";

interface FlowRow {
  line: FlowLine;
  label: string;
  reading: TrendReadingKind;
  stroke: string;
}

const FLOW_ROWS: FlowRow[] = [
  { line: "moneyIn", label: "Money in", reading: "moneyIn", stroke: "var(--accent)" },
  { line: "spent", label: "Spent", reading: "spending", stroke: "var(--needs)" },
  { line: "saved", label: "Saved", reading: "saved", stroke: "var(--savings)" },
];

const SPARK = { width: 120, height: 32 };

// A month's figure for the trend: what happened behind, the plan from this month on, so a part month never reads as a dip.
function trendValue(month: TrendMonth, line: FlowLine): number | null {
  const flows: MoneyFlows | null = readsFromPlan(month) ? month.plan : month.actual;
  return flows ? flows[line] : null;
}

function readingOf(readings: TrendReading[], kind: TrendReadingKind): TrendReading | undefined {
  return readings.find((reading) => reading.kind === kind);
}

function fallbackSentence(row: FlowRow, current: TrendMonth | undefined): string {
  if (!current) return "";
  const soFar = current.actual ? current.actual[row.line] : 0;
  return `${row.label} ${whole(soFar)} so far this month, ${whole(current.plan[row.line])} planned.`;
}

function unplannedLink(row: FlowRow, current: TrendMonth | undefined): string {
  if (row.line !== "spent" || !current) return "";
  const url = `/api/transactions?${new URLSearchParams({ unplanned: "1", month: current.month }).toString()}`;
  return `<p class="month-sentence">${htmxLink(url, 'data-testid="month-unplanned-link"', "Unplanned this month ›")}</p>`;
}

function renderFlow(row: FlowRow, trends: MonthTrends, current: TrendMonth | undefined): string {
  const values = trends.months.map((month) => trendValue(month, row.line));
  const plan = trends.months.map((month) => month.plan[row.line]);
  const soFar = current?.actual ? whole(current.actual[row.line]) : whole(0);
  const sentence = readingOf(trends.readings, row.reading)?.text ?? fallbackSentence(row, current);
  return `<li class="month-flow" data-line="${row.line}" data-testid="month-flow-${row.line}">
      <div class="month-flow-head"><span class="month-flow-label">${row.label}</span>
        <span class="month-flow-figure">${soFar}<span class="month-flow-plan is-forecast"> / ${whole(current?.plan[row.line] ?? 0)}</span></span></div>
      ${renderSparkline(values, { ...SPARK, stroke: row.stroke, plan })}
      <p class="month-sentence">${escapeHtml(sentence)}</p>
      ${unplannedLink(row, current)}
    </li>`;
}

/** Money in, spent and saved month by month against the plan, each with its sentence */
export function renderMoneyTrend(trends: MonthTrends): string {
  const current = trends.months.find((month) => month.kind === "current");
  return `<section class="card month-card" data-testid="month-money-trend" aria-labelledby="month-money-title">
    <div class="month-card-head"><h2 class="month-card-title" id="month-money-title">Money</h2><span class="month-card-note">this month so far / plan</span></div>
    <ul class="month-flows">${FLOW_ROWS.map((row) => renderFlow(row, trends, current)).join("")}</ul>
  </section>`;
}

function cashSentences(readings: TrendReading[], current: TrendMonth | undefined): string[] {
  const said = (["cash", "dip"] as const).map((kind) => readingOf(readings, kind)?.text).filter((text): text is string => Boolean(text));
  if (said.length > 0) return said;
  if (current?.cashAtEnd === null || current?.cashAtEnd === undefined) return ["Add an account balance to see cash at month end."];
  return [`Cash at month end planned at ${whole(current.cashAtEnd)} this month.`];
}

/** Cash at month end, behind from balances and ahead from the plan, with its sentence */
export function renderCashTrend(trends: MonthTrends): string {
  const current = trends.months.find((month) => month.kind === "current");
  const values = trends.months.map((month) => month.cashAtEnd);
  const figure = current?.cashAtEnd === null || current?.cashAtEnd === undefined ? "" : `<span class="month-flow-figure is-forecast">${formatMoney(current.cashAtEnd, { whole: true })}</span>`;
  return `<section class="card month-card" data-testid="month-cash-trend" aria-labelledby="month-cash-title">
    <div class="month-card-head"><h2 class="month-card-title" id="month-cash-title">Cash at month end</h2>${figure}</div>
    ${renderSparkline(values, { width: 240, height: 40, stroke: "var(--accent)" })}
    ${cashSentences(trends.readings, current).map((text) => `<p class="month-sentence">${escapeHtml(text)}</p>`).join("")}
  </section>`;
}
