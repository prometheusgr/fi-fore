import { escapeHtml } from "../BaseView";
import { bucketColor } from "./BucketColor";
import { bucketKey } from "../../models/Bucket";
import type { RatioDollars } from "../../models/RatioView";
import { dollars, MINUS, signedCents, signedDollars } from "./RatioDollarWords";

export interface RatioGapInput {
  rows: RatioDollars[];
  bucketLink?: (bucketKey: string, label: string) => string;
}

// The axis ends on a round hundred so its two end labels read as plain dollars.
const GAP_AXIS_STEP = 100;

function axisTop(rows: RatioDollars[]): number {
  const largest = Math.max(0, ...rows.flatMap((row) => [row.gap, row.planGap]).map((gap) => Math.abs(gap ?? 0)));
  return Math.max(GAP_AXIS_STEP, Math.ceil(largest / GAP_AXIS_STEP) * GAP_AXIS_STEP);
}

function at(gap: number, top: number): number {
  return Math.round((50 + (Math.max(-top, Math.min(top, gap)) / top) * 50) * 100) / 100;
}

function renderBar(row: RatioDollars, top: number): string {
  if (row.gap === null) return "";
  const end = at(row.gap, top);
  const left = Math.min(50, end);
  const width = Math.round(Math.abs(end - 50) * 100) / 100;
  const label = row.gap >= 0 ? `left: calc(${end}% + 6px)` : `right: calc(${Math.round((100 - end) * 100) / 100}% + 6px)`;
  return `<span class="ratio-gap-bar" style="left: ${left}%; width: ${width}%"></span><span class="ratio-gap-label" style="${label}" title="${signedCents(row.gap)}">${signedDollars(row.gap)}</span>`;
}

function renderForecast(row: RatioDollars, top: number): string {
  if (row.planGap === null) return "";
  return `<span class="ratio-gap-forecast" style="left: ${at(row.planGap, top)}%"></span>`;
}

function renderRow(row: RatioDollars, input: RatioGapInput, top: number): string {
  const key = escapeHtml(bucketKey(row.bucket));
  const name = escapeHtml(row.bucket);
  const label = input.bucketLink ? input.bucketLink(bucketKey(row.bucket), `${name}<span class="sr-only"> categories</span>`) : name;
  return `<div class="ratio-gap-row" data-testid="ratio-gap-row-${key}" style="--bucket-fill: ${bucketColor(row.bucket, row.colorCode)}">
    <p class="ratio-gap-name">${label}</p>
    <div class="ratio-gap-track" aria-hidden="true"><span class="ratio-gap-zero"></span>${renderBar(row, top)}${renderForecast(row, top)}</div>
  </div>`;
}

function screenReaderItem(row: RatioDollars): string {
  const actual = row.gap === null ? "no spending" : `actual ${signedDollars(row.gap)} against target`;
  const forecast = row.planGap === null ? "" : `, plan ${signedDollars(row.planGap)}`;
  return `<li>${escapeHtml(row.bucket)}: ${actual}${forecast}</li>`;
}

/** Each bucket's distance from its target in dollars, under to the left and over to the right (#2201) */
export function renderRatioGap(input: RatioGapInput): string {
  if (input.rows.length === 0) return "";
  const top = axisTop(input.rows);
  const forecast = input.rows.some((row) => row.planGap !== null) ? `<span><i class="ratio-gap-swatch is-forecast"></i>Plan</span>` : "";
  return `<div class="ratio-gap" data-testid="ratio-gap">
    ${input.rows.map((row) => renderRow(row, input, top)).join("")}
    <div class="ratio-gap-axis" data-testid="ratio-gap-axis" aria-hidden="true"><span>${MINUS}${dollars(top)} under</span><span>target</span><span>${dollars(top)} over</span></div>
    <p class="ratio-gap-legend" aria-hidden="true"><span><i class="ratio-gap-swatch"></i>Actual</span>${forecast}<span><i class="ratio-gap-swatch is-target"></i>On target</span></p>
    <ul class="sr-only">${input.rows.map(screenReaderItem).join("")}</ul>
  </div>`;
}

export function getRatioGapStyles(): string {
  return `
    .ratio-gap { --ratio-gap-label-room: 3.75rem; display: grid; gap: var(--space-2); }
    .ratio-gap-row, .ratio-gap-axis { display: grid; grid-template-columns: minmax(4.5rem, auto) minmax(0, 1fr); align-items: center; gap: var(--space-2); }
    .ratio-gap-name { margin: 0; font-size: var(--text-sm); font-weight: 600; color: var(--text-color); }
    .ratio-gap-track { position: relative; height: 26px; margin: 0 var(--ratio-gap-label-room); }
    .ratio-gap-zero { position: absolute; top: -4px; bottom: -4px; left: 50%; border-left: 2px solid var(--text-color); }
    .ratio-gap-bar { position: absolute; top: 5px; bottom: 5px; background: var(--bucket-fill); }
    .ratio-gap-label { position: absolute; top: 50%; z-index: 1; transform: translateY(-50%); padding: 0 2px; border-radius: 2px; background: var(--card-bg); font-size: var(--text-xs); font-weight: 700; color: var(--text-color); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .ratio-gap-forecast { position: absolute; top: 50%; width: 10px; height: 10px; margin: -7px 0 0 -7px; border-radius: 50%; border: 2px solid var(--muted-color); background: var(--card-bg); }
    .ratio-gap-axis { font-size: var(--text-xs); color: var(--muted-color); }
    .ratio-gap-axis span { margin: 0 var(--ratio-gap-label-room); }
    .ratio-gap-axis span:nth-child(1) { transform: translateX(-50%); }
    .ratio-gap-axis span:nth-child(3) { transform: translateX(50%); }
    .ratio-gap-axis span:nth-child(1) { grid-column: 2; grid-row: 1; justify-self: start; }
    .ratio-gap-axis span:nth-child(2) { grid-column: 2; grid-row: 1; justify-self: center; }
    .ratio-gap-axis span:nth-child(3) { grid-column: 2; grid-row: 1; justify-self: end; }
    .ratio-gap-legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-xs); color: var(--muted-color); }
    .ratio-gap-swatch { display: inline-block; width: 14px; height: 10px; margin-right: 4px; vertical-align: -1px; background: var(--muted-color); }
    .ratio-gap-swatch.is-forecast { width: 8px; height: 8px; border-radius: 50%; border: 2px solid var(--muted-color); background: var(--card-bg); }
    .ratio-gap-swatch.is-target { width: 0; height: 14px; background: none; border-left: 2px solid var(--text-color); }
    @media (max-width: 767px) { .ratio-gap-name a { display: inline-block; min-height: 44px; line-height: 44px; } }
  `;
}
