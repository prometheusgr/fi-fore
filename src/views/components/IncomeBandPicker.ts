import { escapeHtml, formatMoney } from "../BaseView";
import { benchmarkFootnotes } from "../../services/benchmarkCopy";
import { CLEAR_INCOME_BAND, INCOME_BANDS, type BandBenchmark, type IncomeBand } from "../../services/incomeBand";

export const INCOME_BAND_URL = "/api/mix/income-band";
export const BENCHMARKS_DOC_URL = "https://github.com/prometheusgr/fi-fore/blob/main/docs/BENCHMARKS.md";

// The Mix page the band was picked on, so the route reloads that same period.
export interface BandPeriodField {
  name: "month" | "year";
  value: string;
}

function dollars(amount: number): string {
  return formatMoney(amount).replace(/\.00$/, "");
}

export function incomeBandLabel({ lowerBound, upperBound }: IncomeBand): string {
  if (lowerBound === null && upperBound !== null) return `Under ${dollars(upperBound + 1)}`;
  if (upperBound === null && lowerBound !== null) return `${dollars(lowerBound)} or more`;
  return `${dollars(lowerBound ?? 0)} – ${dollars(upperBound ?? 0)}`;
}

function renderBandButton(band: IncomeBand, chosen: string | null): string {
  return `<button type="submit" name="band" value="${band.id}" class="btn btn-secondary btn-sm" aria-pressed="${band.id === chosen}">${incomeBandLabel(band)}</button>`;
}

function renderSummary(benchmark: BandBenchmark | null): string {
  if (!benchmark) {
    return `<summary data-testid="income-band-prompt">See how your mix compares to similar households — pick an income band</summary>`;
  }
  const band = INCOME_BANDS.find((entry) => entry.id === benchmark.band);
  return `<summary data-testid="income-band-change">Income band: ${band ? incomeBandLabel(band) : ""} before taxes · Change</summary>`;
}

function renderFootnote(benchmark: BandBenchmark | null): string {
  if (!benchmark) return "";
  const lines = benchmarkFootnotes(benchmark).map((line) => `<p class="ratio-footnote">${escapeHtml(line)}</p>`).join("");
  return `<div class="benchmark-footnote" data-testid="benchmark-footnote">${lines}<p class="ratio-footnote"><a href="${BENCHMARKS_DOC_URL}" target="_blank" rel="noopener noreferrer">How the band figures are derived</a></p></div>`;
}

// Two clicks from the same place: open the picker, pick a band; the route reloads the Mix with it.
export function renderIncomeBandPicker(benchmark: BandBenchmark | null, period: BandPeriodField): string {
  const chosen = benchmark?.band ?? null;
  const buttons = INCOME_BANDS.map((band) => renderBandButton(band, chosen)).join("");
  const clear = benchmark
    ? `<button type="submit" name="band" value="${CLEAR_INCOME_BAND}" class="btn btn-secondary btn-sm">Don't compare</button>`
    : "";
  return `
    <div class="income-band" data-testid="income-band">
      ${renderFootnote(benchmark)}
      <details class="income-band-picker">
        ${renderSummary(benchmark)}
        <form hx-post="${INCOME_BAND_URL}" class="income-band-form" data-testid="income-band-form">
          <input type="hidden" name="${period.name}" value="${escapeHtml(period.value)}">
          <p class="income-band-hint">Your household's yearly income before taxes. fi-fore keeps only the band you pick, never your income.</p>
          <div class="income-band-options" role="group" aria-label="Income band">${buttons}${clear}</div>
        </form>
      </details>
    </div>
  `;
}

export function getIncomeBandStyles(): string {
  return `
    .income-band { margin-top: var(--space-3); }
    .benchmark-footnote { margin-bottom: var(--space-2); }
    .income-band-picker summary { cursor: pointer; color: var(--primary-color); font-size: var(--text-sm); }
    .income-band-hint { margin: var(--space-2) 0; font-size: var(--text-sm); color: var(--muted-color); }
    .income-band-options { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .income-band-options [aria-pressed="true"] { font-weight: 700; border-color: var(--primary-color); }
  `;
}
