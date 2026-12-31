import { escapeHtml } from "../BaseView";
import { bucketColor } from "./BucketColor";
import { bucketKey } from "../../models/Bucket";
import type { RatioDollars } from "../../models/RatioView";
import { centsTitle, dollars, gapWord, signedCents, signedDollars, signedPoints } from "./RatioDollarWords";

export interface RatioScorecardInput {
  rows: RatioDollars[];
  blendsPlan: boolean;
  noSpendingLabel?: string;
  bucketLink?: (bucketKey: string, label: string) => string;
}

const NO_SPENDING_YET = "no spending yet";

const FORECAST_COLUMN = "ratio-score-forecast";

function cell(main: string, sub: string, className = "", title = ""): string {
  return `<td${className ? ` class="${className}"` : ""}${title ? ` title="${title}"` : ""}>${main}<small>${sub}</small></td>`;
}

function moneyCell(amount: number, sub: string, className = ""): string {
  return cell(dollars(amount), sub, className, centsTitle(amount));
}

function actualCell(row: RatioDollars, input: RatioScorecardInput): string {
  if (row.actual === null) return cell("—", escapeHtml(input.noSpendingLabel ?? NO_SPENDING_YET));
  const split = input.blendsPlan && (row.pending ?? 0) > 0 ? `${dollars(row.spent ?? 0)} spent + ${dollars(row.pending ?? 0)}` : `${row.actualShare}%`;
  return moneyCell(row.actual, split);
}

function gapCell(row: RatioDollars): string {
  if (row.gap === null) return cell("—", "");
  const points = row.gapPoints ?? 0;
  const words = Math.round(row.gap) === 0 ? "on target" : `${signedPoints(points)} pts ${gapWord(row.bucket, row.gap)}`;
  return cell(signedDollars(row.gap), words, "ratio-score-gap", signedCents(row.gap));
}

function nameCell(row: RatioDollars, input: RatioScorecardInput): string {
  const name = escapeHtml(row.bucket);
  const label = input.bucketLink ? input.bucketLink(bucketKey(row.bucket), `${name}<span class="sr-only"> categories</span>`) : name;
  return `<th scope="row"><span class="ratio-score-swatch" aria-hidden="true"></span>${label}</th>`;
}

function renderRow(row: RatioDollars, input: RatioScorecardInput, withForecast: boolean): string {
  const key = escapeHtml(bucketKey(row.bucket));
  const forecast = withForecast ? (row.plan === null ? cell("—", "", FORECAST_COLUMN) : moneyCell(row.plan, `${row.planShare}%`, FORECAST_COLUMN)) : "";
  return `<tr data-testid="ratio-score-row-${key}" style="--bucket-fill: ${bucketColor(row.bucket, row.colorCode)}">
    ${nameCell(row, input)}${moneyCell(row.target, `${row.targetPercentage}%`)}${forecast}${actualCell(row, input)}${gapCell(row)}
  </tr>`;
}

/** Target, Plan and Actual per bucket in dollars, each with its share, and the gap to target (#2201) */
export function renderRatioScorecard(input: RatioScorecardInput): string {
  if (input.rows.length === 0) return "";
  const withForecast = input.rows.some((row) => row.plan !== null);
  const heads = ["Bucket", "Target", ...(withForecast ? ["Plan"] : []), "Actual", "vs target"];
  return `<div class="ratio-score-wrap">
    <table class="ratio-score" data-testid="ratio-scorecard">
      <thead><tr>${heads.map((head) => `<th scope="col"${head === "Plan" ? ` class="${FORECAST_COLUMN}"` : ""}>${head}</th>`).join("")}</tr></thead>
      <tbody>${input.rows.map((row) => renderRow(row, input, withForecast)).join("")}</tbody>
    </table>
  </div>`;
}

export function getRatioScorecardStyles(): string {
  return `
    .ratio-score-wrap { overflow-x: auto; }
    .ratio-score { width: 100%; border-collapse: collapse; font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    .ratio-score th, .ratio-score td { padding: var(--space-2); text-align: right; border-bottom: 1px solid var(--border-color); white-space: nowrap; }
    .ratio-score thead th { padding-top: 0; font-size: var(--text-xs); font-weight: 600; color: var(--muted-color); }
    .ratio-score th:first-child { padding-left: 0; text-align: left; }
    .ratio-score tbody th { font-weight: 600; color: var(--text-color); }
    .ratio-score tbody tr:last-child > * { border-bottom: 0; }
    .ratio-score td small { display: block; font-size: var(--text-xs); color: var(--muted-color); }
    .ratio-score-gap { font-weight: 700; }
    .ratio-score-swatch { display: inline-block; width: 10px; height: 10px; margin-right: var(--space-1); border-radius: 2px; background: var(--bucket-fill); }
    @media (max-width: 767px) { .ratio-score tbody th a { display: inline-block; min-height: 44px; line-height: 44px; } }
    @media (max-width: 480px) {
      .ratio-score .ratio-score-forecast { display: none; }
      .ratio-score th, .ratio-score td { padding: var(--space-2) var(--space-1); }
      .ratio-score td small { white-space: normal; }
    }
  `;
}
