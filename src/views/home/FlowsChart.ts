import type { CategoryWithPath } from "../../models/Category";
import type { MonthlySummaryColumn, UnifiedMonthlySummaryData } from "../../models/MonthlySummary";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { escapeHtml, formatMoney, jsonAttr } from "../BaseView";
import { getMonthlyColumns, sumTopLevelCategories } from "./monthlyColumns";

export type FlowWhen = "past" | "now" | "plan";

/** One month of money in and out; `net` for Now runs to month end */
export interface HomeFlowMonth {
  month: string;
  when: FlowWhen;
  incomeActual: number;
  incomePlan: number;
  spendingActual: number;
  spendingPlan: number;
  net: number;
}

function flowsOf(col: MonthlySummaryColumn | undefined, data: UnifiedMonthlySummaryData, tree: CategoryWithPath[]) {
  if (!col) return { income: 0, spending: 0 };
  const { income, expense, tax } = sumTopLevelCategories(col.key, tree, data.categoryData);
  return { income, spending: expense + tax };
}

// This month's plan column holds the whole month's plan; only the part actuals haven't reached is still to come.
function toCome(plan: { income: number; spending: number }, actual: { income: number; spending: number }) {
  return { income: Math.max(0, plan.income - actual.income), spending: Math.max(0, plan.spending - actual.spending) };
}

function whenOf(month: string, currentMonth: string): FlowWhen {
  if (month === currentMonth) return "now";
  return month < currentMonth ? "past" : "plan";
}

/** Months › Overview's months, one entry each: this month's actual and plan-still-to-come columns become one Now (#1858) */
export function homeFlows(data: UnifiedMonthlySummaryData, tree: CategoryWithPath[]): HomeFlowMonth[] {
  const columns = getMonthlyColumns(data.columns, data.currentMonth);
  const months = [...new Set(columns.map((c) => c.month))];
  return months.map((month) => {
    const when = whenOf(month, data.currentMonth);
    const inMonth = columns.filter((c) => c.month === month);
    const actual = flowsOf(inMonth.find((c) => c.type !== "forecast"), data, tree);
    const plan = toCome(flowsOf(inMonth.find((c) => c.type === "forecast"), data, tree), actual);
    return {
      month,
      when,
      incomeActual: actual.income,
      incomePlan: plan.income,
      spendingActual: actual.spending,
      spendingPlan: plan.spending,
      net: actual.income + plan.income - actual.spending - plan.spending,
    };
  });
}

function shortLabel({ month, when }: HomeFlowMonth): string {
  if (when === "now") return "Now";
  const [name, year] = formatMonthDisplay(month).split(" ");
  return month.endsWith("-01") ? `${name} ’${year.slice(2)}` : name;
}

function title({ month, when }: HomeFlowMonth): string {
  const label = formatMonthDisplay(month);
  if (when === "now") return `${label} so far + plan`;
  return when === "plan" ? `${label} plan` : label;
}

function whole(amount: number): string {
  return formatMoney(amount, { whole: true });
}

function chartLabel(flows: HomeFlowMonth[]): string {
  const months = flows.map((m) => `${title(m)}: income ${whole(m.incomeActual + m.incomePlan)}, spending ${whole(m.spendingActual + m.spendingPlan)}, net ${whole(m.net)}`);
  return `Income, spending and net by month. ${months.join("; ")}`;
}

/** Income and spending bars with a net line; plan parts in the plan style, drawn by public/home-controller.js */
export function renderFlowsChart(flows: HomeFlowMonth[]): string {
  const series = (pick: (m: HomeFlowMonth) => number | string) => jsonAttr(flows.map(pick));
  const attrs = [
    `data-labels="${series(shortLabel)}"`,
    `data-titles="${series(title)}"`,
    `data-income-actual="${series((m) => m.incomeActual)}"`,
    `data-income-plan="${series((m) => m.incomePlan)}"`,
    `data-spending-actual="${series((m) => m.spendingActual)}"`,
    `data-spending-plan="${series((m) => m.spendingPlan)}"`,
    `data-net="${series((m) => m.net)}"`,
    `data-now-index="${flows.findIndex((m) => m.when === "now")}"`,
  ].join(" ");
  return `
    <p class="home-flows-key" data-testid="home-flows-key" aria-hidden="true"><span class="home-flows-swatch home-flows-swatch-income"></span>Income <span class="home-flows-swatch home-flows-swatch-spending"></span>Spending <span class="home-flows-line"></span>Net <span class="home-flows-plan">· light and dashed: plan</span></p>
    <div class="home-flows-chart">
      <canvas data-testid="home-flows-chart" role="img" aria-label="${escapeHtml(chartLabel(flows))}" ${attrs}></canvas>
    </div>`;
}

// Full width, so a fixed height keeps the bars readable without towering over the page (#1871).
export function getFlowsChartStyles(): string {
  return `
    .home-flows-chart { position: relative; height: 300px; }
    .home-flows-key { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; margin: 0 0 var(--space-2); font-size: var(--text-xs); color: var(--text-muted); }
    .home-flows-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
    .home-flows-swatch-income { background: var(--accent); }
    .home-flows-swatch-spending { margin-left: 6px; background: var(--text-muted); }
    .home-flows-line { display: inline-block; width: 16px; height: 0; margin-left: 6px; border-top: 2px solid var(--text); }
    .home-flows-plan { font-style: italic; }
  `;
}
