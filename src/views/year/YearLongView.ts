/** Year's long view (Y2, #2485): the plan's net worth with What-if's chart, the split year by year beside it, and the growth assumptions as chips */

import { WHAT_IF_PAGE } from "../../models/WhatIfPage";
import type { ProjectionSettings, ProjectionSettingsMap, SavingsWhatIf } from "../../models/ProjectionSettings";
import type { BucketSplitShare } from "../../models/WhatIfEffects";
import type { SplitReading, YearPageData, YearRow } from "../../models/YearPage";
import { escapeHtml, formatMoney } from "../BaseView";
import { renderNetWorthChart, type NetWorthSeries } from "../components/NetWorthChart";
import { renderSplitBar } from "../components/RatioBar";
import { bucketColor } from "../components/BucketColor";
import { renderYearsDebt } from "../components/YearsDebt";
import { joinAnd } from "../whatif/WhatIfColumns";
import { accountPageUrl } from "../../models/AccountPage";
import type { AccountLedger } from "../../models/AccountGrowth";
import { chartBands, renderYearAccounts } from "./YearAccounts";
import { ACCOUNTS_PATH } from "../../models/AccountsPage";
import { OWNED_RATE_SETTING, type OwnedPath } from "../../models/OwnedAsset";
import { renderYearsOwned, signedRate } from "../components/YearsOwned";
import { ownedRateAnchor } from "../accounts/OwnedGroup";

// Enough rows to read the drift beside a 220px chart: this year, next, then evenly to the last.
const SPLIT_ROWS = 5;

const PENCIL = '<svg class="year-chip-pencil" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

interface ChipWords {
  label: string;
  edit: string;
  unit: string;
  value: (rate: number) => string;
}

const rate = (value: number) => `${Number(value.toFixed(2))}%`;
const perYear = (value: number) => `+${rate(value)} a year`;

const CHIPS: Record<keyof ProjectionSettingsMap, ChipWords> = {
  investment_growth_rate: { label: "Investments by default", edit: "Investment accounts grow, by default", unit: "% a year", value: rate },
  savings_interest_rate: { label: "Cash by default", edit: "Cash accounts earn, by default", unit: "% a year", value: rate },
  inflation_rate: { label: "Spending", edit: "Spending grows", unit: "% a year", value: perYear },
  income_growth_rate: { label: "Income", edit: "Income grows", unit: "% a year", value: (v) => (v === 0 ? "flat" : perYear(v)) },
  home_value_rate: { label: "Homes by default", edit: "Homes gain or lose a year, by default", unit: "% a year", value: signedRate },
  car_value_rate: { label: "Cars by default", edit: "Cars gain or lose a year, by default", unit: "% a year", value: signedRate },
  other_value_rate: { label: "Other things by default", edit: "Other things gain or lose a year, by default", unit: "% a year", value: signedRate },
};

const CHIP_ORDER = Object.keys(CHIPS) as (keyof ProjectionSettingsMap)[];

const whole = (amount: number) => formatMoney(amount, { whole: true });

// The plan's net worth line over the bands that add to it, account by account (#2583).
function seriesOf(rows: YearRow[]): NetWorthSeries[] {
  return [{ key: "plan", label: "Net worth", style: "solid", values: Object.fromEntries(rows.map((row) => [row.year, Math.round(row.netWorth)])) }];
}

function chart(data: YearPageData): string {
  const fromYear = data.rows[0].year;
  const toYear = data.rows[data.rows.length - 1].year;
  const bands = chartBands(data.bands);
  return renderNetWorthChart({
    title: `Net worth on the plan, ${fromYear} to ${toYear}`,
    fromYear,
    toYear,
    series: seriesOf(data.rows),
    ...(bands.length ? { bands, pickYear: toYear } : {}),
  });
}

function growthWords(settings: Pick<ProjectionSettingsMap, "inflation_rate" | "income_growth_rate">): string {
  const { inflation_rate: prices, income_growth_rate: income } = settings;
  if (prices === income) return "";
  const incomeWords = income === 0 ? "income stays flat" : `income grows ${rate(income)}`;
  return ` Spending grows ${rate(prices)} a year; ${incomeWords}.`;
}

/** The split's one line: the first bucket outside its standard and where it ends, or that none leaves it */
export function splitReadingWords(reading: SplitReading, settings: Pick<ProjectionSettingsMap, "inflation_rate" | "income_growth_rate">): string {
  if (reading.kind === "within") {
    const names = joinAnd(reading.lines.map((line) => line.bucket));
    return `${names} stay within ${reading.lines.map((line) => line.line).join("/")} through ${reading.lastYear}.${growthWords(settings)}`;
  }
  const side = reading.isFloor ? "under" : "past";
  const when = reading.already ? `from ${reading.from.year}` : `in ${reading.from.year}`;
  const end = reading.last.year === reading.from.year ? "" : `, about ${reading.last.share}% by ${reading.last.year}`;
  return `The plan puts ${reading.bucket} ${side} the ${reading.line}% standard ${when} (${reading.from.share}%)${end}.${growthWords(settings)}`;
}

/** This year, next, then every few years to the last */
export function splitRowsShown(rows: YearRow[]): YearRow[] {
  const last = rows.length - 1;
  const step = Math.max(1, Math.round(last / SPLIT_ROWS));
  return rows.filter((_, i) => i <= 1 || i === last || (i - 1) % step === 0);
}

function barOf(split: BucketSplitShare[], plan: boolean): string {
  return renderSplitBar(
    split.map((s) => ({ categoryName: s.bucket, targetPercentage: s.line, actualPercentage: s.share ?? 0 })),
    { plan },
  );
}

/** A row's bar and its first bucket's share, or nothing with no split to read */
export function splitCell(split: BucketSplitShare[], plan: boolean): string {
  const first = split[0];
  if (!first || first.share === null) return "";
  return `${barOf(split, plan)}<span class="year-split-share">${escapeHtml(first.bucket)} <b>${Math.round(first.share)}%</b></span>`;
}

function splitRow(row: YearRow, thisYear: number): string {
  return `<li class="year-split-row" data-testid="year-split-row" data-year="${row.year}"><b class="year-split-year">${row.year}</b>${splitCell(row.split, row.year !== thisYear)}</li>`;
}

function splitKey(split: BucketSplitShare[]): string {
  const items = split.map((s) => `<li class="ratio-legend-item"><span class="ratio-legend-swatch" style="background: ${bucketColor(s.bucket)}"></span>${escapeHtml(s.bucket)} ${s.line}%</li>`).join("");
  return `<ul class="ratio-legend year-split-key">${items}</ul>`;
}

function splitColumn(data: YearPageData): string {
  const thisYear = data.rows[0].year;
  const sample = data.rows.find((row) => row.split.some((s) => s.share !== null));
  const body = sample
    ? `<ol class="year-split-rows">${splitRowsShown(data.rows).map((row) => splitRow(row, thisYear)).join("")}</ol>
      ${splitKey(sample.split)}
      ${data.reading ? `<p class="year-split-reading" data-testid="year-split-reading">${escapeHtml(splitReadingWords(data.reading, data.projection.settings))}</p>` : ""}`
    : `<p class="year-muted">The split shows once a budget rule sorts spending into Needs, Wants and Savings.</p>`;
  return `<section class="year-split" data-testid="year-split" aria-labelledby="year-split-title">
      <h3 class="year-subtitle" id="year-split-title">The split, year by year</h3>
      ${body}
    </section>`;
}

function includesLine(inPlan: string[]): string {
  const what = inPlan.length ? `Includes ${escapeHtml(joinAnd(inPlan))}` : "No what-ifs in the plan";
  return `<p class="year-includes" data-testid="year-includes">${what} · <a href="${WHAT_IF_PAGE}" hx-get="${WHAT_IF_PAGE}" hx-target="#main" hx-push-url="true">Compare what-ifs ›</a></p>`;
}

// The phone's decimal keypad has no minus, so a setting that can go below zero takes the full keyboard.
function inputMode(setting: ProjectionSettings): string {
  return setting.min_value !== null && setting.min_value < 0 ? "" : ' inputmode="decimal"';
}

function chip(setting: ProjectionSettings, key: keyof ProjectionSettingsMap): string {
  const words = CHIPS[key];
  const id = `year-chip-${key}`;
  const bounds = `${setting.min_value !== null ? ` min="${setting.min_value}"` : ""}${setting.max_value !== null ? ` max="${setting.max_value}"` : ""}`;
  return `<form class="year-chip" data-chip="${key}" data-error-target=".year-chip-error" data-testid="${id}" hx-put="/years/assumption" hx-target="#main">
      <input type="hidden" name="key" value="${key}">
      <button type="button" class="year-chip-show" data-action="edit-assumption" aria-expanded="false" aria-controls="${id}-edit">${words.label} <b>${escapeHtml(words.value(setting.setting_value))}</b>${PENCIL}<span class="sr-only">, change</span></button>
      <div class="year-chip-edit" id="${id}-edit" hidden>
        <label for="${id}-input">${words.edit}</label>
        <input id="${id}-input" class="form-input year-chip-input" type="number" name="value" value="${setting.setting_value}" step="0.1"${inputMode(setting)}${bounds} required>
        <span class="year-muted">${words.unit}</span>
        <button type="submit" class="btn btn-primary btn-sm">Save</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="cancel-assumption">Cancel</button>
        <div class="year-chip-error" data-testid="year-chip-error"></div>
      </div>
    </form>`;
}

// A kind's default shows once the household owns something of that kind (#2611).
function shownChip(key: keyof ProjectionSettingsMap, owned: OwnedPath[]): boolean {
  const kind = (Object.keys(OWNED_RATE_SETTING) as OwnedPath["kind"][]).find((k) => OWNED_RATE_SETTING[k] === key);
  return !kind || owned.some((path) => path.kind === kind);
}

function chips(data: YearPageData): string {
  const owned = data.projection.ownedPaths ?? [];
  const byKey = new Map(data.assumptions.map((setting) => [setting.setting_key, setting]));
  const list = CHIP_ORDER.filter((key) => byKey.has(key) && shownChip(key, owned)).map((key) => chip(byKey.get(key)!, key)).join("");
  return `<div class="year-chips" data-testid="year-chips"><span class="year-muted">Grown on:</span>${list}</div>${ownRates(data.projection.accountLedger, owned)}`;
}

function accountRates(ledger: AccountLedger | undefined): string[] {
  const own = (ledger?.accounts ?? []).filter((account) => !account.isDefault && account.accountId !== null);
  return own.map((account) => {
    const url = accountPageUrl(account.accountId as number);
    return `<a href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true">${escapeHtml(account.name)}</a> ${escapeHtml(rate(account.rate))}`;
  });
}

// A full navigation, not htmx, so the row's rate is there to open when the Owned controller starts.
function ownedRates(owned: OwnedPath[]): string[] {
  return owned.filter((path) => !path.isDefault).map((path) => `<a href="${ACCOUNTS_PATH}#${ownedRateAnchor(path.id)}">${escapeHtml(path.name)}</a> ${escapeHtml(signedRate(path.rate))}`);
}

// An account or owned thing with its own rate moves at it, not the chip's; each links to where its rate is set (#2580, #2611).
function ownRates(ledger: AccountLedger | undefined, owned: OwnedPath[]): string {
  const items = [...accountRates(ledger), ...ownedRates(owned)];
  if (items.length === 0) return "";
  return `<p class="year-own-rates year-muted" data-testid="year-own-rates">Own rates: ${items.join(" · ")}</p>`;
}

const TRADE: Record<SavingsWhatIf["relation"], string> = { below: "spent today instead", at: "", above: "kept for tomorrow instead" };

function savingsLeads(whatIf: SavingsWhatIf | null): string {
  if (!whatIf) return "";
  const trade = TRADE[whatIf.relation] ? ` · ${whole(whatIf.yearlyDifference)} a year ${TRADE[whatIf.relation]}` : "";
  return `<p class="year-savings-leads" data-testid="year-savings-leads"><span class="year-muted">Where Savings leads:</span> saving ${Math.round(whatIf.today.share)}% today → <b>${whole(whatIf.today.endNetWorth)}</b> by ${whatIf.year} · at the ${Math.round(whatIf.standard.share)}% standard → <b>${whole(whatIf.standard.endNetWorth)}</b>${trade}</p>`;
}

export function renderYearLongView(data: YearPageData): string {
  return `<section class="year-card year-long-view" aria-label="Net worth and the split">
      <div class="year-long-grid">
        <div class="year-chart">${chart(data)}${includesLine(data.inPlan)}</div>
        ${splitColumn(data)}
      </div>
      ${renderYearAccounts(data)}
      ${chips(data)}
      <div class="year-debt">${renderYearsDebt(data.projection)}${renderYearsOwned(data.projection)}</div>
      ${savingsLeads(data.savingsWhatIf)}
    </section>`;
}
