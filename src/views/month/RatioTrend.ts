import type { BucketLine, BucketShare, MonthTrends, TrendMonth, TrendReading } from "../../models/MonthTrends";
import { escapeHtml } from "../BaseView";
import { bucketColor } from "../components/BucketColor";
import { monthRelation, readsFromPlan, shortMonth } from "./monthLabels";

// A share label fits inside its segment from this width on.
const LABEL_MIN_SHARE = 8;

interface Segment {
  bucket: string;
  share: number;
  color: string;
}

function shareOf(split: BucketShare[], bucket: string): number {
  return Math.max(0, split.find((s) => s.bucket === bucket)?.share ?? 0);
}

// Savings takes what Needs and Wants leave of money in, so every bar is the whole of money in.
function segmentsOf(split: BucketShare[], lines: BucketLine[]): Segment[] {
  const spending = lines.filter((line) => !/^savings$/i.test(line.bucket));
  const shares = spending.map((line) => ({ bucket: line.bucket, share: shareOf(split, line.bucket), color: bucketColor(line.bucket, line.colorCode) }));
  const savings = lines.find((line) => /^savings$/i.test(line.bucket));
  const left = 100 - shares.reduce((sum, s) => sum + s.share, 0);
  return savings ? [...shares, { bucket: savings.bucket, share: Math.max(0, left), color: bucketColor(savings.bucket, savings.colorCode) }] : shares;
}

function splitFor(month: TrendMonth): BucketShare[] | null {
  const split = readsFromPlan(month) ? month.split.plan : month.split.actual;
  return split && split.some((s) => s.share !== null) ? split : null;
}

function renderSegments(segments: Segment[]): string {
  const total = Math.max(100, segments.reduce((sum, s) => sum + s.share, 0));
  return segments
    .map((s) => {
      const width = (s.share / total) * 100;
      const label = s.share >= LABEL_MIN_SHARE ? `<span class="month-ratio-share">${Math.round(s.share)}%</span>` : "";
      return `<span class="month-ratio-segment" style="width:${width.toFixed(2)}%;background:${s.color}">${label}</span>`;
    })
    .join("");
}

function lineTicks(lines: BucketLine[]): number[] {
  const ticks: number[] = [];
  let at = 0;
  for (const line of lines.slice(0, -1)) {
    at += line.line;
    ticks.push(at);
  }
  return ticks;
}

function renderTicks(ticks: number[]): string {
  return ticks.map((at) => `<span class="month-ratio-tick" data-testid="month-ratio-line" style="left:${at}%"></span>`).join("");
}

function spokenRow(month: TrendMonth, segments: Segment[] | null, thisMonth: string): string {
  const name = `${shortMonth(month.month, thisMonth)}${readsFromPlan(month) ? ", plan" : ""}`;
  if (!segments) return `${name}: no money in`;
  return `${name}: ${segments.map((s) => `${s.bucket} ${Math.round(s.share)}%`).join(", ")}`;
}

function renderRow(month: TrendMonth, trends: MonthTrends): string {
  const split = splitFor(month);
  const segments = split ? segmentsOf(split, trends.lines) : null;
  const plan = readsFromPlan(month);
  const when = month.kind === "current" ? "This month, plan" : monthRelation(month.month, trends.thisMonth);
  const bar = segments
    ? `<span class="month-ratio-bar" aria-hidden="true">${renderSegments(segments)}${renderTicks(lineTicks(trends.lines))}</span>`
    : `<span class="month-ratio-none">No money in</span>`;
  return `<li class="month-ratio-row${plan ? " is-forecast" : ""}" data-testid="month-ratio-row" data-month="${month.month}">
      <span class="month-ratio-month"><span class="month-name">${escapeHtml(shortMonth(month.month, trends.thisMonth))}</span><span class="month-rel">${escapeHtml(when)}</span></span>
      ${bar}<span class="sr-only">${escapeHtml(spokenRow(month, segments, trends.thisMonth))}</span>
    </li>`;
}

function renderAxis(lines: BucketLine[]): string {
  const ticks = lineTicks(lines);
  const labels = ticks.map((at) => `<span class="month-ratio-axis-label" style="left:${at}%">${at}% line</span>`).join("");
  return `<div class="month-ratio-axis" aria-hidden="true"><span></span><span class="month-ratio-axis-track">${labels}</span></div>`;
}

function renderLegend(lines: BucketLine[]): string {
  const items = lines.map((line) => {
    const name = /^savings$/i.test(line.bucket) ? `${line.bucket}, with what's left over` : line.bucket;
    return `<span class="month-key-item"><span class="month-key-swatch" style="background:${bucketColor(line.bucket, line.colorCode)}"></span>${escapeHtml(name)} · line ${line.line}%</span>`;
  });
  return `<p class="month-key" data-testid="month-ratio-key">${items.join("")}<span class="month-key-item is-forecast">plan months lighter</span></p>`;
}

function ratioSentence(readings: TrendReading[], hasFullMonths: boolean): string {
  const split = readings.find((r) => r.kind === "split");
  if (split) return split.text;
  return hasFullMonths ? "Needs, Wants and Savings each sit near their line." : "No full month behind yet; the bars are the plan.";
}

/** N4's Mix by month: each month's Needs, Wants and Savings as shares of money in, against the 50/30/20 lines */
export function renderRatioTrend(trends: MonthTrends): string {
  if (trends.lines.length === 0) {
    return `<section class="card month-card" data-testid="month-ratio-trend"><h2 class="month-card-title">Mix by month</h2><p class="month-sentence">Set up a budget rule to see Needs, Wants and Savings by month. <a href="/budget-rules" hx-get="/budget-rules" hx-target="#main" hx-push-url="true">Budget rules ›</a></p></section>`;
  }
  const hasFullMonths = trends.months.some((m) => m.kind === "past" && m.actual);
  const mixUrl = `/api/month/mix?month=${encodeURIComponent(trends.thisMonth)}`;
  return `<section class="card month-card" data-testid="month-ratio-trend" aria-labelledby="month-ratio-title">
    <div class="month-card-head"><h2 class="month-card-title" id="month-ratio-title">Mix by month</h2><span class="month-card-note">share of money in</span>
      <a class="month-card-link" href="${mixUrl}" hx-get="${mixUrl}" hx-target="#main" hx-push-url="true" data-testid="month-ratio-breakdown">How it adds up ›</a></div>
    <p class="month-sentence" data-testid="month-ratio-reading">${escapeHtml(ratioSentence(trends.readings, hasFullMonths))}</p>
    <ol class="month-ratio-rows">${trends.months.map((month) => renderRow(month, trends)).join("")}</ol>
    ${renderAxis(trends.lines)}
    ${renderLegend(trends.lines)}
  </section>`;
}
