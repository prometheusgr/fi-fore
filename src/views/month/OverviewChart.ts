import { yearPageUrl } from "../../models/YearPage";
import type { MonthTrends, TrendMonth } from "../../models/MonthTrends";
import { escapeHtml, jsonAttr } from "../BaseView";
import { bucketColor } from "../components/BucketColor";
import { readsFromPlan, shortMonth, whole } from "./monthLabels";

function bucketAmount(month: TrendMonth, bucket: string, source: "actual" | "plan"): number | null {
  const split = month.split[source];
  if (!split || (source === "actual" && month.kind === "ahead")) return null;
  return split.find((s) => s.bucket === bucket)?.amount ?? 0;
}

function seriesOf(trends: MonthTrends, bucket: string | undefined): { actual: (number | null)[]; plan: number[] } {
  if (!bucket) return { actual: trends.months.map(() => null), plan: trends.months.map(() => 0) };
  return {
    actual: trends.months.map((month) => bucketAmount(month, bucket, "actual")),
    plan: trends.months.map((month) => bucketAmount(month, bucket, "plan") ?? 0),
  };
}

// Each category's months, behind as spent and from this month on as planned, for the line a highlighted row draws.
function categorySeries(trends: MonthTrends): Record<string, (number | null)[]> {
  const series: Record<string, (number | null)[]> = {};
  for (const category of [...trends.categories, ...trends.groups.filter((group) => group.children.length > 0)]) {
    const byMonth = new Map(category.months.map((m) => [m.month, m]));
    series[category.category] = trends.months.map((month) => {
      const figures = byMonth.get(month.month);
      if (!figures) return null;
      return readsFromPlan(month) ? figures.plan : figures.actual;
    });
  }
  return series;
}

function chartData(trends: MonthTrends): string {
  const [needs, wants] = trends.lines.filter((line) => !/^savings$/i.test(line.bucket));
  const needsSeries = seriesOf(trends, needs?.bucket);
  const wantsSeries = seriesOf(trends, wants?.bucket);
  const data: Record<string, unknown> = {
    months: trends.months.map((month) => shortMonth(month.month, trends.thisMonth)),
    "month-keys": trends.months.map((month) => month.month),
    "money-in": trends.months.map((month) => (readsFromPlan(month) ? month.plan.moneyIn : month.actual?.moneyIn ?? null)),
    needs: needsSeries.actual,
    "needs-plan": needsSeries.plan,
    wants: wantsSeries.actual,
    "wants-plan": wantsSeries.plan,
    saved: trends.months.map((month) => (readsFromPlan(month) ? month.plan.saved : month.actual?.saved ?? null)),
    cash: trends.months.map((month) => month.cashAtEnd),
    categories: categorySeries(trends),
    buckets: [needs?.bucket ?? "Needs", wants?.bucket ?? "Wants"],
    "bucket-colors": [bucketColor(needs?.bucket ?? "Needs", needs?.colorCode), bucketColor(wants?.bucket ?? "Wants", wants?.colorCode)],
  };
  return Object.entries(data)
    .map(([key, value]) => `data-${key}="${jsonAttr(value)}"`)
    .join(" ");
}

function keyItem(swatchClass: string, label: string, color = ""): string {
  const style = color ? ` style="background:${color}"` : "";
  return `<span class="month-key-item"><span class="${swatchClass}"${style} aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

function renderKey(trends: MonthTrends): string {
  const spending = trends.lines.filter((line) => !/^savings$/i.test(line.bucket));
  return `<p class="month-key" data-testid="month-overview-key">
      ${keyItem("month-key-line is-money-in", "Money in")}
      ${spending.map((line) => keyItem("month-key-swatch", line.bucket, bucketColor(line.bucket, line.colorCode))).join("")}
      ${keyItem("month-key-line is-saved", "Saved")}
      ${keyItem("month-key-line is-cash", "Cash at month end, right axis")}
      <span class="month-key-item is-forecast">plan as outline, dashed ahead</span>
    </p>`;
}

function chartSentence(trends: MonthTrends): string {
  const current = trends.months.find((month) => month.kind === "current");
  if (!current) return "";
  const spent = current.actual?.spent ?? 0;
  return `This month ${whole(spent)} spent so far of ${whole(current.plan.spent)} planned. Hover a month to find it in the table, or a category row to draw its line here.`;
}

function chartLabel(trends: MonthTrends): string {
  const first = trends.months[0];
  const last = trends.months[trends.months.length - 1];
  if (!first || !last) return "Monthly overview";
  return `Money in, Needs, Wants, saved and cash at month end from ${shortMonth(first.month, trends.thisMonth)} to ${shortMonth(last.month, trends.thisMonth)}; the months side by side table holds the figures.`;
}

/** The monthly overview chart, restyled: money in, Needs and Wants against plan, saved and cash at month end */
export function renderOverviewChart(trends: MonthTrends): string {
  const currentIndex = trends.months.findIndex((month) => month.kind === "current");
  const chargesUrl = yearPageUrl(Number(trends.thisMonth.slice(0, 4)));
  return `<section class="card month-card" data-testid="month-overview-chart" aria-labelledby="month-overview-title">
    <div class="month-card-head"><h2 class="month-card-title" id="month-overview-title">Monthly overview</h2>
      <a class="month-card-link" href="${escapeHtml(chargesUrl)}" hx-get="${escapeHtml(chargesUrl)}" hx-target="#main" hx-push-url="true" data-testid="month-charges-link">Plan per month: Outlook ›</a></div>
    ${renderKey(trends)}
    <p class="month-sentence">${escapeHtml(chartSentence(trends))}</p>
    <div class="month-overview-frame">
      <canvas data-testid="month-overview-canvas" role="img" aria-label="${escapeHtml(chartLabel(trends))}" data-current-index="${currentIndex}" ${chartData(trends)}></canvas>
    </div>
  </section>`;
}
