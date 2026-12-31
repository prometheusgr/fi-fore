import { toSpreadsheetSerial } from "./dateUtils";
import { ZipStream, type ZipSink } from "./zipStream";

// A plain Office Open XML workbook: inline strings, numbers, dates, a bold frozen header; no formulas or macros (#1302).
export type CellKind = "text" | "number" | "money" | "date" | "month" | "percent";

export interface SheetColumn {
  header: string;
  kind: CellKind;
  width?: number;
}

export type CellValue = string | number | null | undefined;

export interface WorkbookSheet {
  name: string;
  columns: SheetColumn[];
  rows: Iterable<CellValue[]>;
}

const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
// Rows per chunk handed to the zip stream: big enough to compress well, small enough to keep memory flat.
const ROWS_PER_CHUNK = 500;
// Excel's limit on one cell's text.
const MAX_CELL_TEXT = 32767;
const DEFAULT_COLUMN_WIDTH = 14;

// Indexes into cellXfs in stylesXml(): same order.
const STYLE = { plain: 0, header: 1, date: 2, money: 3, month: 4, percent: 5 } as const;
const KIND_STYLE: Record<CellKind, number> = {
  text: STYLE.plain,
  number: STYLE.plain,
  money: STYLE.money,
  date: STYLE.date,
  month: STYLE.month,
  percent: STYLE.percent,
};

// OWASP CSV injection: a leading = + - @ tab or carriage return starts a formula once the text leaves this file.
const FORMULA_START = /^[=+\-@\t\r]/;
// Characters XML 1.0 cannot carry, lone surrogates included.
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/** Text a spreadsheet would read as a formula, prefixed with an apostrophe so it stays text */
export function neutralizeFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function escapeXml(text: string): string {
  return text
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnLetters(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

function textCell(ref: string, text: string, style: number): string {
  const safe = escapeXml(neutralizeFormula(text).slice(0, MAX_CELL_TEXT));
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${safe}</t></is></c>`;
}

function numberCell(ref: string, value: number, style: number): string {
  return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
}

function numberFor(kind: CellKind, value: string | number): number | null {
  if (kind === "date") return typeof value === "string" ? toSpreadsheetSerial(value) : null;
  if (kind === "month") return typeof value === "string" ? toSpreadsheetSerial(`${value}-01`) : null;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  return kind === "money" ? Math.round(number * 100) / 100 + 0 : number;
}

function cellXml(kind: CellKind, ref: string, value: CellValue): string {
  if (value === null || value === undefined || value === "") return "";
  if (kind === "text") return textCell(ref, String(value), STYLE.plain);
  const number = numberFor(kind, value);
  return number === null ? "" : numberCell(ref, number, KIND_STYLE[kind]);
}

function rowXml(rowNumber: number, columns: SheetColumn[], values: CellValue[]): string {
  const cells = columns.map((column, i) => cellXml(column.kind, `${columnLetters(i)}${rowNumber}`, values[i])).join("");
  return `<row r="${rowNumber}">${cells}</row>`;
}

function headerRowXml(columns: SheetColumn[]): string {
  const cells = columns.map((column, i) => textCell(`${columnLetters(i)}1`, column.header, STYLE.header)).join("");
  return `<row r="1">${cells}</row>`;
}

function sheetHead(columns: SheetColumn[]): string {
  const cols = columns
    .map((column, i) => `<col min="${i + 1}" max="${i + 1}" width="${column.width ?? DEFAULT_COLUMN_WIDTH}" customWidth="1"/>`)
    .join("");
  return (
    `${XML_HEAD}<worksheet xmlns="${NS_MAIN}">` +
    '<sheetViews><sheetView workbookViewId="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>' +
    `</sheetView></sheetViews><cols>${cols}</cols><sheetData>${headerRowXml(columns)}`
  );
}

function* sheetXml(sheet: WorkbookSheet): Generator<string> {
  yield sheetHead(sheet.columns);
  let chunk: string[] = [];
  let rowNumber = 1;
  for (const values of sheet.rows) {
    rowNumber += 1;
    chunk.push(rowXml(rowNumber, sheet.columns, values));
    if (chunk.length === ROWS_PER_CHUNK) {
      yield chunk.join("");
      chunk = [];
    }
  }
  yield `${chunk.join("")}</sheetData></worksheet>`;
}

function contentTypesXml(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join("");
  return (
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    `${sheets}</Types>`
  );
}

function rootRelsXml(): string {
  return (
    `${XML_HEAD}<Relationships xmlns="${NS_PACKAGE_REL}">` +
    `<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  );
}

function workbookXml(names: string[]): string {
  const sheets = names.map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("");
  return `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${sheets}</sheets></workbook>`;
}

function workbookRelsXml(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
  ).join("");
  return (
    `${XML_HEAD}<Relationships xmlns="${NS_PACKAGE_REL}">${sheets}` +
    `<Relationship Id="rId${sheetCount + 1}" Type="${NS_REL}/styles" Target="styles.xml"/></Relationships>`
  );
}

function stylesXml(): string {
  const xf = (numFmtId: number, fontId = 0) =>
    `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="0" borderId="0" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}/>`;
  return (
    `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">` +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;-&quot;$&quot;#,##0.00"/>' +
    '<numFmt numFmtId="165" formatCode="mmm yyyy"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="6">${xf(0)}${xf(0, 1)}${xf(14)}${xf(164)}${xf(165)}${xf(9)}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  );
}

/** Writes the sheets as one .xlsx to the sink, a sheet's rows streamed in chunks */
export async function writeWorkbook(sheets: WorkbookSheet[], sink: ZipSink): Promise<void> {
  const zip = new ZipStream(sink);
  await zip.addEntry("[Content_Types].xml", [contentTypesXml(sheets.length)]);
  await zip.addEntry("_rels/.rels", [rootRelsXml()]);
  await zip.addEntry("xl/workbook.xml", [workbookXml(sheets.map((sheet) => sheet.name))]);
  await zip.addEntry("xl/_rels/workbook.xml.rels", [workbookRelsXml(sheets.length)]);
  await zip.addEntry("xl/styles.xml", [stylesXml()]);
  for (const [i, sheet] of sheets.entries()) await zip.addEntry(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet));
  await zip.finish();
}
