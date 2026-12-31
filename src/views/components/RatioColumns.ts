import { escapeHtml, formatMoney } from "../BaseView";
import { bucketColor } from "./BucketColor";
import { bucketKey } from "../../models/Bucket";
import { formatRatioGap, inBucketOrder, partsOf, RATIO_HATCH, type RatioBarBucket } from "./RatioBar";

export interface RatioColumnsInput {
  forecast: RatioBarBucket[] | null;
  actual: RatioBarBucket[] | null;
  forecastUnassigned?: number;
  actualUnassigned?: number;
  /** What Actual reads with no spending; a past month drops the "yet". */
  noSpendingLabel?: string;
  /** Part of Actual is plan still to come, so the legend names it. */
  blendsPlan?: boolean;
  // Wraps a bucket's name in its drill-in link (#1815); the label is already escaped.
  bucketLink?: (bucketKey: string, label: string) => string;
}

type Series = "forecast" | "actual";

const SERIES_WORDS: Record<Series, string> = { forecast: "plan", actual: "actual" };

// The axis rounds to whole tens so its gridlines read as round shares of income.
const AXIS_STEP = 10;
// Above 50% a gridline every 10% crowds the plot, so it steps by 20% where 20 divides the top.
const WIDE_AXIS_TOP = 50;
const NO_SPENDING_YET = "no spending yet";

export function ratioAxisTop(values: number[]): number {
  const top = Math.ceil(Math.max(0, ...values) / AXIS_STEP) * AXIS_STEP;
  return Math.min(100, Math.max(AXIS_STEP, top));
}

function percentOf(value: number, top: number): number {
  return Math.round((value / top) * 10000) / 100;
}

function gapWords(bucket: RatioBarBucket): string {
  const gap = partsOf(bucket).share - Math.round(bucket.targetPercentage);
  if (gap === 0) return "on target";
  if (gap < 0) return `${-gap} under target`;
  return `${gap} ${bucketKey(bucket.categoryName) === "savings" ? "above" : "over"} target`;
}

function nothingSpent(bucket: RatioBarBucket): RatioBarBucket {
  return { categoryName: bucket.categoryName, targetPercentage: bucket.targetPercentage, colorCode: bucket.colorCode, actualPercentage: 0 };
}

function renderPending(bucket: RatioBarBucket): string {
  const parts = partsOf(bucket);
  if (parts.pending <= 0) return "";
  return `<span class="ratio-col-pending" style="height: ${percentOf(parts.pending, parts.share)}%"></span>`;
}

function shareText(bucket: RatioBarBucket): string {
  const parts = partsOf(bucket);
  return parts.pending > 0 ? `${parts.share}% (spent ${parts.spent}% + ${parts.pending}% still to come)` : `${parts.share}%`;
}

function renderColumn(series: Series, bucket: RatioBarBucket | undefined, top: number, star: string, gap?: string): string {
  if (!bucket) return `<span class="ratio-col ratio-col-empty"></span>`;
  const parts = partsOf(bucket);
  const key = escapeHtml(bucketKey(bucket.categoryName));
  const title = `${escapeHtml(bucket.categoryName)} ${SERIES_WORDS[series]}: ${shareText(bucket)}, target ${Math.round(bucket.targetPercentage)}%, ${gap ?? gapWords(bucket)}`;
  const split = bucket.pendingPercentage === undefined ? "" : ` data-spent="${parts.spent}" data-pending="${parts.pending}"`;
  return `<span class="ratio-col ratio-col-${series}" data-testid="ratio-column-${key}-${series}" style="height: ${percentOf(parts.share, top)}%" title="${title}"${split}>${renderPending(bucket)}<span class="ratio-col-value${series === "forecast" ? " is-forecast" : ""}">${parts.share}%${star}</span></span>`;
}

function savingsStar(bucket: RatioBarBucket, unassigned: number | undefined): string {
  return (unassigned ?? 0) > 0 && bucketKey(bucket.categoryName) === "savings" ? "*" : "";
}

interface BucketRow {
  target: RatioBarBucket;
  forecast?: RatioBarBucket;
  actual: RatioBarBucket;
  measured: boolean;
  noSpending: string;
}

// A linked name stays readable and focusable; the rest of the drawing is hidden behind the text list.
function renderName(row: BucketRow, input: RatioColumnsInput): string {
  const name = escapeHtml(row.target.categoryName);
  if (!input.bucketLink) return `<p class="ratio-cols-name" aria-hidden="true">${name}</p>`;
  return `<p class="ratio-cols-name">${input.bucketLink(bucketKey(row.target.categoryName), `${name}<span class="sr-only"> categories</span>`)}</p>`;
}

function renderGroup(row: BucketRow, input: RatioColumnsInput, top: number): string {
  const key = escapeHtml(bucketKey(row.target.categoryName));
  const target = Math.round(row.target.targetPercentage);
  const forecast = row.forecast ? renderColumn("forecast", row.forecast, top, savingsStar(row.forecast, input.forecastUnassigned)) : renderColumn("forecast", undefined, top, "");
  const actual = renderColumn("actual", row.actual, top, savingsStar(row.actual, input.actualUnassigned), row.measured ? undefined : row.noSpending);
  return `<div class="ratio-cols-group" data-testid="ratio-group-${key}" style="--bucket-fill: ${bucketColor(row.target.categoryName, row.target.colorCode)}">
    <div class="ratio-cols-pair" aria-hidden="true">${forecast}${actual}<span class="ratio-col-target" data-testid="ratio-target-${key}" style="bottom: ${percentOf(target, top)}%"></span></div>
    ${renderName(row, input)}
    <p class="ratio-cols-gap" aria-hidden="true" data-testid="ratio-gap-${key}">target ${target}% · ${row.measured ? `actual ${formatRatioGap(row.actual)}` : row.noSpending}</p>
  </div>`;
}

function gridLine(value: number, top: number): string {
  const at = percentOf(value, top);
  return `<span class="ratio-cols-line" style="bottom: ${at}%"></span><span class="ratio-cols-tick" style="bottom: ${at}%">${value}%</span>`;
}

function renderGrid(top: number): string {
  const wide = AXIS_STEP * 2;
  const step = top > WIDE_AXIS_TOP && top % wide === 0 ? wide : AXIS_STEP;
  const lines: string[] = [];
  for (let value = 0; value <= top; value += step) {
    lines.push(gridLine(value, top));
  }
  return `<div class="ratio-cols-grid" aria-hidden="true">${lines.join("")}</div>`;
}

function unassignedNote(bucket: RatioBarBucket, unassigned: number | undefined): string {
  return savingsStar(bucket, unassigned) ? ` (includes ${formatMoney(unassigned ?? 0)} unassigned)` : "";
}

function screenReaderItem(row: BucketRow, input: RatioColumnsInput): string {
  const forecast = row.forecast ? `plan ${shareText(row.forecast)}${unassignedNote(row.forecast, input.forecastUnassigned)}, ` : "";
  const target = `target ${Math.round(row.target.targetPercentage)}%`;
  const name = escapeHtml(row.target.categoryName);
  if (!row.measured) return `<li>${name}: ${forecast}${row.noSpending}, ${target}</li>`;
  return `<li>${name}: ${forecast}actual ${shareText(row.actual)}${unassignedNote(row.actual, input.actualUnassigned)}, ${target}, actual ${gapWords(row.actual)}</li>`;
}

function renderUnassigned(series: Series, unassigned: number | undefined): string {
  if (!unassigned || unassigned <= 0) return "";
  const label = series === "forecast" ? "Plan" : "Actual";
  return `<p class="ratio-footnote" data-testid="ratio-unassigned-${series}" aria-hidden="true">*${label} includes ${formatMoney(unassigned)} unassigned</p>`;
}

function byBucketKey(buckets: RatioBarBucket[] | null): Map<string, RatioBarBucket> {
  return new Map((buckets ?? []).map((bucket) => [bucketKey(bucket.categoryName), bucket]));
}

function bucketRows(input: RatioColumnsInput): BucketRow[] {
  const actual = byBucketKey(input.actual);
  const forecast = byBucketKey(input.forecast);
  const targets = new Map([...forecast, ...actual]);
  return inBucketOrder([...targets.values()]).map((bucket) => {
    const key = bucketKey(bucket.categoryName);
    const measured = actual.get(key);
    return {
      target: bucket,
      forecast: forecast.get(key),
      actual: measured ?? nothingSpent(bucket),
      measured: measured !== undefined,
      noSpending: input.noSpendingLabel ?? NO_SPENDING_YET,
    };
  });
}

function renderLegend(input: RatioColumnsInput): string {
  const item = (swatch: string, label: string) => `<span><i class="ratio-cols-swatch ratio-swatch-${swatch}"></i>${label}</span>`;
  const plan = input.forecast ? item("forecast", "Plan") : "";
  const pending = input.blendsPlan ? item("pending", "Still to come") : "";
  return `<p class="ratio-cols-legend" aria-hidden="true">${plan}${item("actual", "Actual")}${pending}${item("target", "Target")}</p>`;
}

/** Per bucket a Plan and an Actual column on one scale, the target a line across the pair (#1774) */
export function renderRatioColumns(input: RatioColumnsInput): string {
  const rows = bucketRows(input);
  if (rows.length === 0) return "";
  const shares = rows.flatMap((row) => [row.actual, ...(row.forecast ? [row.forecast] : [])].map((bucket) => partsOf(bucket).share));
  const top = ratioAxisTop([...shares, ...rows.map((row) => Math.round(row.target.targetPercentage))]);
  return `<div class="ratio-cols" data-testid="ratio-columns">
    <div class="ratio-cols-plot" style="--ratio-cols-count: ${rows.length}">${renderGrid(top)}${rows.map((row) => renderGroup(row, input, top)).join("")}</div>
    ${renderLegend(input)}
    <ul class="sr-only">${rows.map((row) => screenReaderItem(row, input)).join("")}</ul>${renderUnassigned("forecast", input.forecastUnassigned)}${renderUnassigned("actual", input.actualUnassigned)}
  </div>`;
}

export function getRatioColumnsStyles(): string {
  return `
    .ratio-cols { position: relative; --ratio-hatch: ${RATIO_HATCH}; --ratio-cols-height: 140px; --ratio-cols-head: 1.25rem; --ratio-cols-axis: 2.25rem; }
    .ratio-cols-plot { position: relative; display: grid; grid-template-columns: repeat(var(--ratio-cols-count), minmax(0, 1fr)); gap: var(--space-2); padding: var(--ratio-cols-head) 0 0 var(--ratio-cols-axis); }
    .ratio-cols-grid { position: absolute; top: var(--ratio-cols-head); left: 0; right: 0; height: var(--ratio-cols-height); pointer-events: none; }
    .ratio-cols-line { position: absolute; left: var(--ratio-cols-axis); right: 0; height: 0; border-top: 1px solid var(--border-color); }
    .ratio-cols-tick { position: absolute; left: 0; width: calc(var(--ratio-cols-axis) - 0.4rem); transform: translateY(50%); text-align: right; font-size: var(--text-xs); line-height: 1; color: var(--muted-color); font-variant-numeric: tabular-nums; }
    .ratio-cols-group { display: flex; flex-direction: column; align-items: center; min-width: 0; }
    .ratio-cols-pair { position: relative; display: flex; align-items: flex-end; justify-content: center; gap: 6px; width: 100%; max-width: 7rem; height: var(--ratio-cols-height); }
    .ratio-col { position: relative; box-sizing: border-box; border-radius: 3px 3px 0 0; background: var(--bucket-fill); }
    .ratio-col-actual { width: 2.5rem; max-width: 60%; }
    .ratio-col-forecast { width: 1rem; max-width: 24%; background: color-mix(in srgb, var(--bucket-fill) 30%, var(--card-bg)); border: 1px solid var(--bucket-fill); border-bottom: 0; }
    .ratio-col-empty { visibility: hidden; height: 0; }
    .ratio-col-pending { position: absolute; top: 0; left: 0; right: 0; border-radius: 3px 3px 0 0; background: var(--ratio-hatch), var(--bucket-fill); }
    .ratio-col-value { position: absolute; bottom: 100%; left: 50%; z-index: 2; transform: translateX(-50%); margin-bottom: 2px; padding: 0 2px; border-radius: 2px; background: var(--card-bg); font-size: var(--text-xs); line-height: 1.3; color: var(--muted-color); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .ratio-col-actual .ratio-col-value { color: var(--text-color); font-weight: 700; }
    .ratio-col-target { position: absolute; left: 0; right: 0; z-index: 1; height: 0; border-top: 2px solid var(--text-color); pointer-events: none; }
    .ratio-cols-name { margin: var(--space-1) 0 0; font-size: var(--text-sm); font-weight: 600; color: var(--text-color); }
    .ratio-cols-name a { display: inline-block; padding: 2px var(--space-2); }
    @media (max-width: 767px) { .ratio-cols-name a { min-height: 44px; line-height: 40px; } }
    .ratio-cols-gap { margin: 0; font-size: var(--text-xs); color: var(--muted-color); text-align: center; font-variant-numeric: tabular-nums; }
    .ratio-cols-legend { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); margin: var(--space-2) 0 0; font-size: var(--text-xs); color: var(--muted-color); }
    .ratio-cols-legend .ratio-cols-swatch { margin-right: 4px; vertical-align: -1px; }
    .ratio-cols-swatch { display: inline-block; flex: none; box-sizing: border-box; width: 14px; height: 12px; border-radius: 2px 2px 0 0; background: var(--muted-color); }
    .ratio-swatch-forecast { width: 8px; background: color-mix(in srgb, var(--muted-color) 30%, var(--card-bg)); border: 1px solid var(--muted-color); }
    .ratio-swatch-actual { width: 18px; }
    .ratio-swatch-pending { width: 18px; background: ${RATIO_HATCH}, var(--muted-color); }
    .ratio-swatch-target { height: 0; border-radius: 0; background: none; border-top: 2px solid var(--text-color); }
  `;
}
