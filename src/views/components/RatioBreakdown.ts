import { escapeHtml, formatMoney } from "../BaseView";
import { bucketColor } from "./BucketColor";
import { htmxLink } from "./MonthLensBar";
import { bucketKey } from "../../models/Bucket";
import { formatMonthDisplay } from "../../utils/dateUtils";
import type { RatioBreakdown, RatioBreakdownBucket, RatioBreakdownPart, RatioTrendPoint } from "../../models/BudgetRatio";

export interface RatioBreakdownOptions {
  open: boolean;
  categoryUrl: (category: string) => string;
  pendingSpend?: number;
  typicalSpend?: number;
  // A bucket key opens its drill-in; null goes back to every bucket (#1815).
  drillInUrl?: (bucket: string | null) => string;
}

const TREND_WIDTH = 60;
const TREND_HEIGHT = 16;

// The Savings rest is income no bucket spent; any other rest is spend the bucket total counts but no category row carries.
function restLabel(bucket: string): string {
  return bucketKey(bucket) === "savings" ? "Income not spent" : "Other";
}

function renderLine(label: string, amount: number, testId: string): string {
  return `<li data-testid="${testId}"><span>${label}</span><span class="ratio-breakdown-amount">${formatMoney(amount)}</span></li>`;
}

// The link scrolls to the block its URL names, as Home's Breakdown link does.
function anchoredLink(url: string, testId: string, body: string): string {
  const anchor = url.split("#")[1];
  const swap = anchor ? `hx-swap="innerHTML show:#${escapeHtml(anchor)}:top" ` : "";
  return htmxLink(url, `${swap}data-testid="${testId}"`, body);
}

function bucketName(bucket: RatioBreakdownBucket, options: RatioBreakdownOptions): string {
  const name = escapeHtml(bucket.bucket);
  if (!options.drillInUrl) return name;
  const key = bucketKey(bucket.bucket);
  return anchoredLink(options.drillInUrl(key), `ratio-breakdown-drill-in-${escapeHtml(key)}`, name);
}

function typicalWords(typical: number): string {
  return `typical, not planned · ${formatMoney(typical)} a month`;
}

function renderTypical(part: RatioBreakdownPart): string {
  return part.typical === undefined ? "" : ` <span class="ratio-breakdown-typical is-forecast" data-testid="ratio-breakdown-typical">${typicalWords(part.typical)}</span>`;
}

const shownParts = (bucket: RatioBreakdownBucket): RatioBreakdownPart[] => bucket.groups ?? bucket.parts;

function categoryLink(part: RatioBreakdownPart, options: RatioBreakdownOptions): string {
  return htmxLink(options.categoryUrl(part.category), 'data-testid="ratio-breakdown-category"', escapeHtml(part.category));
}

// A parent opens to its subcategories (#2766), closed by default; its summary holds no link, so the whole row toggles, as on Wants (#2697).
function renderGroup(part: RatioBreakdownPart, children: string, summary: string): string {
  return `<li class="ratio-breakdown-group-item" data-testid="ratio-breakdown-part">
      <details class="ratio-breakdown-group" data-testid="ratio-breakdown-group">
        <summary class="ratio-breakdown-summary">${summary}</summary>
        <ul class="ratio-breakdown-children" aria-label="${escapeHtml(`${part.category} by category`)}">${children}</ul>
      </details>
    </li>`;
}

function renderPart(part: RatioBreakdownPart, options: RatioBreakdownOptions): string {
  const children = part.children ?? [];
  if (children.length === 0) return renderLine(`${categoryLink(part, options)}${renderTypical(part)}`, part.amount, "ratio-breakdown-part");
  const summary = `<span class="ratio-breakdown-name">${escapeHtml(part.category)}</span><span class="ratio-breakdown-amount">${formatMoney(part.amount)}</span>`;
  const lines = children.map((child) => renderLine(`${categoryLink(child, options)}${renderTypical(child)}`, child.amount, "ratio-breakdown-child")).join("");
  return renderGroup(part, lines, summary);
}

function renderBucket(bucket: RatioBreakdownBucket, options: RatioBreakdownOptions): string {
  const parts = shownParts(bucket).map((part) => renderPart(part, options));
  const rest = bucket.rest !== 0 ? [renderLine(restLabel(bucket.bucket), bucket.rest, "ratio-breakdown-rest")] : [];
  return `
    <li class="ratio-breakdown-bucket" data-testid="ratio-breakdown-bucket">
      <div class="ratio-breakdown-head"><span><span class="ratio-legend-swatch" style="background: ${bucketColor(bucket.bucket, bucket.colorCode)}"></span>${bucketName(bucket, options)}</span><span class="ratio-breakdown-amount">${formatMoney(bucket.amount)} · ${Math.round(bucket.share)}%</span></div>
      <ul>${[...parts, ...rest].join("")}</ul>
    </li>`;
}

function pendingWords(plan: number, typical: number): string {
  if (plan && typical) return `${formatMoney(plan)} of plan and ${formatMoney(typical)} of typical spending`;
  return plan ? `${formatMoney(plan)} of plan` : `${formatMoney(typical)} of typical spending`;
}

function renderPending({ pendingSpend = 0, typicalSpend = 0 }: RatioBreakdownOptions): string {
  if (!pendingSpend && !typicalSpend) return "";
  return `<p class="ratio-footnote is-forecast" data-testid="ratio-breakdown-pending">Includes ${pendingWords(pendingSpend, typicalSpend)} still to come</p>`;
}

function renderUncategorized(amount: number): string {
  if (!amount) return "";
  return `<p class="ratio-footnote" data-testid="ratio-breakdown-uncategorized">Uncategorized ${formatMoney(amount)} · not in a bucket yet</p>`;
}

function trendPoints(trend: RatioTrendPoint[]): string {
  const top = Math.max(...trend.map((point) => point.amount), 0) || 1;
  const step = TREND_WIDTH / Math.max(trend.length - 1, 1);
  const y = (amount: number) => Math.round((TREND_HEIGHT - 1 - (amount / top) * (TREND_HEIGHT - 2)) * 10) / 10;
  return trend.map((point, i) => `${Math.round(i * step)},${y(point.amount)}`).join(" ");
}

function renderTrend(trend: RatioTrendPoint[] | undefined): string {
  if (!trend || trend.length === 0) return `<span class="ratio-drill-in-trend"></span>`;
  const words = trend.map((point) => `${formatMonthDisplay(point.month)} ${formatMoney(point.amount)}`).join(", ");
  const svg = `<svg aria-hidden="true" focusable="false" class="ratio-trend" viewBox="0 0 ${TREND_WIDTH} ${TREND_HEIGHT}" width="${TREND_WIDTH}" height="${TREND_HEIGHT}"><polyline points="${trendPoints(trend)}" /></svg>`;
  return `<span class="ratio-drill-in-trend" data-testid="ratio-drill-in-trend">${svg}<span class="sr-only">Last ${trend.length} months: ${words}</span></span>`;
}

function recurringWords(part: RatioBreakdownPart): string {
  if (part.typical !== undefined) return typicalWords(part.typical);
  const recurring = part.recurring ?? 0;
  if (recurring <= 0) return "one-off";
  return recurring >= part.amount ? "all recurring" : `${formatMoney(recurring)} recurring`;
}

function shareOfBucket(amount: number, bucket: RatioBreakdownBucket): number {
  return bucket.amount > 0 ? Math.round((amount / bucket.amount) * 100) : 0;
}

function renderDrillInLine(name: string, amount: number, bucket: RatioBreakdownBucket, testId: string, detail: string): string {
  const figure = `<span class="ratio-breakdown-amount" data-testid="ratio-drill-in-amount">${formatMoney(amount)} · ${shareOfBucket(amount, bucket)}%</span>`;
  return `<li class="ratio-drill-in-line" data-testid="${testId}"><span class="ratio-drill-in-name">${name}</span>${figure}${detail}</li>`;
}

function renderDrillInPart(part: RatioBreakdownPart, bucket: RatioBreakdownBucket, options: RatioBreakdownOptions, testId = "ratio-breakdown-part"): string {
  const recurring = `<span class="ratio-drill-in-recurring" data-testid="ratio-drill-in-recurring">${recurringWords(part)}</span>`;
  return renderDrillInLine(categoryLink(part, options), part.amount, bucket, testId, `${renderTrend(part.trend)}${recurring}`);
}

function renderDrillInGroup(part: RatioBreakdownPart, children: RatioBreakdownPart[], bucket: RatioBreakdownBucket, options: RatioBreakdownOptions): string {
  const figure = `<span class="ratio-breakdown-amount" data-testid="ratio-drill-in-amount">${formatMoney(part.amount)} · ${shareOfBucket(part.amount, bucket)}%</span>`;
  const summary = `<span class="ratio-drill-in-name ratio-breakdown-name">${escapeHtml(part.category)}</span>${figure}${renderTrend(part.trend)}<span class="ratio-drill-in-recurring" data-testid="ratio-drill-in-recurring">${recurringWords(part)}</span>`;
  return renderGroup(part, children.map((child) => renderDrillInPart(child, bucket, options, "ratio-breakdown-child")).join(""), summary);
}

function renderDrillInEntry(part: RatioBreakdownPart, bucket: RatioBreakdownBucket, options: RatioBreakdownOptions): string {
  const children = part.children ?? [];
  return children.length === 0 ? renderDrillInPart(part, bucket, options) : renderDrillInGroup(part, children, bucket, options);
}

function renderAllBuckets(options: RatioBreakdownOptions): string {
  if (!options.drillInUrl) return "";
  return `<p class="ratio-footnote">${anchoredLink(options.drillInUrl(null), "ratio-drill-in-all", "‹ All buckets")}</p>`;
}

// PRODUCT.md › Stance: the bucket's parts, their trend and what repeats; no lever, no ranking words.
function renderDrillIn(bucket: RatioBreakdownBucket, options: RatioBreakdownOptions): string {
  const parts = shownParts(bucket).map((part) => renderDrillInEntry(part, bucket, options));
  const rest = bucket.rest !== 0 ? [renderDrillInLine(restLabel(bucket.bucket), bucket.rest, bucket, "ratio-breakdown-rest", "")] : [];
  const basis = `Each share is out of the ${formatMoney(bucket.amount)} in ${bucket.bucket}. The line is the last six months; recurring is spending matched to a plan item that repeats.`;
  return `
    <div class="ratio-drill-in" data-testid="ratio-drill-in" style="--bucket-fill: ${bucketColor(bucket.bucket, bucket.colorCode)}">
      <div class="ratio-breakdown-head"><span><span class="ratio-legend-swatch" style="background: var(--bucket-fill)"></span>${escapeHtml(bucket.bucket)}</span><span class="ratio-breakdown-amount">${formatMoney(bucket.amount)} · ${Math.round(bucket.share)}%</span></div>
      <p class="ratio-footnote">${escapeHtml(basis)}</p>
      <ul class="ratio-drill-in-lines">${[...parts, ...rest].join("")}</ul>
      ${renderAllBuckets(options)}
    </div>`;
}

function focusedBucket(breakdown: RatioBreakdown): RatioBreakdownBucket | undefined {
  return breakdown.focus ? breakdown.buckets.find((bucket) => bucketKey(bucket.bucket) === breakdown.focus) : undefined;
}

function renderFocused(bucket: RatioBreakdownBucket, options: RatioBreakdownOptions): string {
  return `
    <details class="ratio-breakdown" data-testid="ratio-breakdown"${options.open ? " open" : ""}>
      <summary>How it adds up</summary>
      ${renderPending(options)}
      ${renderDrillIn(bucket, options)}
    </details>`;
}

export function renderRatioBreakdown(breakdown: RatioBreakdown | undefined, options: RatioBreakdownOptions): string {
  if (!breakdown) return "";
  const focused = focusedBucket(breakdown);
  if (focused) return renderFocused(focused, options);
  const buckets = breakdown.buckets.map((bucket) => renderBucket(bucket, options)).join("");
  return `
    <details class="ratio-breakdown" data-testid="ratio-breakdown"${options.open ? " open" : ""}>
      <summary>How it adds up</summary>
      <p class="ratio-footnote">${escapeHtml(`Each share is the bucket's dollars out of ${formatMoney(breakdown.total)}.`)}</p>
      ${renderPending(options)}
      <ul class="ratio-breakdown-buckets">${buckets}</ul>
      ${renderUncategorized(breakdown.uncategorized)}
    </details>`;
}

export function getRatioBreakdownStyles(): string {
  return `
    .ratio-breakdown { margin-top: var(--space-2); font-size: var(--text-sm); }
    .ratio-breakdown summary { cursor: pointer; color: var(--accent); }
    .ratio-breakdown ul { list-style: none; margin: 0; padding: 0; }
    .ratio-breakdown-buckets { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--space-2) var(--space-4); margin-top: var(--space-2); }
    .ratio-breakdown-head { display: flex; justify-content: space-between; gap: var(--space-2); font-weight: 600; border-bottom: 1px solid var(--border); padding-bottom: 2px; }
    .ratio-breakdown-head > span:first-child { display: inline-flex; align-items: center; gap: 6px; }
    .ratio-breakdown-bucket li { display: flex; justify-content: space-between; gap: var(--space-2); padding: 2px 0; }
    .ratio-breakdown-typical { font-size: var(--text-xs); }
    .ratio-breakdown-amount { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .ratio-breakdown-bucket li.ratio-breakdown-group-item { display: block; padding: 0; }
    .ratio-breakdown-summary { list-style: none; cursor: pointer; display: flex; justify-content: space-between; gap: var(--space-2); padding: 2px 0; min-height: var(--target-min); align-items: center; }
    .ratio-breakdown-summary::-webkit-details-marker { display: none; }
    .ratio-breakdown-name::before { content: "\\25B6"; font-size: 0.7em; margin-right: var(--space-2); color: var(--text-muted); }
    .ratio-breakdown-group[open] > .ratio-breakdown-summary .ratio-breakdown-name::before { content: "\\25BC"; }
    .ratio-breakdown-children { margin: 0; padding: 0 0 0 var(--space-4); }
    .ratio-drill-in .ratio-breakdown-group-item { border-bottom: 1px solid var(--border); }
    .ratio-drill-in .ratio-breakdown-group-item:last-child { border-bottom: 0; }
    .ratio-drill-in .ratio-breakdown-summary { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px var(--space-3); padding: var(--space-1) 0; }
    .ratio-drill-in { max-width: 40rem; margin-top: var(--space-2); }
    .ratio-drill-in-line { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px var(--space-3); padding: var(--space-1) 0; border-bottom: 1px solid var(--border); }
    .ratio-drill-in-line:last-child { border-bottom: 0; }
    .ratio-drill-in-name { min-width: 0; overflow-wrap: anywhere; }
    .ratio-drill-in-trend { display: inline-flex; align-items: center; }
    .ratio-trend { display: block; overflow: visible; }
    .ratio-trend polyline { fill: none; stroke: var(--bucket-fill); stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; }
    .ratio-drill-in-recurring { color: var(--text-muted); font-variant-numeric: tabular-nums; text-align: right; }
  `;
}
