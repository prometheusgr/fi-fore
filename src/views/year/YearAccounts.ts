/** Year's net worth by account (#2583): the bands the chart stacks, and a year's detail listing each account's balance and growth */

import type { NetWorthBand as BandData, NetWorthBandLine, NetWorthBands } from "../../models/NetWorthBands";
import type { YearPageData } from "../../models/YearPage";
import { escapeHtml, formatMoney } from "../BaseView";
import { bandSwatch, type ChartBand } from "../components/NetWorthChart";
import { joinAnd } from "../whatif/WhatIfColumns";

const MINUS = "−";
const NONE = "—";
// Validated together as a categorical set, every pair apart for colour-blind readers; an account keeps its slot at every range (#2613).
export const ACCOUNT_FILLS = ["var(--series-2)", "var(--series-3)", "var(--series-7)", "var(--series-4)"];
const OTHER_FILL = "var(--text-disabled)";
const OWNED_FILL = "var(--text-muted)";
const OWED_FILL = "var(--text)";
// The reading names the accounts growth adds most to; more reads as a list, not a fact.
const READING_ACCOUNTS = 3;

const rate = (value: number) => `${Number(value.toFixed(2))}%`;

function signedWhole(amount: number): string {
  const text = formatMoney(Math.abs(amount), { whole: true });
  return amount < 0 && text !== "$0" ? `${MINUS}${text}` : text;
}

function plusWhole(amount: number): string {
  const text = signedWhole(amount);
  return amount > 0 && text !== "$0" ? `+${text}` : text;
}

function fillOf(band: BandData): string {
  if (band.kind === "account") return ACCOUNT_FILLS[band.slot! % ACCOUNT_FILLS.length];
  if (band.kind === "owned") return OWNED_FILL;
  if (band.kind === "owed") return OWED_FILL;
  return OTHER_FILL;
}

/** The chart's bands, coloured: each kept account its slot's colour, Other, Owned hatched, Owed */
export function chartBands(bands: NetWorthBands): ChartBand[] {
  return bands.bands.map((band) => ({
    key: band.key,
    label: band.label,
    fill: fillOf(band),
    ...(band.kind === "owned" ? { pattern: "hatch" as const } : {}),
    values: Object.fromEntries(bands.years.map((year, i) => [year, Math.round(band.values[i])])),
  }));
}

function swatch(band: BandData | undefined): string {
  return band ? bandSwatch(fillOf(band), band.kind === "owned") : "";
}

function rateCell(line: NetWorthBandLine): string {
  if (line.kind === "owned") return "each at its rate";
  return line.rate === null ? NONE : `${rate(line.rate)}<span class="year-accounts-wide"> a year</span>`;
}

// A year's figures ride in the cell as one "|"-joined list, so the table is drawn once whatever the range; the controller shows the picked year's.
const yearList = (texts: string[]) => escapeHtml(texts.join("|"));

function growthTexts(line: NetWorthBandLine, years: number): string[] {
  return Array.from({ length: years }, (_, i) => (line.growth === null || i === 0 ? NONE : plusWhole(line.growth[i])));
}

function lineRow(line: NetWorthBandLine, picked: number, bandOf: Map<string, BandData>): string {
  const growth = growthTexts(line, line.balances.length);
  return `<tr data-band="${escapeHtml(line.band)}">
      <th scope="row"><span class="year-accounts-name">${swatch(bandOf.get(line.band))}${escapeHtml(line.label)}</span></th>
      <td class="year-muted">${rateCell(line)}</td>
      <td class="year-num" data-balances="${yearList(line.whole.map(signedWhole))}">${signedWhole(line.whole[picked])}</td>
      <td class="year-num" data-growths="${yearList(growth)}">${growth[picked]}</td>
    </tr>`;
}

function yearTable(data: YearPageData, bandOf: Map<string, BandData>): string {
  const { years, lines } = data.bands;
  const at = years.length - 1;
  const picked = years[at];
  const totals = data.projection.projections.map((row) => signedWhole(row.endNetWorth));
  return `<table class="year-accounts-table" data-testid="year-accounts-table" data-year="${picked}" data-first-year="${years[0]}">
      <caption class="sr-only">Each account at the end of <span data-year-label>${picked}</span></caption>
      <thead><tr><th scope="col">Account</th><th scope="col">Rate</th><th scope="col" class="year-num">End of <span data-year-label>${picked}</span></th><th scope="col" class="year-num">Growth<span class="year-accounts-wide"> that year</span></th></tr></thead>
      <tbody>${lines.map((line) => lineRow(line, at, bandOf)).join("")}</tbody>
      <tfoot><tr><th scope="row">Net worth</th><td></td><td class="year-num" data-testid="year-accounts-total" data-totals="${yearList(totals)}">${totals[at]}</td><td></td></tr></tfoot>
    </table>`;
}

function stepper(step: -1 | 1, picked: number, years: number[]): string {
  const to = picked + step;
  const can = years.includes(to);
  const label = can ? `Show ${to}` : step < 0 ? "No earlier year" : "No later year";
  return `<button type="button" class="btn btn-secondary btn-sm year-accounts-step" data-action="year-accounts-step" data-step="${step}" aria-label="${label}"${can ? "" : " disabled"}><span aria-hidden="true">${step < 0 ? "‹" : "›"}</span></button>`;
}

const LANDS: Record<"cash" | "investment", string> = {
  cash: "takes the plan's money left over each year, on top of its rate",
  investment: "takes the plan's investing each year, on top of its rate",
};

function landsLine(lines: NetWorthBandLine[]): string {
  const facts = lines.filter((line) => line.lands !== null).map((line) => `${escapeHtml(line.label)} ${LANDS[line.lands!]}`);
  return facts.length ? `<p class="year-muted year-accounts-note" data-testid="year-accounts-lands">${facts.join(". ")}.</p>` : "";
}

/** The last year's growth, account by account, as facts */
export function accountsReadingWords(bands: NetWorthBands): string {
  const last = bands.years.length - 1;
  if (last < 1) return "";
  const growing = bands.lines
    .filter((line) => line.kind === "account" && line.growth !== null && Math.round(line.growth[last]) > 0)
    .sort((a, b) => b.growth![last] - a.growth![last])
    .slice(0, READING_ACCOUNTS);
  if (!growing.length) return "";
  const parts = growing.map((line) => `${signedWhole(line.growth![last])} to ${line.label} at ${rate(line.rate!)}`);
  return `In ${bands.years[last]} growth adds ${joinAnd(parts)}.`;
}

/** A year's detail beside the chart: each account's balance, rate and growth, the last year shown until another is picked */
export function renderYearAccounts(data: YearPageData): string {
  const { years, lines } = data.bands;
  if (!lines.length) return "";
  const picked = years[years.length - 1];
  const bandOf = new Map(data.bands.bands.map((band) => [band.key, band]));
  const reading = accountsReadingWords(data.bands);
  return `<section class="year-accounts" data-testid="year-accounts" aria-labelledby="year-accounts-title">
      <div class="year-accounts-head">
        <h3 class="year-subtitle" id="year-accounts-title">Each account in <span data-testid="year-accounts-year">${picked}</span></h3>
        <span class="year-accounts-steps">${stepper(-1, picked, years)}${stepper(1, picked, years)}</span>
      </div>
      ${reading ? `<p class="year-accounts-reading" data-testid="year-accounts-reading">${escapeHtml(reading)}</p>` : ""}
      <p class="sr-only" data-testid="year-accounts-said" aria-live="polite"></p>
      <div class="year-accounts-tables">${yearTable(data, bandOf)}</div>
      ${landsLine(lines)}
      <p class="year-muted year-accounts-note">Pick a year on the chart, or step with ‹ ›.</p>
    </section>`;
}
