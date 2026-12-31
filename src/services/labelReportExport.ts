import type { LabelReport, LabelReportRange } from "../models/LabelReport";
import { RECEIPT_ROWS_PER_PAGE, comparisonSentence, remainingFigure, type LabelReportReading } from "../models/LabelReport";
import type { Transaction } from "../models/Transaction";
import { escapeCsvField } from "../utils/csvUtils";
import { formatDateLocal } from "../utils/dateUtils";
import { formatMoney } from "../utils/formatMoney";
import { LETTER, fitText, writePdf, type PdfPage, type PdfText } from "../utils/pdfDocument";
import { neutralizeFormula, type CellValue, type SheetColumn, type WorkbookSheet } from "../utils/xlsxWorkbook";

// The label report's three downloads, each with the page's rows and totals (#1143).

export type LabelReportFormat = "csv" | "xlsx" | "pdf";

export const NO_PLAN_WORDS = "No plan item with this label falls in this range.";

export function labelReportFilename(label: string, range: LabelReportRange, format: LabelReportFormat): string {
  const slug = label.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "label";
  return `fi-fore-label-${slug}-${range.from}-to-${range.to}.${format}`;
}

export function rangeWords(range: LabelReportRange): string {
  return `${formatDateLocal(range.from)} to ${formatDateLocal(range.to)}`;
}

/** The label's income in one line, or "" when it has none planned or received */
export function moneyInWords(totals: LabelReport["totals"]): string {
  if (totals.moneyIn === 0 && totals.plannedIn === null) return "";
  const planned = totals.plannedIn === null ? "" : ` · planned ${formatMoney(totals.plannedIn)}`;
  return `Money in: ${formatMoney(totals.moneyIn)}${planned}`;
}

export function transfersWords(count: number): string {
  return `${count} ${count === 1 ? "transfer" : "transfers"} between your accounts not counted`;
}

const money = (value: number | null): string => (value === null ? "" : value.toFixed(2));
const csvText = (value: string | null | undefined): string => escapeCsvField(neutralizeFormula(value ?? ""));

function csvLine(fields: string[]): string {
  return fields.join(",");
}

function readingWords(name: string, reading: LabelReportReading): string {
  const plan = reading.planned === null || reading.remaining === null ? "" : ` of ${formatMoney(reading.planned)} planned`;
  return `${name}: ${formatMoney(reading.spent)} spent${plan}`;
}

/** The comparison's lines under the totals: the sentence, then the two readings; none for a report without one */
export function comparisonWords(report: LabelReport): string[] {
  const { comparison } = report;
  const sentence = comparisonSentence(report);
  if (!comparison || !sentence) return [];
  return [sentence, `${readingWords(`With ${report.label}`, comparison.with)} · ${readingWords("Without", comparison.without)}`];
}

function comparisonCsv(report: LabelReport): string[][] {
  const { comparison } = report;
  if (!comparison) return [];
  const readings = [["With label", comparison.with], ["Without label", comparison.without]] as const;
  return [
    ["Comparison", csvText(comparisonSentence(report))],
    ...readings.flatMap(([name, r]) => [[`Spent ${name.toLowerCase()}`, money(r.spent)], [`Planned ${name.toLowerCase()}`, money(r.planned)], [`Remaining ${name.toLowerCase()}`, money(r.remaining)]]),
  ];
}

function monthsCsv(report: LabelReport): string[] {
  const months = report.comparison?.months ?? [];
  if (months.length === 0) return [];
  const rows = months.map((m) => csvLine([m.month, m.labelSpent.toFixed(2), m.withSpent.toFixed(2), m.withoutSpent.toFixed(2)]));
  return ["", csvLine(["Month", "Label", "With label", "Without label"]), ...rows];
}

/** Transactions first, so a spreadsheet opens on the table; the label, range and totals after a blank line */
export function labelReportCsv(report: LabelReport): string {
  const rows = report.transactions.map((t) =>
    csvLine([t.date, csvText(t.description), csvText(t.category), t.amount.toFixed(2)]),
  );
  const summary = [
    ["Label", csvText(report.label)],
    ["From", report.range.from],
    ["To", report.range.to],
    ["Spent", money(report.totals.spent)],
    ["Planned", money(report.totals.planned)],
    ["Remaining", money(report.totals.remaining)],
    ["Money in", money(report.totals.moneyIn)],
    ["Planned in", money(report.totals.plannedIn)],
    ...(report.transfersLeftOut > 0 ? [["Transfers not counted", String(report.transfersLeftOut)]] : []),
    ...comparisonCsv(report),
  ].map(csvLine);
  // A byte order mark, so Excel reads the file as UTF-8.
  return `\uFEFF${[csvLine(["Date", "Description", "Category", "Amount"]), ...rows, "", ...summary, ...monthsCsv(report)].join("\n")}\n`;
}

const SUMMARY_COLUMNS: SheetColumn[] = [
  { header: "Label", kind: "text", width: 24 },
  { header: "From", kind: "date", width: 12 },
  { header: "To", kind: "date", width: 12 },
  { header: "Spent", kind: "money" },
  { header: "Planned", kind: "money" },
  { header: "Remaining", kind: "money" },
  { header: "Money in", kind: "money" },
  { header: "Planned in", kind: "money" },
];

// No account column in any download: a shared receipt carries no bank names or account numbers, as #1302 promises.
const TRANSACTION_COLUMNS: SheetColumn[] = [
  { header: "Date", kind: "date", width: 12 },
  { header: "Description", kind: "text", width: 40 },
  { header: "Category", kind: "text", width: 22 },
  { header: "Amount", kind: "money" },
];

const PLAN_COLUMNS: SheetColumn[] = [
  { header: "Name", kind: "text", width: 28 },
  { header: "Category", kind: "text", width: 22 },
  { header: "Amount", kind: "money" },
  { header: "Frequency", kind: "text", width: 16 },
  { header: "Times in range", kind: "number" },
  { header: "Planned", kind: "money" },
  { header: "Kind", kind: "text", width: 12 },
];

const COMPARISON_COLUMNS: SheetColumn[] = [
  { header: "Reading", kind: "text", width: 24 },
  { header: "Spent", kind: "money" },
  { header: "Planned", kind: "money" },
  { header: "Remaining", kind: "money" },
];

const MONTH_COLUMNS: SheetColumn[] = [
  { header: "Month", kind: "text", width: 12 },
  { header: "Label", kind: "money" },
  { header: "With label", kind: "money" },
  { header: "Without label", kind: "money" },
];

function comparisonSheets(report: LabelReport): WorkbookSheet[] {
  const { comparison } = report;
  if (!comparison) return [];
  const reading = (name: string, r: LabelReportReading): CellValue[] => [name, r.spent, r.planned, r.remaining];
  return [
    { name: "Comparison", columns: COMPARISON_COLUMNS, rows: [reading("With label", comparison.with), reading("Without label", comparison.without)] },
    { name: "Months", columns: MONTH_COLUMNS, rows: comparison.months.map((m): CellValue[] => [m.month, m.labelSpent, m.withSpent, m.withoutSpent]) },
  ];
}

export function labelReportSheets(report: LabelReport): WorkbookSheet[] {
  const { totals } = report;
  const summary: CellValue[] = [
    report.label,
    report.range.from,
    report.range.to,
    totals.spent,
    totals.planned,
    totals.remaining,
    totals.moneyIn,
    totals.plannedIn,
  ];
  return [
    { name: "Summary", columns: SUMMARY_COLUMNS, rows: [summary] },
    {
      name: "Transactions",
      columns: TRANSACTION_COLUMNS,
      rows: report.transactions.map((t): CellValue[] => [t.date, t.description, t.category, t.amount]),
    },
    {
      name: "Plan items",
      columns: PLAN_COLUMNS,
      rows: report.planLines.map((line): CellValue[] => [line.name, line.category, line.amount, line.frequency, line.occurrences, line.total, line.income ? "Money in" : "Spending"]),
    },
    ...comparisonSheets(report),
  ];
}

const MARGIN = 54;
const TOP = LETTER.height - MARGIN;
const FOOTER_Y = 36;
const ROW_HEIGHT = 13;
const ROW_SIZE = 9;
const RIGHT = LETTER.width - MARGIN;
const COLUMNS = [
  { header: "Date", x: MARGIN, width: 68 },
  { header: "Description", x: 126, width: 250 },
  { header: "Category", x: 382, width: 110 },
] as const;
// The first page's header takes the label, range, totals and counts; later pages only repeat the label and range.
const FIRST_TABLE_Y = 568;
const NEXT_TABLE_Y = 716;

const at = (x: number, y: number, size: number, text: string, more: Partial<PdfText> = {}): PdfText => ({ x, y, size, text, ...more });

function tableRows(rows: Transaction[], headerY: number): PdfText[] {
  const header = [...COLUMNS.map((c) => at(c.x, headerY, ROW_SIZE, c.header, { bold: true })), at(RIGHT, headerY, ROW_SIZE, "Amount", { bold: true, align: "right" })];
  const cells = rows.flatMap((t, i) => {
    const y = headerY - ROW_HEIGHT * (i + 1);
    const values = [formatDateLocal(t.date), t.description, t.category];
    return [
      ...COLUMNS.map((c, column) => at(c.x, y, ROW_SIZE, fitText(values[column], ROW_SIZE, c.width))),
      at(RIGHT, y, ROW_SIZE, formatMoney(t.amount), { align: "right" }),
    ];
  });
  return [...header, ...cells];
}

function totalTexts(report: LabelReport): PdfText[] {
  const { spent, planned, remaining } = report.totals;
  const figure = (x: number, name: string, value: number) => [at(x, 660, 9, name), at(x, 644, 13, formatMoney(value), { bold: true })];
  if (planned === null || remaining === null) {
    return [...figure(MARGIN, "Spent", spent), ...(report.planLines.length === 0 ? [at(200, 646, 9, NO_PLAN_WORDS)] : [])];
  }
  const left = remainingFigure(remaining);
  return [...figure(MARGIN, "Spent", spent), ...figure(200, "Planned", planned), ...figure(346, left.name, left.amount)];
}

function countWords(report: LabelReport): string {
  const count = report.transactions.length;
  const words = `${count} ${count === 1 ? "transaction" : "transactions"}`;
  return report.transfersLeftOut > 0 ? `${words} · ${transfersWords(report.transfersLeftOut)}` : words;
}

function firstPageHead(report: LabelReport, generated: string): PdfText[] {
  return [
    at(MARGIN, TOP, 10, "Label report"),
    at(MARGIN, 718, 16, report.label, { bold: true }),
    at(MARGIN, 700, 11, rangeWords(report.range)),
    at(MARGIN, 686, 9, `Generated ${formatDateLocal(generated)}`),
    ...totalTexts(report),
    ...(moneyInWords(report.totals) ? [at(MARGIN, 628, 9, moneyInWords(report.totals))] : []),
    at(MARGIN, 616, 9, countWords(report)),
    ...comparisonWords(report).map((words, i) => at(MARGIN, 600 - 12 * i, 9, fitText(words, 9, RIGHT - MARGIN), { bold: i === 0 })),
  ];
}

function chunks<T>(items: T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size));
  return pages.length > 0 ? pages : [[]];
}

/** A receipt to hand on or keep: label, range, totals and generated date, then every transaction, 40 a page */
export function labelReportPdfPages(report: LabelReport, generated: string): PdfPage[] {
  const pages = chunks(report.transactions, RECEIPT_ROWS_PER_PAGE);
  return pages.map((rows, i) => {
    const head = i === 0 ? firstPageHead(report, generated) : [at(MARGIN, TOP, 10, `${report.label} · ${rangeWords(report.range)}`, { bold: true })];
    const footer = [at(MARGIN, FOOTER_Y, 8, "fi-fore"), at(RIGHT, FOOTER_Y, 8, `Page ${i + 1} of ${pages.length}`, { align: "right" })];
    return { texts: [...head, ...tableRows(rows, i === 0 ? FIRST_TABLE_Y : NEXT_TABLE_Y), ...footer] };
  });
}

export function labelReportPdf(report: LabelReport, generated: string): Buffer {
  return writePdf(labelReportPdfPages(report, generated), { title: `Label report: ${report.label}, ${rangeWords(report.range)}` });
}
