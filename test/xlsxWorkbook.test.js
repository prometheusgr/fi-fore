const { expect } = require("chai");
const { writeWorkbook, neutralizeFormula } = require("../dist/utils/xlsxWorkbook");
const { readWorkbook, readZip, sheetValues, serialToDate } = require("./helpers/readXlsx");

// #1302: a plain .xlsx, written with node:zlib only, that spreadsheets open as numbers and dates.

async function workbookBuffer(sheets) {
  const chunks = [];
  await writeWorkbook(sheets, async (chunk) => {
    chunks.push(Buffer.from(chunk));
  });
  return Buffer.concat(chunks);
}

const COLUMNS = [
  { header: "Date", kind: "date" },
  { header: "Month", kind: "month" },
  { header: "Description", kind: "text" },
  { header: "Amount", kind: "money" },
  { header: "Share", kind: "percent" },
  { header: "Count", kind: "number" },
];

describe("xlsx workbook writer (#1302)", () => {
  let book;

  before(async () => {
    book = readWorkbook(
      await workbookBuffer([
        {
          name: "Transactions",
          columns: COLUMNS,
          rows: [
            ["2026-03-05", "2026-03", "Coffee & <cake> \"x\"", -12.5, 0.56, 3],
            ["2026-12-31", "2026-12", "=HYPERLINK(\"http://evil\")", 0.1 + 0.2, null, 0],
            [null, null, "+1 call", 7, 1, 1],
            [null, null, "-ATM fee", 1, 0, 0],
            [null, null, "@SUM(A1)", 1, 0, 0],
            [null, null, "\tTabbed", 1, 0, 0],
            [null, null, "bad\u0001char\uD800", 1, 0, 0],
          ],
        },
        { name: "Empty", columns: [{ header: "Name", kind: "text" }], rows: [] },
      ]),
    );
  });

  it("lists the sheets in order", () => {
    expect(book.sheetNames).to.deep.equal(["Transactions", "Empty"]);
  });

  it("writes a bold header row and freezes it", () => {
    const sheet = book.sheets.Transactions;
    expect(sheetValues(sheet)[0]).to.deep.equal(COLUMNS.map((c) => c.header));
    expect(sheet.rows[0].every((cell) => cell.format.bold)).to.equal(true);
    expect(sheet.frozen).to.deep.equal({ ySplit: 1, state: "frozen" });
    expect(book.sheets.Empty.rows).to.have.length(1);
  });

  it("writes money as a number with a currency format, rounded to cents", () => {
    const [, first, second] = book.sheets.Transactions.rows;
    const amount = first[3];
    expect(amount.type).to.equal("n");
    expect(amount.value).to.equal(-12.5);
    expect(amount.format.formatCode).to.contain("$");
    expect(amount.format.formatCode).to.contain("0.00");
    expect(second[3].value).to.equal(0.3);
  });

  it("writes days and months as real dates", () => {
    const [, first, second] = book.sheets.Transactions.rows;
    expect(first[0].type).to.equal("n");
    expect(serialToDate(first[0].value)).to.equal("2026-03-05");
    expect(first[0].format.numFmtId).to.equal(14);
    expect(serialToDate(second[0].value)).to.equal("2026-12-31");
    expect(serialToDate(first[1].value)).to.equal("2026-03-01");
    expect(first[1].format.formatCode).to.equal("mmm yyyy");
  });

  it("writes shares as percents and counts as plain numbers", () => {
    const [, first] = book.sheets.Transactions.rows;
    expect(first[4].value).to.equal(0.56);
    expect(first[4].format.numFmtId).to.equal(9);
    expect(first[5].value).to.equal(3);
    expect(first[5].format.numFmtId).to.equal(0);
  });

  it("escapes XML and leaves blank cells out", () => {
    const values = sheetValues(book.sheets.Transactions);
    expect(values[1][2]).to.equal("Coffee & <cake> \"x\"");
    expect(values[3][0]).to.equal(undefined);
    expect(values[2][4]).to.equal(undefined);
  });

  it("neutralizes text that a spreadsheet would read as a formula", () => {
    const values = sheetValues(book.sheets.Transactions).slice(2).map((row) => row[2]);
    expect(values).to.deep.equal([
      "'=HYPERLINK(\"http://evil\")",
      "'+1 call",
      "'-ATM fee",
      "'@SUM(A1)",
      "'\tTabbed",
      "badchar",
    ]);
    expect(book.sheets.Transactions.formulas).to.equal(0);
  });

  it("neutralizes only a leading formula character", () => {
    expect(neutralizeFormula("Rent = 1350")).to.equal("Rent = 1350");
    expect(neutralizeFormula("\rx")).to.equal("'\rx");
    expect(neutralizeFormula("")).to.equal("");
  });

  it("streams a large sheet without holding it whole", async () => {
    const rows = Array.from({ length: 20000 }, (_, i) => ["2026-01-01", "2026-01", `Row ${i}`, i, 0, i]);
    const chunks = [];
    await writeWorkbook([{ name: "Big", columns: COLUMNS, rows }], async (chunk) => {
      chunks.push(Buffer.from(chunk));
    });
    const sheet = readZip(Buffer.concat(chunks)).get("xl/worksheets/sheet1.xml").toString("utf8");
    expect(sheet.match(/<row /g)).to.have.length(20001);
    expect(sheet).to.contain('<row r="20001">');
    expect(sheet).to.contain(">Row 19999<");
    expect(chunks.length).to.be.greaterThan(3);
  });
});
