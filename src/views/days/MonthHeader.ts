import { escapeHtml } from "../BaseView";
import { countNeedsReview } from "../reconciliation/sections";
import { daysUrl } from "./DaysTabs";
import { htmxLink, monthMixUrl } from "../components/MonthLensBar";
import { monthPickerChipAttributes, renderMonthPickerDialog } from "../components/MonthPicker";
import { renderPeriodRow, type PeriodStep } from "../components/PeriodRow";
import type { DaysTab } from "../../models/DaysTab";
import type { MonthReview } from "../../services/DaysPageService";
import { addMonths, formatMonthDisplay, monthWords, relativeMonth, stepMonthWithin, type MonthRange } from "../../utils/dateUtils";

export interface MonthHeaderData {
  month: string;
  today: string;
  range: MonthRange | null;
  tab?: DaysTab;
  accountTypes?: string[];
  tabs: string;
}

function monthStep(month: string, direction: -1 | 1, { range, tab, accountTypes }: MonthHeaderData): PeriodStep {
  const target = stepMonthWithin(month, direction, range);
  const adjacent = addMonths(month, direction);
  // A step clamped to the data's edge can land years away, so it names the year.
  const name = !target || target === adjacent ? formatMonthDisplay(adjacent, "name") : formatMonthDisplay(target, "long");
  return {
    url: target ? daysUrl({ month: target, tab, accountTypes }) : null,
    name: `${name}, ${direction < 0 ? "previous" : "next"} month`,
    reason: target ? undefined : direction < 0 ? "Oldest data" : "Latest data",
  };
}

function pickerParams({ month, tab, accountTypes }: MonthHeaderData): URLSearchParams {
  return new URLSearchParams(daysUrl({ month, tab, accountTypes }).split("?")[1]);
}

/** Days' period row (#2335, K3 #2374): ‹ month chip ›, its words and Back to this month, then the Days tabs; the chip opens the month picker */
export function renderMonthHeader(data: MonthHeaderData): string {
  const { month, today, tab, accountTypes } = data;
  const back =
    month !== today.slice(0, 7)
      ? `<a href="${escapeHtml(daysUrl({ tab, accountTypes }))}" class="period-back" data-testid="days-month-current">Back to this month</a>`
      : "";
  return renderPeriodRow({
    idPrefix: "days-month",
    label: formatMonthDisplay(month, "long"),
    relative: monthWords(month, today),
    steps: { previous: monthStep(month, -1, data), next: monthStep(month, 1, data) },
    htmx: false,
    picker: monthPickerChipAttributes(pickerParams(data)),
    dialog: renderMonthPickerDialog(),
    note: back,
    tabs: data.tabs,
    attributes: 'data-controller="month-header" data-testid="days-month-header"',
  });
}

function reviewWords(count: number): string {
  return count > 0
    ? `<span class="month-option-count has-items">${count} to review</span>`
    : `<span class="month-option-count">Nothing to review</span>`;
}

interface PickerListOptions {
  shownMonth: string;
  thisMonth: string;
}

const EMPTY_PICKER = `<p class="month-picker-empty">No month holds transactions yet.</p>`;

type OptionLink = (url: string, attrs: string, body: string) => string;

const plainLink: OptionLink = (url, attrs, body) => `<a href="${escapeHtml(url)}" ${attrs}>${body}</a>`;

interface PickerOption {
  attrs: string;
  name: string;
  relative: { label: string; relation: string };
  url: string;
  after?: string;
}

function renderPickerOptions(options: PickerOption[], empty: string, link: OptionLink): string {
  if (options.length === 0) return empty;
  const items = options.map(({ attrs, name, relative, url, after = "" }) => {
    const body = `
        <span class="month-option-name">${name}</span>
        <span class="period-relative is-${relative.relation}" data-testid="days-month-relative">${relative.label}</span>
        ${after}
      `;
    return `<li>${link(url, `class="month-option" data-action="pick-month" data-testid="days-month-option" ${attrs}`, body)}</li>`;
  });
  return `<ul class="month-picker-list" data-testid="days-month-picker-list">${items.join("")}</ul>`;
}

function renderPickerList(
  months: string[],
  options: PickerListOptions,
  href: (month: string) => string,
  after: (index: number) => string,
  link: OptionLink = plainLink,
): string {
  const items = months.map((month, index) => ({
    attrs: `data-month="${month}"${month === options.shownMonth ? ' aria-current="true"' : ""}`,
    name: formatMonthDisplay(month, "long"),
    relative: relativeMonth(month, options.thisMonth),
    url: href(month),
    after: after(index),
  }));
  return renderPickerOptions(items, EMPTY_PICKER, link);
}

/** Days' picker: every month that holds transactions, newest first, with its relative label and open review count */
export function renderMonthPickerList(reviews: MonthReview[], options: PickerListOptions & { tab?: DaysTab; accountTypes?: string[] }): string {
  const { tab, accountTypes } = options;
  return renderPickerList(
    reviews.map((review) => review.month),
    options,
    (month) => daysUrl({ month, tab, accountTypes }),
    (index) => {
      const review = reviews[index];
      return reviewWords(countNeedsReview(review.unmatchedForecasts, review.unmatchedTransactions, review.matchSuggestions, review.offAmount, review.transferSuggestions, review.ended));
    },
  );
}

/** How it adds up: the same months onto one month's 50/30/20, without Days' review counts (#2374); links swap #main (#2389) */
export function renderLensMonthPickerList(
  months: string[],
  options: PickerListOptions,
  urlOf: (month: string) => string = monthMixUrl,
): string {
  return renderPickerList(months, options, urlOf, () => "", htmxLink);
}

export function getMonthHeaderStyles(): string {
  return `
    .period-back {
      display: inline-flex;
      align-items: center;
      min-height: var(--target-min);
      color: var(--accent-hover);
      font-size: var(--text-sm);
      font-weight: 600;
    }
  `;
}
