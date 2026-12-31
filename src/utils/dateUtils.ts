/** Date Utilities - Timezone-safe date handling */

/** Get current month in YYYY-MM format (local timezone) */
export function getCurrentMonth(): string {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth() + 1; // 0-indexed, so add 1
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** Get current date in YYYY-MM-DD format (local timezone) */
export function getCurrentDate(): string {
  return toLocalDateString(new Date());
}

/** Format a Date as YYYY-MM-DD in the local timezone */
export function toLocalDateString(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** True for a time zone name Intl knows, e.g. "America/Los_Angeles" */
export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The YYYY-MM-DD day an instant falls on in a time zone; null means the process's own zone */
export function dateInTimeZone(date: Date, timeZone: string | null): string {
  if (timeZone === null) return toLocalDateString(date);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** True for a YYYY-MM-DD string that names a real day (rejects 2026-02-30) */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  // eslint-disable-next-line no-restricted-syntax -- a bare date parses as UTC midnight, so compare in UTC
  return !isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const MS_PER_DAY = 86_400_000;
// Day 0 of the 1900 date system as Excel, LibreOffice and Sheets count it for any date after February 1900.
const SPREADSHEET_DAY_ZERO = Date.UTC(1899, 11, 30);

/** A YYYY-MM-DD calendar day as a spreadsheet date serial, or null when it names no real day */
export function toSpreadsheetSerial(date: string): number | null {
  if (!isCalendarDate(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  return (Date.UTC(year, month - 1, day) - SPREADSHEET_DAY_ZERO) / MS_PER_DAY;
}

/** Format a Date as its UTC YYYY-MM-DD, for calendar arithmetic and stored instants (a real day is toLocalDateString) */
export function toUtcDateString(date: Date): string {
  // eslint-disable-next-line no-restricted-syntax -- deliberately the UTC day, not the local one
  return date.toISOString().slice(0, 10);
}

/** Format a Date the way SQLite's CURRENT_TIMESTAMP stores it (UTC, no zone), so parseDbTimestamp reads it back */
export function toDbTimestamp(date: Date): string {
  // eslint-disable-next-line no-restricted-syntax -- stored instant, not display
  return date.toISOString().slice(0, 19).replace("T", " ");
}

// SQLite CURRENT_TIMESTAMP is UTC but carries no zone; JS would read it as local time.
const ZONELESS_DATETIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
// JS reads a bare date as UTC midnight, which is the previous day west of UTC.
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a bare YYYY-MM-DD calendar day (no time, no zone) */
export function isDateOnly(value: string): boolean {
  return DATE_ONLY.test(value);
}

/** Parse a stored date or timestamp: zone-less datetimes as UTC, bare dates as local midnight */
export function parseDbTimestamp(value: string): Date | null {
  const dateOnly = DATE_ONLY.exec(value);
  const parsed = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(ZONELESS_DATETIME.test(value) ? `${value.replace(" ", "T")}Z` : value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// One formatter each: a month's rows format thousands of dates, and toLocaleDateString builds a formatter per call (#2371).
const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const FULL_DATE = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });

/** Format YYYY-MM-DD string for display (avoids timezone issues) */
export function formatDateLocal(dateStr: string): string {
  try {
    const [year, month, day] = dateStr.split("-").map(Number);
    const time = Date.UTC(year, month - 1, day);
    return Number.isNaN(time) ? "Invalid Date" : FULL_DATE.format(time);
  } catch {
    return dateStr;
  }
}

/** Format YYYY-MM-DD without the year, for rows already inside a month view */
export function formatShortDate(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return dateStr;
  return SHORT_DATE.format(Date.UTC(year, month - 1, day));
}

/** Generate month string in YYYY-MM format for a given offset from current month */
export function getMonthOffset(monthsFromNow: number): string {
  return addMonths(getCurrentMonth(), monthsFromNow);
}

/** Generate an array of month strings in YYYY-MM format */
export function generateMonths(startMonth: string, count: number): string[] {
  const [year, month] = startMonth.split("-").map(Number);
  const months: string[] = [];

  for (let i = 0; i < count; i++) {
    const date = new Date(year, month - 1 + i, 1);
    const monthStr = `${date.getFullYear()}-${String(
      date.getMonth() + 1
    ).padStart(2, "0")}`;
    months.push(monthStr);
  }

  return months;
}

/** Format a YYYY-MM month string for display; "name" drops the year */
export function formatMonthDisplay(
  monthStr: string,
  format: "short" | "long" | "name" = "short"
): string {
  const [year, month] = monthStr.split("-").map(Number);
  const date = new Date(year, month - 1, 1);

  if (format === "name") return date.toLocaleDateString("en-US", { month: "long" });
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: format,
  });
}

/** Check if a month string is in the past (before current month) */
export function isMonthInPast(monthStr: string): boolean {
  const currentMonth = getCurrentMonth();
  return monthStr < currentMonth;
}

export type MonthPhase = "past" | "current" | "future";

export function monthPhase(monthStr: string): MonthPhase {
  const current = getCurrentMonth();
  if (monthStr < current) return "past";
  return monthStr === current ? "current" : "future";
}

/** Get the previous month in YYYY-MM format */
export function getPreviousMonth(): string {
  return getMonthOffset(-1);
}

/** Get the next month from a given month in YYYY-MM format */
export function getNextMonth(monthStr: string): string {
  return addMonths(monthStr, 1);
}

export interface MonthRange {
  earliest: string;
  latest: string;
}

// The month one step from `month` that stays inside `range`; null when that step would leave it (#1293).
export function stepMonthWithin(month: string, direction: -1 | 1, range: MonthRange | null): string | null {
  const target = addMonths(month, direction);
  if (!range) return target;
  if (direction < 0) return month <= range.earliest ? null : target > range.latest ? range.latest : target;
  return month >= range.latest ? null : target < range.earliest ? range.earliest : target;
}

// Whole months from one YYYY-MM month to another (negative when `to` is earlier).
export function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}

export type MonthRelation = "current" | "past" | "future";

// A month named from the household's month: "This month", "Last month", "3 months ago", "Next month", "In 2 months" (#2335).
export function relativeMonth(month: string, thisMonth: string): { label: string; relation: MonthRelation } {
  const offset = monthsBetween(thisMonth, month);
  if (offset === 0) return { label: "This month", relation: "current" };
  if (offset === -1) return { label: "Last month", relation: "past" };
  if (offset === 1) return { label: "Next month", relation: "future" };
  return offset < 0
    ? { label: `${-offset} months ago`, relation: "past" }
    : { label: `In ${offset} months`, relation: "future" };
}

// The period row's words: a relative month, with how far through it today is for this month (#2374).
export function monthWords(month: string, today: string): { text: string; relation: MonthRelation } {
  const { label, relation } = relativeMonth(month, today.slice(0, 7));
  if (relation !== "current") return { text: label, relation };
  const { day, days } = monthProgress(month, today);
  return { text: `${label} · day ${day} of ${days}`, relation };
}

export function relativeYear(year: number, thisYear: number): { text: string; relation: MonthRelation } {
  const offset = year - thisYear;
  if (offset === 0) return { text: "This year", relation: "current" };
  if (offset === -1) return { text: "Last year", relation: "past" };
  if (offset === 1) return { text: "Next year", relation: "future" };
  return offset < 0 ? { text: `${-offset} years ago`, relation: "past" } : { text: `In ${offset} years`, relation: "future" };
}

export interface MonthProgress {
  day: number;
  days: number;
  relation: MonthRelation;
}

// How many of a month's days have happened by `today` (YYYY-MM-DD): all of a past month, none of a future one.
export function monthProgress(month: string, today: string): MonthProgress {
  const [year, monthNumber] = month.split("-").map(Number);
  const days = new Date(year, monthNumber, 0).getDate();
  const { relation } = relativeMonth(month, today.slice(0, 7));
  const day = relation === "past" ? days : relation === "future" ? 0 : Number(today.slice(8, 10));
  return { day, days, relation };
}

// Shift a YYYY-MM month by `offset` months (negative goes back).
export function addMonths(monthStr: string, offset: number): string {
  const [year, month] = monthStr.split("-").map(Number);
  const date = new Date(year, month - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

// `months` plus every month from `from` to `to`, newest first.
export function withMonthsBetween(months: string[], from: string, to: string): string[] {
  const all = new Set(months);
  for (let month = from; month <= to; month = addMonths(month, 1)) all.add(month);
  return [...all].sort().reverse();
}

// [first day, first day of next month] of a YYYY-MM month: `date >= start AND date < end` uses the date index, substr does not (#1708).
export function monthBounds(monthStr: string): [string, string] {
  return [getMonthStartDate(monthStr), getMonthStartDate(addMonths(monthStr, 1))];
}

/** Get the first day of a month in YYYY-MM-DD format */
export function getMonthStartDate(monthStr: string): string {
  const [year, month] = monthStr.split("-").map(Number);
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

/** Get the last day of a month in YYYY-MM-DD format */
export function getMonthEndDate(monthStr: string): string {
  const [year, month] = monthStr.split("-").map(Number);
  // Create date for the first day of next month, then go back one day
  const nextMonth = new Date(year, month, 1);
  const lastDay = new Date(nextMonth.getTime() - 1);

  return `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(lastDay.getDate()).padStart(2, "0")}`;
}
