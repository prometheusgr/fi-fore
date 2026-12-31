/** Year by year (Y2, #2485): a compact row per year that opens to its months, behind on what happened and ahead on the plan */

import type { BucketShare, YearFigureMonth, YearFigures } from "../../models/MonthTrends";
import type { BucketSplitShare } from "../../models/WhatIfEffects";
import type { YearPageData, YearRow } from "../../models/YearPage";
import type { YearCheckIn } from "../../models/MonthState";
import { escapeHtml, formatMoney } from "../BaseView";
import { htmxLink, monthPlanUrl } from "../components/MonthLensBar";
import { formatMonthDisplay, monthWords, relativeYear } from "../../utils/dateUtils";
import { splitCell } from "./YearLongView";

const MINUS = "−";
const NONE = "—";
// Under a dollar off the plan is rounding, not a difference.
const ON_PLAN_DOLLARS = 1;

const whole = (amount: number) => formatMoney(amount, { whole: true });

function signed(amount: number): string {
  const text = whole(Math.abs(amount));
  return amount < 0 ? `${MINUS}${text}` : `+${text}`;
}

export interface MonthsOptions {
  today: string;
  // The year's standards, so a month's bar ticks the same lines as its year's.
  lines: BucketSplitShare[];
}

function monthsUrl(year: number): string {
  return `/years/months?year=${year}`;
}

function trendsUrl(year: number): string {
  return `/api/month?year=${year}`;
}

// The year's figures against its plan: how it ends, what came in, went out and was saved so far, and what is still to come.
function answerLine(figures: YearFigures): string {
  const gap = figures.total.saved - figures.plan.saved;
  const ends =
    Math.abs(gap) < ON_PLAN_DOLLARS
      ? `${figures.year} ends on the plan's savings`
      : `${figures.year} ends about ${whole(Math.abs(gap))} ${gap < 0 ? "below" : "above"} the plan's savings`;
  const soFar = `${whole(figures.soFar.moneyIn)} came in, ${whole(figures.soFar.spent)} spent, ${whole(figures.soFar.saved)} saved so far`;
  const still = figures.stillPlanned.spent >= ON_PLAN_DOLLARS ? `; ${whole(figures.stillPlanned.spent)} of spending still planned through December` : "";
  return `<p class="year-answer" data-testid="year-answer"><b>${ends}</b>: ${soFar}${still}.</p>`;
}

function planNote(year: number): string {
  return `<p class="year-muted year-plan-note">Today's plan for ${year}'s months, before growth and inflation.</p>`;
}

function isBlank(row: YearFigureMonth): boolean {
  return row.kind === "past" && row.actual === null && row.plan.moneyIn === 0 && row.plan.spent === 0;
}

function blankLead(months: YearFigureMonth[]): number {
  const first = months.findIndex((row) => !isBlank(row));
  return first === -1 ? months.length : first;
}

function blankLine(months: YearFigureMonth[]): string {
  const first = formatMonthDisplay(months[0].month, "name");
  const range = months.length === 1 ? first : `${first} to ${formatMonthDisplay(months[months.length - 1].month, "name")}`;
  return `<li class="year-month-blank year-muted">${range} · no transactions and no plan yet</li>`;
}

const TAG: Record<YearFigureMonth["kind"], string> = { past: "Done", current: "So far", ahead: "Planned" };

function figure(amount: string, sub: string): string {
  return `<span class="year-figure"><span class="year-figure-value">${amount}</span><span class="year-figure-sub">${sub}</span></span>`;
}

function statusOf(row: YearFigureMonth): string {
  if (row.kind === "ahead") return `<span class="year-muted">Planned</span>`;
  if (row.kind === "current") return `<span class="year-muted">${whole(row.stillPlanned.spent)} still planned</span>`;
  if (!row.actual) return `<span class="year-muted">No transactions</span>`;
  const over = row.actual.spent - row.plan.spent;
  if (Math.abs(over) < ON_PLAN_DOLLARS) return `<span class="year-muted">On plan</span>`;
  return over > 0 ? `<span class="year-over">${whole(over)} over plan</span>` : `<span class="year-muted">${whole(-over)} under plan</span>`;
}

function monthBar(split: BucketShare[] | null | undefined, lines: BucketSplitShare[], plan: boolean): string {
  if (!split) return "";
  const lineOf = new Map(lines.map((line) => [line.bucket, line.line]));
  return splitCell(split.map((s) => ({ bucket: s.bucket, share: s.share, line: lineOf.get(s.bucket) ?? 0 })), plan);
}

function monthFigures(row: YearFigureMonth): string {
  if (row.kind === "ahead" || !row.actual) {
    return `${figure(whole(row.plan.moneyIn), "coming in")}${figure(whole(row.plan.spent), "spending")}${figure(whole(row.plan.saved), "saved")}`;
  }
  const { actual, plan } = row;
  return `${figure(whole(actual.moneyIn), "came in")}${figure(whole(actual.spent), `spent of ${whole(plan.spent)} planned`)}${figure(whole(actual.saved), `saved of ${whole(plan.saved)} planned`)}`;
}

function monthLink(row: YearFigureMonth): string {
  if (row.kind === "ahead") return htmxLink(monthPlanUrl(row.month), 'class="year-month-link"', "Plan items ›");
  return htmxLink(trendsUrl(Number(row.month.slice(0, 4))), 'class="year-month-link"', "Open in Trends ›");
}

function monthRow(row: YearFigureMonth, options: MonthsOptions): string {
  const words = monthWords(row.month, options.today);
  return `<li class="year-month${row.kind === "ahead" ? " is-forecast" : ""}" data-testid="year-month" data-month="${row.month}">
      <span class="year-month-name"><span><b>${formatMonthDisplay(row.month, "name")}</b> <span class="year-tag is-${row.kind}">${TAG[row.kind]}</span></span><span class="year-muted">${escapeHtml(words.text)}</span></span>
      ${monthFigures(row)}
      <span class="year-month-split">${monthBar(row.split, options.lines, row.kind === "ahead")}${statusOf(row)}</span>
      ${monthLink(row)}
    </li>`;
}

/** A year's months: this year with its answer line, a later year from today's plan */
export function renderYearMonths(figures: YearFigures, options: MonthsOptions): string {
  const isThisYear = figures.year === Number(figures.thisMonth.slice(0, 4));
  const lead = blankLead(figures.months);
  const blank = lead > 0 ? blankLine(figures.months.slice(0, lead)) : "";
  const rows = figures.months.slice(lead).map((row) => monthRow(row, options)).join("");
  const trends = `<p class="year-trends-link">${htmxLink(trendsUrl(figures.year), 'data-testid="year-trends-link"', `${figures.year} in Trends ›`)}</p>`;
  return `${isThisYear ? answerLine(figures) : planNote(figures.year)}${trends}<ol class="year-months-list">${blank}${rows}</ol>`;
}

function grewCell(row: YearRow): string {
  return figure(row.grew === null ? NONE : signed(row.grew), "grew that year");
}

// "11 checked in · December in progress" (#2630).
function checkInWords(checkIn: YearCheckIn | undefined): string {
  if (!checkIn) return "";
  const parts = [
    ...(checkIn.checkedIn > 0 ? [`${checkIn.checkedIn} checked in`] : []),
    ...(checkIn.running ? [`${formatMonthDisplay(checkIn.running, "name")} in progress`] : []),
  ];
  return parts.length ? `<span class="year-muted year-check-in" data-testid="year-check-in">${escapeHtml(parts.join(" · "))}</span>` : "";
}

function yearRow(row: YearRow, data: YearPageData, today: string): string {
  const thisYear = data.rows[0].year;
  const open = row.year === data.openYear;
  const panelId = `year-months-${row.year}`;
  const load = open ? "" : ` hx-get="${monthsUrl(row.year)}" hx-target="#${panelId}" hx-trigger="click once"`;
  const lines = data.rows[0].split.length ? data.rows[0].split : row.split;
  const body = open ? renderYearMonths(data.openMonths, { today, lines }) : `<div class="loading-placeholder">Loading…</div>`;
  return `<li class="year-row${row.year === thisYear ? " is-current" : ""}" data-testid="year-row" data-year="${row.year}">
      <div class="year-row-head" data-action="toggle-year">
        <button type="button" class="year-row-toggle" data-action="toggle-year" aria-expanded="${open}" aria-controls="${panelId}"${load}><span class="year-row-chevron" aria-hidden="true"></span><b>${row.year}</b><span class="year-row-words"><span class="year-muted">${relativeYear(row.year, thisYear).text}</span>${row.year === thisYear ? checkInWords(data.checkIn) : ""}</span></button>
        ${figure(whole(row.netWorth), "net worth")}
        ${grewCell(row)}
        <span class="year-row-split">${splitCell(row.split, row.year !== thisYear)}</span>
      </div>
      <div class="year-months" id="${panelId}" data-testid="year-months" data-error-slot${open ? "" : " hidden"}>${body}</div>
    </li>`;
}

export function renderYearRows(data: YearPageData, today: string): string {
  return `<section class="year-card year-rows-card" aria-labelledby="year-rows-title">
      <div class="year-card-head"><h2 class="year-subtitle" id="year-rows-title">Year by year</h2><span class="year-muted">Open a year for its months</span></div>
      <ol class="year-rows">${data.rows.map((row) => yearRow(row, data, today)).join("")}</ol>
    </section>`;
}
