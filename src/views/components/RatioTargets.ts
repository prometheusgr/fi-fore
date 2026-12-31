import { escapeHtml } from "../BaseView";
import { bucketColor } from "./BucketColor";
import { bucketKey } from "../../models/Bucket";
import type { RatioDollars, RatioGapReading } from "../../models/RatioView";
import { RATIO_HATCH } from "./RatioBar";
import { centsTitle, dollars, gapWord, signedPoints } from "./RatioDollarWords";

export interface RatioTargetsInput {
  rows: RatioDollars[];
  blendsPlan: boolean;
  gap: RatioGapReading | null;
  noSpendingLabel?: string;
  bucketLink?: (bucketKey: string, label: string) => string;
}

// Room for a 30% overrun past target before a bar stops at the edge.
export const TARGETS_SCALE_TOP = 130;
const NO_SPENDING_YET = "no spending yet";

function at(amount: number, target: number): number {
  if (target <= 0) return amount > 0 ? 100 : 0;
  const percent = (amount / target) * 100;
  return Math.round(Math.min(100, Math.max(0, (percent / TARGETS_SCALE_TOP) * 100)) * 100) / 100;
}

function gapTitle(row: RatioDollars): string {
  const gap = row.gap ?? 0;
  return Math.round(gap) === 0 ? "on target" : `${centsTitle(gap)} ${gapWord(row.bucket, gap)} target`;
}

function gapLabel(row: RatioDollars): string {
  const gap = row.gap ?? 0;
  const points = signedPoints(row.gapPoints ?? 0);
  if (Math.round(gap) === 0) return `on target · ${points} pts`;
  return `${dollars(gap)} ${gapWord(row.bucket, gap)} · ${points} pts`;
}

function renderBar(row: RatioDollars, blendsPlan: boolean): string {
  if (row.actual === null) return "";
  const spent = blendsPlan ? (row.spent ?? row.actual) : row.actual;
  const pending = blendsPlan && (row.pending ?? 0) > 0 ? `<span class="ratio-target-pending" style="width: ${at(row.actual, row.target)}%"></span>` : "";
  return `${pending}<span class="ratio-target-spent" style="width: ${at(spent, row.target)}%"></span>`;
}

function renderForecastTick(row: RatioDollars, key: string): string {
  if (row.plan === null) return "";
  return `<span class="ratio-target-forecast" data-testid="ratio-target-forecast-${key}" style="left: ${at(row.plan, row.target)}%"></span>`;
}

function renderName(row: RatioDollars, input: RatioTargetsInput): string {
  const name = escapeHtml(row.bucket);
  const label = input.bucketLink ? input.bucketLink(bucketKey(row.bucket), `${name}<span class="sr-only"> categories</span>`) : name;
  const share = row.actualShare === null ? "" : `<small aria-hidden="true">${row.actualShare}% · target ${row.targetPercentage}%</small>`;
  return `<p class="ratio-targets-name">${label}${share}</p>`;
}

function renderValue(row: RatioDollars, key: string, input: RatioTargetsInput): string {
  if (row.actual === null) {
    return `<p class="ratio-targets-value" aria-hidden="true"><b data-testid="ratio-target-amount-${key}">${escapeHtml(input.noSpendingLabel ?? NO_SPENDING_YET)}</b></p>`;
  }
  return `<p class="ratio-targets-value" aria-hidden="true"><b data-testid="ratio-target-amount-${key}" title="${centsTitle(row.actual)}">${dollars(row.actual)}</b><span data-testid="ratio-target-gap-${key}" title="${gapTitle(row)}">${gapLabel(row)}</span></p>`;
}

function renderRow(row: RatioDollars, input: RatioTargetsInput): string {
  const key = escapeHtml(bucketKey(row.bucket));
  return `<div class="ratio-targets-row" data-testid="ratio-target-row-${key}" style="--bucket-fill: ${bucketColor(row.bucket, row.colorCode)}">
    ${renderName(row, input)}
    <div class="ratio-targets-track" aria-hidden="true">${renderBar(row, input.blendsPlan)}${renderForecastTick(row, key)}<span class="ratio-target-line" data-testid="ratio-target-line-${key}" style="left: ${at(100, 100)}%"></span></div>
    ${renderValue(row, key, input)}
  </div>`;
}

function cause(gap: RatioGapReading): string {
  if (gap.planGap === null || gap.spendingGap === null) return "";
  const planExplains = Math.sign(gap.planGap) === Math.sign(gap.gap) && Math.abs(gap.planGap) >= Math.abs(gap.spendingGap);
  if (planExplains) return `: the plan already put it ${dollars(gap.planGap)} ${gapWord(gap.bucket, gap.planGap)}`;
  return `: ${dollars(gap.spendingGap)} ${gap.spendingGap > 0 ? "more" : "less"} than the plan`;
}

function renderReading(input: RatioTargetsInput): string {
  const { gap } = input;
  if (!gap) return "";
  const when = input.blendsPlan ? " at month end" : "";
  const lead = `${escapeHtml(gap.bucket)} ${dollars(gap.gap)} ${gapWord(gap.bucket, gap.gap)} target${when}`;
  return `<p class="ratio-targets-reading" data-testid="ratio-target-reading"><strong>${lead}</strong>${cause(gap)}.</p>`;
}

function screenReaderItem(row: RatioDollars): string {
  const name = escapeHtml(row.bucket);
  const forecast = row.plan === null ? "" : `, plan ${dollars(row.plan)}`;
  const target = `target ${dollars(row.target)}`;
  if (row.actual === null) return `<li>${name}: no spending${forecast}, ${target}</li>`;
  const split = (row.pending ?? 0) > 0 ? ` (${dollars(row.spent ?? 0)} spent + ${dollars(row.pending ?? 0)} still to come)` : "";
  const gap = row.gap ?? 0;
  const off = Math.round(gap) === 0 ? "on target" : `${dollars(gap)} ${gapWord(row.bucket, gap)} target`;
  return `<li>${name}: actual ${dollars(row.actual)}${split}${forecast}, ${target}, ${off}</li>`;
}

function renderLegend(input: RatioTargetsInput): string {
  const pending = input.blendsPlan ? `<span><i class="ratio-targets-swatch is-pending"></i>Still to come</span>` : "";
  const forecast = input.rows.some((row) => row.plan !== null) ? `<span><i class="ratio-targets-swatch is-forecast"></i>Plan</span>` : "";
  return `<p class="ratio-targets-legend" aria-hidden="true"><span><i class="ratio-targets-swatch"></i>Spent</span>${pending}${forecast}<span><i class="ratio-targets-swatch is-target"></i>Target</span></p>`;
}

/** Per bucket a bar scaled to its own target, so every target is one line down the card (#2201) */
export function renderRatioTargets(input: RatioTargetsInput): string {
  if (input.rows.length === 0) return "";
  return `<div class="ratio-targets" data-testid="ratio-targets">
    ${input.rows.map((row) => renderRow(row, input)).join("")}
    ${renderLegend(input)}
    <ul class="sr-only">${input.rows.map(screenReaderItem).join("")}</ul>
    ${renderReading(input)}
  </div>`;
}

export function getRatioTargetsStyles(): string {
  return `
    .ratio-targets { --ratio-hatch: ${RATIO_HATCH}; display: grid; gap: var(--space-2); }
    .ratio-targets-row { display: grid; grid-template-columns: minmax(4.5rem, auto) minmax(0, 1fr) minmax(7.5rem, auto); align-items: center; gap: var(--space-2); }
    .ratio-targets-name { margin: 0; font-size: var(--text-sm); font-weight: 600; color: var(--text-color); }
    .ratio-targets-name a { display: inline-block; }
    .ratio-targets-name small { display: block; font-size: var(--text-xs); font-weight: 400; color: var(--muted-color); font-variant-numeric: tabular-nums; }
    .ratio-targets-track { position: relative; height: 22px; }
    .ratio-targets-track::before { content: ""; position: absolute; inset: 8px 0; border-radius: 2px; background: var(--border-color); }
    .ratio-target-spent, .ratio-target-pending { position: absolute; top: 4px; bottom: 4px; left: 0; border-radius: 0 3px 3px 0; background: var(--bucket-fill); }
    .ratio-target-pending { background: var(--ratio-hatch), var(--bucket-fill); }
    .ratio-target-forecast { position: absolute; top: 0; bottom: 0; width: 0; border-left: 2px dashed var(--muted-color); }
    .ratio-target-line { position: absolute; top: -4px; bottom: -4px; width: 0; border-left: 2px solid var(--text-color); }
    .ratio-targets-value { margin: 0; text-align: right; font-size: var(--text-xs); line-height: 1.3; color: var(--muted-color); font-variant-numeric: tabular-nums; }
    .ratio-targets-value b { display: block; font-size: var(--text-sm); color: var(--text-color); }
    .ratio-targets-legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-xs); color: var(--muted-color); }
    .ratio-targets-swatch { display: inline-block; width: 14px; height: 10px; margin-right: 4px; vertical-align: -1px; background: var(--muted-color); }
    .ratio-targets-swatch.is-pending { background: ${RATIO_HATCH}, var(--muted-color); }
    .ratio-targets-swatch.is-forecast { width: 0; height: 12px; background: none; border-left: 2px dashed var(--muted-color); }
    .ratio-targets-swatch.is-target { width: 0; height: 14px; background: none; border-left: 2px solid var(--text-color); }
    .ratio-targets-reading { margin: 0; font-size: var(--text-sm); color: var(--muted-color); }
    .ratio-targets-reading strong { color: var(--text-color); }
    @media (max-width: 767px) {
      .ratio-targets-row { grid-template-columns: minmax(4rem, auto) minmax(0, 1fr) minmax(6.5rem, auto); }
      .ratio-targets-name a { min-height: 44px; line-height: 44px; }
    }
  `;
}
