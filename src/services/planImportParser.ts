import { parseCsvLine } from "../utils/csvUtils";
import { addMonths, formatMonthDisplay, monthsBetween } from "../utils/dateUtils";
import { bucketKey, type DefaultBucket } from "../models/Bucket";
import type { PlanFrequency, PlanImportItem, PlanImportParse, PlanImportRow, PlanLayout } from "../models/PlanImport";

type Field = "title" | "name" | "category" | "bucket" | "amount" | "frequency" | "start" | "end";

// Fixed header words per field (#1039): the plan template's own names first, then the spellings budget sheets commonly use.
const HEADER_ALIASES: Record<Field, string[]> = {
  // Name is the readable label; a file with only a Name column fills the matching text from it too (#2507).
  title: ["name", "title"],
  name: ["transaction matching text", "matching text", "notes", "item", "description", "label", "payee", "what"],
  category: ["category"],
  bucket: ["bucket"],
  amount: ["amount", "value", "planned", "planned amount"],
  frequency: ["frequency", "how often", "repeats", "cadence", "recurrence"],
  start: ["start month", "start", "starts", "first month", "month", "target month", "from"],
  end: ["end month", "end", "ends", "last month", "until", "to"],
};

const FREQUENCY_WORDS: Record<string, PlanFrequency> = {
  monthly: "monthly", month: "monthly", everymonth: "monthly",
  quarterly: "quarterly", quarter: "quarterly", every3months: "quarterly",
  yearly: "yearly", annual: "yearly", annually: "yearly", year: "yearly", everyyear: "yearly",
  once: "once", onetime: "once", oneoff: "once", single: "once",
};

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// A title or notes block above the headers is common; ten lines is more than any seen, and keeps a stray match deep in the data out.
const HEADER_SEARCH_LINES = 10;

// A month column a year on would show a yearly item twice, so a single amount there is one-time.
const MONTHS_IN_YEAR = 12;

// Gaps between equal amounts in a month-per-column row that name a frequency fi-fore plans.
const GAP_FREQUENCIES: Record<number, PlanFrequency> = { 1: "monthly", 3: "quarterly", 12: "yearly" };

const BYTE_ORDER_MARK = new RegExp(`^${String.fromCharCode(0xfeff)}`);

const TOTAL_ROW =/^(grand )?(totals?|sum|subtotal)$/i;

const FREQUENCY_HINT = "monthly, quarterly, yearly or once";
const MONTH_HINT = "2027-01 or Jan 2027";

interface MonthColumn {
  index: number;
  month: string;
  label: string;
}

interface Header {
  line: number;
  fields: Partial<Record<Field, number>>;
  months: MonthColumn[];
}

type RowOutcome = PlanImportItem | string;

function normalizeHeader(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

function monthNumber(name: string): number | null {
  const key = name.toLowerCase();
  if (key.length < 3) return null;
  const index = MONTH_NAMES.findIndex((full) => full.startsWith(key));
  return index === -1 ? null : index + 1;
}

function toMonth(year: number, month: number): string | null {
  if (month < 1 || month > 12 || year < 1900) return null;
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** A YYYY-MM month from the spellings spreadsheets write, or null. */
export function parsePlanMonth(text: string): string | null {
  const value = text.trim();
  let match = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$/.exec(value);
  if (match) return toMonth(Number(match[1]), Number(match[2]));
  match = /^(\d{1,2})\/(?:\d{1,2}\/)?(\d{4})$/.exec(value);
  if (match) return toMonth(Number(match[2]), Number(match[1]));
  match = /^([a-z]+)\.?[\s\-']*(\d{4}|\d{2})$/i.exec(value);
  if (!match) return null;
  const month = monthNumber(match[1]);
  const year = match[2].length === 2 ? 2000 + Number(match[2]) : Number(match[2]);
  return month === null ? null : toMonth(year, month);
}

/** A number as spreadsheets write money: undefined for a blank cell, null for text that is no number. */
export function parsePlanAmount(text: string): number | null | undefined {
  let value = text.trim();
  if (value === "" || value === "-") return undefined;
  const parenthesized = /^\((.*)\)$/.exec(value);
  if (parenthesized) value = `-${parenthesized[1]}`;
  value = value.replace(/[$€£¥\s]/g, "");
  if (!/^[+-]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/.test(value) || !/\d/.test(value)) return null;
  return Number(value.replace(/,/g, ""));
}

function sheetBucket(text: string | undefined): DefaultBucket | null {
  const key = bucketKey(text ?? "");
  if (key === "needs") return "Needs";
  if (key === "wants") return "Wants";
  if (key === "savings") return "Savings";
  return null;
}

function readHeader(cells: string[], line: number): Header {
  const fields: Partial<Record<Field, number>> = {};
  const months: MonthColumn[] = [];
  cells.forEach((cell, index) => {
    const month = parsePlanMonth(cell);
    if (month) {
      months.push({ index, month, label: cell.trim() });
      return;
    }
    const name = normalizeHeader(cell);
    const field = (Object.keys(HEADER_ALIASES) as Field[]).find((f) => HEADER_ALIASES[f].includes(name));
    if (field && fields[field] === undefined) fields[field] = index;
  });
  months.sort((a, b) => a.month.localeCompare(b.month));
  return { line, fields, months };
}

function layoutOf(header: Header): PlanLayout | null {
  const named = header.fields.name !== undefined || header.fields.category !== undefined || header.fields.title !== undefined;
  if (!named) return null;
  if (header.fields.amount !== undefined && header.fields.frequency !== undefined) return "frequency";
  return header.months.length > 0 ? "months" : null;
}

function headerProblem(firstCells: string[]): string {
  const bareMonths = firstCells.filter((cell) => /^[a-z]+$/i.test(cell.trim()) && monthNumber(cell.trim()) !== null);
  if (bareMonths.length >= 2) {
    return `The month columns need a year, like ${MONTH_HINT}, so fi-fore knows when each amount lands.`;
  }
  return "fi-fore couldn't find the plan's columns. It reads one row per item with Name (or Category), Amount and Frequency columns, or one row per item with a column per month (2027-01, Jan 2027).";
}

function cellAt(cells: string[], index: number | undefined): string {
  return index === undefined ? "" : (cells[index] ?? "").trim();
}

function rowLabel(cells: string[], header: Header): { name: string; title?: string; category: string } | string {
  const name = cellAt(cells, header.fields.name);
  const title = cellAt(cells, header.fields.title);
  const category = cellAt(cells, header.fields.category) || name || title;
  const matching = name || title || category;
  if (!category) return "No name or category";
  if (TOTAL_ROW.test(title || name || category)) return "Looks like a total row, not a plan item";
  return { name: matching, ...(title ? { title } : {}), category };
}

function readAmount(text: string): number | string {
  const amount = parsePlanAmount(text);
  if (amount === undefined) return "No amount";
  if (amount === null) return `Amount "${text}" isn't a number`;
  if (amount === 0) return "Amount is 0";
  return amount;
}

function readFrequency(text: string): { frequency: PlanFrequency } | string {
  if (!text) return `No frequency (${FREQUENCY_HINT})`;
  const frequency = FREQUENCY_WORDS[text.toLowerCase().replace(/[^a-z0-9]/g, "")];
  return frequency ? { frequency } : `Frequency "${text}" isn't one fi-fore plans: ${FREQUENCY_HINT}`;
}

function readStart(text: string, frequency: PlanFrequency, currentMonth: string): string | { reason: string } {
  if (!text) {
    return frequency === "monthly" ? currentMonth : { reason: `No start month: a ${frequency === "once" ? "one-time" : frequency} item needs the month it lands in` };
  }
  return parsePlanMonth(text) ?? { reason: `Start month "${text}" isn't a month (${MONTH_HINT})` };
}

function readEnd(text: string, frequency: PlanFrequency, start: string): string | null | { reason: string } {
  if (!text || frequency === "once") return null;
  const end = parsePlanMonth(text);
  if (!end) return { reason: `End month "${text}" isn't a month (${MONTH_HINT})` };
  return end < start ? { reason: "Ends before it starts" } : end;
}

function frequencyRow(cells: string[], header: Header, row: number, currentMonth: string): RowOutcome {
  const label = rowLabel(cells, header);
  if (typeof label === "string") return label;
  const amount = readAmount(cellAt(cells, header.fields.amount));
  if (typeof amount === "string") return amount;
  const repeat = readFrequency(cellAt(cells, header.fields.frequency));
  if (typeof repeat === "string") return repeat;
  const { frequency } = repeat;
  const startText = cellAt(cells, header.fields.start);
  const start = readStart(startText, frequency, currentMonth);
  if (typeof start !== "string") return start.reason;
  const end = readEnd(cellAt(cells, header.fields.end), frequency, start);
  if (end !== null && typeof end !== "string") return end.reason;
  return { row, ...label, amount, frequency, startMonth: start, ...(startText ? {} : { startBlank: true }), endMonth: end, sheetBucket: sheetBucket(cellAt(cells, header.fields.bucket)) };
}

function monthAmounts(cells: string[], header: Header): { month: string; amount: number }[] | string {
  const entries: { month: string; amount: number }[] = [];
  for (const column of header.months) {
    const text = cellAt(cells, column.index);
    const amount = parsePlanAmount(text);
    if (amount === null) return `${column.label} amount "${text}" isn't a number`;
    if (amount) entries.push({ month: column.month, amount });
  }
  return entries;
}

function inferFrequency(months: string[], header: Header): { frequency: PlanFrequency; endMonth: string | null } | string {
  const columns = new Set(header.months.map((m) => m.month));
  const lastColumn = header.months[header.months.length - 1].month;
  if (months.length === 1) {
    const repeats = columns.has(addMonths(months[0], MONTHS_IN_YEAR)) || columns.has(addMonths(months[0], -MONTHS_IN_YEAR));
    return { frequency: repeats ? "once" : "yearly", endMonth: null };
  }
  const gaps = new Set(months.slice(1).map((month, i) => monthsBetween(months[i], month)));
  const gap = gaps.size === 1 ? [...gaps][0] : 0;
  const frequency = GAP_FREQUENCIES[gap];
  if (!frequency) {
    return `Amounts land in ${months.map((m) => formatMonthDisplay(m)).join(", ")}: not monthly, quarterly, yearly or one-time`;
  }
  const last = months[months.length - 1];
  return { frequency, endMonth: addMonths(last, gap) <= lastColumn ? last : null };
}

function monthsRow(cells: string[], header: Header, row: number): RowOutcome {
  const label = rowLabel(cells, header);
  if (typeof label === "string") return label;
  const entries = monthAmounts(cells, header);
  if (typeof entries === "string") return entries;
  if (entries.length === 0) return "No amount in any month";
  const amounts = [...new Set(entries.map((e) => e.amount))];
  if (amounts.length > 1) return `Amounts differ by month (${amounts.join(", ")}); fi-fore plans one amount per item`;
  const inferred = inferFrequency(entries.map((e) => e.month), header);
  if (typeof inferred === "string") return inferred;
  return { row, ...label, amount: amounts[0], frequency: inferred.frequency, startMonth: entries[0].month, endMonth: inferred.endMonth, sheetBucket: sheetBucket(cellAt(cells, header.fields.bucket)) };
}

function findHeader(lines: string[]): { header: Header; layout: PlanLayout; above: number } | null {
  let above = 0;
  let searched = 0;
  for (let line = 0; line < lines.length && searched < HEADER_SEARCH_LINES; line++) {
    if (!lines[line].trim()) continue;
    searched++;
    const header = readHeader(parseCsvLine(lines[line]), line + 1);
    const layout = layoutOf(header);
    if (layout) return { header, layout, above };
    above++;
  }
  return null;
}

function emptyParse(problem: string): PlanImportParse {
  return { layout: null, items: [], rejected: [], problem, rowsAboveHeader: 0 };
}

/** Reads a plan spreadsheet saved as CSV into plan items and the rows it could not read, each with its reason. */
export function parsePlanCsv(text: string, currentMonth: string): PlanImportParse {
  const lines = text.replace(BYTE_ORDER_MARK, "").split(/\r?\n/);
  const firstLine = lines.find((line) => line.trim());
  if (firstLine === undefined) return emptyParse("That file is empty.");
  const found = findHeader(lines);
  if (!found) return emptyParse(headerProblem(parseCsvLine(firstLine)));

  const items: PlanImportItem[] = [];
  const rejected: PlanImportRow[] = [];
  for (let index = found.header.line; index < lines.length; index++) {
    const cells = parseCsvLine(lines[index]);
    if (cells.every((cell) => !cell)) continue;
    const row = index + 1;
    const outcome = found.layout === "frequency"
      ? frequencyRow(cells, found.header, row, currentMonth)
      : monthsRow(cells, found.header, row);
    if (typeof outcome === "string") rejected.push({ row, reason: outcome });
    else items.push(outcome);
  }
  return { layout: found.layout, items, rejected, problem: null, rowsAboveHeader: found.above };
}
