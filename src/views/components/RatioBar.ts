import { escapeHtml, formatMoney } from "../BaseView";
import { htmxLink } from "./MonthLensBar";
import { bucketColor } from "./BucketColor";
import { bucketKey, bucketRank } from "../../models/Bucket";
import type { GapContributors } from "../../models/BudgetRatio";

// Below 12% of the bar a "69%" label no longer fits at phone width; the legend carries the value.
export const RATIO_BAR_LABEL_MIN_PCT = 12;

export interface RatioBarBucket {
  categoryName: string;
  targetPercentage: number;
  actualPercentage: number;
  colorCode?: string;
  /** Points of actualPercentage that are plan and typical spending still to come; drawn hatched (#1544, #2664). */
  pendingPercentage?: number;
}

export interface RatioBarOptions {
  unassigned?: number;
  /** Where "Assign" leads; only offered with unassigned income (#1142). */
  assignUrl?: string;
  benchmark?: BucketBenchmark;
}

// A typical household in the chosen income band, per bucket, as a share of income (#615).
export type BucketBenchmark = Record<"needs" | "wants" | "savings", number>;

export function inBucketOrder(ratios: RatioBarBucket[]): RatioBarBucket[] {
  return [...ratios].sort((a, b) => bucketRank(a.categoryName) - bucketRank(b.categoryName));
}

function share(bucket: RatioBarBucket): number {
  return Math.round(Math.min(100, Math.max(0, bucket.actualPercentage)));
}

function color(bucket: RatioBarBucket): string {
  return bucketColor(bucket.categoryName, bucket.colorCode);
}

export interface SegmentParts {
  share: number;
  spent: number;
  pending: number;
}

// Rounded so the two parts add up to the displayed share exactly.
export function partsOf(bucket: RatioBarBucket): SegmentParts {
  const whole = share(bucket);
  const spent = Math.min(whole, Math.max(0, Math.round(bucket.actualPercentage - (bucket.pendingPercentage ?? 0))));
  return { share: whole, spent, pending: whole - spent };
}

function blendText(bucket: RatioBarBucket, parts: SegmentParts): string {
  return `${escapeHtml(bucket.categoryName)}: spent ${parts.spent}%, expected ${parts.share}%`;
}

function renderPendingPart(parts: SegmentParts): string {
  if (parts.pending <= 0) return "";
  const width = Math.round((parts.pending / parts.share) * 10000) / 100;
  return `<span class="ratio-bar-pending" style="width: ${width}%"></span>`;
}

function renderSegment(bucket: RatioBarBucket, labelled: boolean): string {
  const parts = partsOf(bucket);
  const pct = parts.share;
  const fill = color(bucket);
  const label = labelled && pct >= RATIO_BAR_LABEL_MIN_PCT ? `<span class="ratio-bar-label">${pct}%</span>` : "";
  const shares = parts.pending > 0 ? blendText(bucket, parts) : `${escapeHtml(bucket.categoryName)}: ${pct}%`;
  const split = bucket.pendingPercentage === undefined ? "" : ` data-spent="${parts.spent}" data-pending="${parts.pending}"`;
  return `<span class="ratio-bar-segment" style="width: ${pct}%; background: ${fill}; --bucket-fill: ${fill}" data-bucket="${escapeHtml(bucketKey(bucket.categoryName))}" title="${shares}"${split}>${renderPendingPart(parts)}${label}</span>`;
}

// Rounded like the target bar's own segments, so a boundary lines up with the edge it continues.
function renderBoundaries(ratios: RatioBarBucket[], className: string): string {
  let cumulative = 0;
  return ratios
    .slice(0, -1)
    .map((bucket) => {
      cumulative += Math.round(bucket.targetPercentage);
      return `<span class="${className}" style="left: ${cumulative}%"></span>`;
    })
    .join("");
}

function renderBar(ordered: RatioBarBucket[], boundaryClass: string | null): string {
  const segments = ordered.filter((bucket) => share(bucket) > 0).map((bucket) => renderSegment(bucket, true)).join("");
  const classes = ["ratio-bar", boundaryClass === "ratio-bar-guide" ? "has-guides" : ""].filter(Boolean).join(" ");
  const boundaries = boundaryClass ? renderBoundaries(ordered, boundaryClass) : "";
  return `<div class="${classes}" aria-hidden="true">${segments}${boundaries}</div>`;
}

/** A short bar for a row: targets ticked, no labels, its shares said in words; `plan` draws it as a plan (#2485) */
export function renderSplitBar(ratios: RatioBarBucket[], options: { plan?: boolean } = {}): string {
  const ordered = inBucketOrder(ratios);
  const words = ordered.map((bucket) => `${escapeHtml(bucket.categoryName)} ${share(bucket)}%`).join(", ");
  const segments = ordered
    .filter((bucket) => share(bucket) > 0)
    .map((bucket) => `<span class="ratio-bar-segment" style="width: ${share(bucket)}%; background: ${color(bucket)}" data-bucket="${escapeHtml(bucketKey(bucket.categoryName))}"></span>`)
    .join("");
  const ticks = renderBoundaries(ordered, "ratio-bar-tick");
  return `<span class="ratio-bar is-compact${options.plan ? " is-plan" : ""}" role="img" aria-label="${words}">${segments}${ticks}</span>`;
}

function savingsStar(bucket: RatioBarBucket, unassigned: number): string {
  return unassigned > 0 && bucketKey(bucket.categoryName) === "savings" ? `*<span class="ratio-unassigned-tag" data-testid="ratio-unassigned-tag"> incl. unassigned</span>` : "";
}

function isBenchmarkBucket(key: string): key is keyof BucketBenchmark {
  return key === "needs" || key === "wants" || key === "savings";
}

// The dagger points at the one-time savings caveat under the chart (benchmarkFootnotes).
function renderBand(bucket: RatioBarBucket, benchmark: BucketBenchmark | undefined): string {
  const key = bucketKey(bucket.categoryName);
  if (!benchmark || !isBenchmarkBucket(key)) return "";
  const value = benchmark[key];
  return `<span class="ratio-legend-band" data-testid="ratio-band"> · band ${value}%${key === "savings" ? "†" : ""}</span>`;
}

function renderLegend(ratios: RatioBarBucket[], unassigned: number, benchmark?: BucketBenchmark): string {
  const items = ratios
    .map(
      (bucket) => `<li class="ratio-legend-item"><span class="ratio-legend-swatch" style="background: ${color(bucket)}"></span>${escapeHtml(bucket.categoryName)} ${share(bucket)}%${savingsStar(bucket, unassigned)} · target ${bucket.targetPercentage}%${renderBand(bucket, benchmark)}</li>`,
    )
    .join("");
  return `<ul class="ratio-legend" data-testid="ratio-legend">${items}</ul>`;
}

export function renderUnassignedNote(unassigned: number, assignUrl?: string): string {
  if (unassigned <= 0) return "";
  const assign = assignUrl ? ` ${htmxLink(assignUrl, 'data-testid="ratio-assign"', `Assign ${formatMoney(unassigned)}`)}` : "";
  return `<p class="ratio-footnote" data-testid="ratio-unassigned">*includes ${formatMoney(unassigned)} unassigned${assign}</p>`;
}

export function renderRatioBar(ratios: RatioBarBucket[], options: RatioBarOptions = {}): string {
  const ordered = inBucketOrder(ratios);
  const unassigned = options.unassigned ?? 0;
  return `<div class="ratio-bar-block">${renderBar(ordered, "ratio-bar-tick")}${renderLegend(ordered, unassigned, options.benchmark)}${renderUnassignedNote(unassigned, options.assignUrl)}</div>`;
}

const MINUS = "−";

/** Gap to target in points: the displayed (rounded) share minus the target, so the numbers on screen agree (#1468) */
export function formatRatioGap(bucket: RatioBarBucket): string {
  const gap = share(bucket) - Math.round(bucket.targetPercentage);
  if (gap === 0) return "±0";
  return gap > 0 ? `+${gap}` : `${MINUS}${-gap}`;
}

// Now → month end when part of the share is still to come, else the one share.
function renderShare(bucket: RatioBarBucket): string {
  const parts = partsOf(bucket);
  const name = escapeHtml(bucket.categoryName);
  if (parts.pending <= 0) return `${name} ${parts.share}%`;
  return `<span aria-hidden="true">${name} ${parts.spent}% → ${parts.share}%</span><span class="sr-only">${blendText(bucket, parts)}</span>`;
}

/** One line of shares, `Needs 52% +2 · Wants 0% −30`; gaps are text only, never colored */
export function renderRatioValues(ratios: RatioBarBucket[], options: { unassigned: number; gaps: boolean; benchmark?: BucketBenchmark }): string {
  const items = inBucketOrder(ratios)
    .map((bucket) => {
      const gap = options.gaps ? ` <span class="ratio-gap">${formatRatioGap(bucket)}</span>` : "";
      return `<span class="ratio-value">${renderShare(bucket)}${savingsStar(bucket, options.unassigned)}${gap}${renderBand(bucket, options.benchmark)}</span>`;
    })
    .join(`<span class="ratio-value-sep" aria-hidden="true"> · </span>`);
  return `<p class="ratio-values" data-testid="ratio-values">${items}</p>`;
}

function renderBlendKey(): string {
  return `<p class="ratio-blend-key" data-testid="ratio-blend-key"><span class="ratio-blend-item"><span class="ratio-blend-swatch" aria-hidden="true"></span>Now: spent so far</span><span class="ratio-blend-item"><span class="ratio-blend-swatch is-pending" aria-hidden="true"></span>Month end: + plan and typical spending still to come</span><span>Shares of expected month-end income</span></p>`;
}

export interface MeasuredRatioOptions {
  unassigned: number;
  assignUrl?: string;
  benchmark?: BucketBenchmark;
}

/** A bar read against the target, shares with their gaps, solid spent and hatched still to come (#1544) */
export function renderMeasuredRatio(ratios: RatioBarBucket[], options: MeasuredRatioOptions): string {
  const ordered = inBucketOrder(ratios);
  const blended = ordered.some((bucket) => partsOf(bucket).pending > 0);
  return `<div class="ratio-bar-block" data-testid="ratio-measured">${renderBar(ordered, "ratio-bar-guide")}${renderRatioValues(ordered, { unassigned: options.unassigned, gaps: true, benchmark: options.benchmark })}${blended ? renderBlendKey() : ""}${renderUnassignedNote(options.unassigned, options.assignUrl)}</div>`;
}

// Savings under is caused by the rest of the spending, so its list is not "in Savings".
export function renderGapContributors(contributors: GapContributors | undefined): string {
  if (!contributors) return "";
  const label = bucketKey(contributors.bucket) === "savings" ? "Biggest spending" : `Biggest in ${escapeHtml(contributors.bucket)}`;
  const items = contributors.items
    .map((item) => `<li>${escapeHtml(item.category)} <span class="ratio-contributor-amount">${formatMoney(item.amount)}</span></li>`)
    .join("");
  return `<div class="ratio-contributors" data-testid="ratio-contributors"><span>${label}:</span><ul>${items}</ul></div>`;
}

// Stripes in the card colour over a bucket fill: solid = happened, hatched = expected (#1544).
export const RATIO_HATCH = "repeating-linear-gradient(135deg, color-mix(in srgb, var(--card-bg) 35%, transparent) 0 2px, transparent 2px 9px)";

export function getRatioBarStyles(): string {
  return `
    .ratio-bar-block { flex: 1; min-width: 0; --ratio-hatch: ${RATIO_HATCH}; }
    .ratio-bar { position: relative; display: flex; height: 24px; border-radius: 4px; overflow: hidden; background: var(--bg-color); }
    .ratio-bar-segment { position: relative; display: flex; align-items: center; justify-content: center; min-width: 0; }
    .ratio-bar.is-compact { height: 10px; border-radius: 5px; }
    .ratio-bar.is-plan { outline: 1px dashed var(--border-strong); outline-offset: 1px; }
    .ratio-bar.is-plan .ratio-bar-segment { opacity: 0.6; }
    .ratio-bar-segment + .ratio-bar-segment::before { content: ""; position: absolute; top: 0; bottom: 0; left: -1px; z-index: 2; width: 2px; background: var(--surface); }
    .ratio-bar-pending { position: absolute; top: 0; right: 0; bottom: 0; z-index: 1; background-image: var(--ratio-hatch); pointer-events: none; }
    .ratio-bar-segment .ratio-bar-label { position: relative; z-index: 4; }
    .ratio-blend-item { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    .ratio-blend-key { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--space-3); margin: 2px 0 0; font-size: var(--text-xs); color: var(--muted-color); }
    .ratio-blend-swatch { width: 14px; height: 10px; border-radius: 2px; flex: none; background: var(--muted-color); }
    .ratio-blend-swatch.is-pending { background-image: var(--ratio-hatch); }
    .ratio-bar-label { font-size: var(--text-xs); font-weight: 700; color: var(--text-on-color); background: var(--bucket-fill); padding: 0 3px; border-radius: 2px; line-height: 1.3; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .is-forecast .ratio-bar-label { background: var(--surface); color: var(--text); }
    .ratio-bar-tick { position: absolute; top: 0; bottom: 0; z-index: 3; width: 0; border-left: 2px solid var(--text-color); opacity: 0.6; }
    .ratio-legend { display: flex; flex-wrap: wrap; gap: 2px var(--space-4); margin: var(--space-1) 0 0; padding: 0; list-style: none; font-size: var(--text-sm); color: var(--text-color); font-variant-numeric: tabular-nums; }
    .ratio-legend-item { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    .ratio-contributors { display: flex; flex-wrap: wrap; gap: 2px 8px; margin: 4px 0 0; font-size: 0.8rem; color: var(--muted-color); }
    .ratio-contributors ul { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 0; padding: 0; list-style: none; color: var(--text-color); }
    .ratio-contributor-amount { font-variant-numeric: tabular-nums; }
    .ratio-footnote { margin: 2px 0 0; font-size: var(--text-xs); color: var(--muted-color); font-variant-numeric: tabular-nums; }
    .ratio-unassigned-tag { color: var(--muted-color); font-size: var(--text-xs); font-weight: 400; }
    .ratio-legend-band { color: var(--muted-color); font-size: var(--text-xs); font-weight: 400; }
    .ratio-legend-swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; }
    .ratio-bar-guide { position: absolute; top: 0; bottom: 0; z-index: 3; width: 0; border-left: 1px dashed var(--text-color); opacity: 0.45; pointer-events: none; }
    .ratio-values { margin: var(--space-1) 0 0; font-size: var(--text-sm); color: var(--text-color); font-variant-numeric: tabular-nums; }
    .ratio-value { white-space: nowrap; }
    .ratio-gap { color: var(--muted-color); }
    .ratio-value-sep { color: var(--muted-color); }
  `;
}
