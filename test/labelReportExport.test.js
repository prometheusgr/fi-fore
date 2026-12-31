const { expect } = require("chai");
const { buildLabelReport } = require("../dist/services/LabelReportService");
const {
  labelReportCsv,
  labelReportSheets,
  labelReportPdfPages,
  labelReportPdf,
  labelReportFilename,
} = require("../dist/services/labelReportExport");
const { writeWorkbook } = require("../dist/utils/xlsxWorkbook");
const { RECEIPT_ROWS_PER_PAGE } = require("../dist/models/LabelReport");
const { parseCsvLine } = require("../dist/utils/csvUtils");
const { readWorkbook, sheetValues, serialToDate } = require("./helpers/readXlsx");

// #1143: CSV, .xlsx and the PDF receipt carry the page's rows and totals.
describe("label report exports (#1143)", () => {
  const RANGE = { from: "2026-01-01", to: "2026-12-31" };
  const txn = (id, date, description, amount, account = "Checking") => ({ id, date, description, amount, category: "Home", account });
  const plan = { id: 9, category: "Home", amount: -100, frequency: "monthly", target_month: "2026-01", title: "Contractor" };
  const report = buildLabelReport(
    "Renovation",
    RANGE,
    [txn(1, "2026-02-01", "Paint store", -49.5), txn(2, "2026-03-05", "=HYPERLINK(\"x\")", -250.5, null), txn(3, "2026-04-01", "Refund", 20)],
    [plan],
  );

  async function workbookOf(sheets) {
    const chunks = [];
    await writeWorkbook(sheets, async (chunk) => chunks.push(chunk));
    return readWorkbook(Buffer.concat(chunks));
  }

  it("the CSV holds every transaction, then the label, range and totals", () => {
    const csv = labelReportCsv(report);
    expect(csv.startsWith("\uFEFF"), "a byte order mark, so Excel reads it as UTF-8").to.equal(true);
    const lines = csv.slice(1).trimEnd().split("\n").map(parseCsvLine);
    expect(lines[0], "no account names, so a shared file carries no bank names or numbers").to.deep.equal(["Date", "Description", "Category", "Amount"]);
    expect(lines.slice(1, 4)).to.deep.equal([
      ["2026-02-01", "Paint store", "Home", "-49.50"],
      ["2026-03-05", "'=HYPERLINK(\"x\")", "Home", "-250.50"],
      ["2026-04-01", "Refund", "Home", "20.00"],
    ]);
    expect(lines.slice(5)).to.deep.equal([
      ["Label", "Renovation"],
      ["From", "2026-01-01"],
      ["To", "2026-12-31"],
      ["Spent", "280.00"],
      ["Planned", "1200.00"],
      ["Remaining", "920.00"],
      ["Money in", "0.00"],
      ["Planned in", ""],
    ]);
  });

  it("the CSV leaves Planned and Remaining blank without a plan, and counts transfers left out", () => {
    const noPlan = buildLabelReport("Rental", RANGE, [txn(1, "2026-02-01", "Paint", -5), { ...txn(2, "2026-02-02", "Move", -9), transfer_id: 4, left_out_transfer: 1 }], []);
    const tail = labelReportCsv(noPlan).trimEnd().split("\n").slice(-5).map(parseCsvLine);
    expect(tail).to.deep.equal([["Planned", ""], ["Remaining", ""], ["Money in", "0.00"], ["Planned in", ""], ["Transfers not counted", "1"]]);
  });

  it("the workbook holds the same rows and totals, with the plan items behind Planned", async () => {
    const workbook = await workbookOf(labelReportSheets(report));
    expect(workbook.sheetNames).to.deep.equal(["Summary", "Transactions", "Plan items"]);
    const [summaryHead, summary] = sheetValues(workbook.sheets.Summary);
    expect(summaryHead).to.deep.equal(["Label", "From", "To", "Spent", "Planned", "Remaining", "Money in", "Planned in"]);
    expect([summary[0], serialToDate(summary[1]), serialToDate(summary[2]), ...summary.slice(3)]).to.deep.equal([
      "Renovation", "2026-01-01", "2026-12-31", 280, 1200, 920, 0,
    ]);
    const rows = sheetValues(workbook.sheets.Transactions).slice(1);
    expect(rows.map((row) => [serialToDate(row[0]), ...row.slice(1)])).to.deep.equal([
      ["2026-02-01", "Paint store", "Home", -49.5],
      ["2026-03-05", "'=HYPERLINK(\"x\")", "Home", -250.5],
      ["2026-04-01", "Refund", "Home", 20],
    ]);
    expect(sheetValues(workbook.sheets["Plan items"]).slice(1)).to.deep.equal([["Contractor", "Home", -100, "monthly", 12, -1200, "Spending"]]);
    expect(workbook.sheets.Transactions.formulas).to.equal(0);
  });

  it("the receipt puts the label, range, totals and generated date on its first page", () => {
    const [first] = labelReportPdfPages(report, "2026-12-23");
    const words = first.texts.map((t) => t.text);
    expect(words).to.include.members(["Renovation", "Jan 1, 2026 to Dec 31, 2026", "Generated Dec 23, 2026"]);
    expect(words).to.include.members(["Spent", "$280.00", "Planned", "$1,200.00", "Remaining", "$920.00"]);
    expect(words).to.include.members(["Paint store", "-$49.50", "Refund", "$20.00"]);
    expect(words).not.to.include.members(["Account"]);
    expect(words).not.to.include.members(["Checking"]);
  });

  it("the receipt shows a label's money in apart from its spending", () => {
    const rental = buildLabelReport("Rental", RANGE, [{ ...txn(1, "2026-02-01", "Rent", 2000), category: "Rent" }], [], {}, new Set(["Rent"]));
    const words = labelReportPdfPages(rental, "2026-12-23")[0].texts.map((t) => t.text);
    expect(words).to.include("Money in: $2,000.00");
    expect(words).to.include.members(["Spent", "$0.00"]);
  });

  it("the receipt names a negative remaining as the amount over plan", () => {
    const over = buildLabelReport("Renovation", RANGE, [txn(1, "2026-02-01", "Lumber", -1500)], [plan]);
    const words = labelReportPdfPages(over, "2026-12-23")[0].texts.map((t) => t.text);
    expect(words).to.include.members(["Over plan", "$300.00"]);
    expect(words).not.to.include("Remaining");
  });

  it("the receipt prints 40 transactions a page, every line inside the margins", () => {
    const many = Array.from({ length: RECEIPT_ROWS_PER_PAGE * 2 + 5 }, (_, i) => txn(i + 1, "2026-05-01", `Charge ${i + 1}`, -1));
    const pages = labelReportPdfPages(buildLabelReport("Renovation", RANGE, many, []), "2026-12-23");
    expect(pages).to.have.length(3);
    const rowsOn = (page) => page.texts.filter((t) => /^Charge \d+$/.test(t.text)).length;
    expect(pages.map(rowsOn)).to.deep.equal([40, 40, 5]);
    for (const [i, page] of pages.entries()) {
      expect(page.texts.map((t) => t.text), `page ${i + 1}`).to.include(`Page ${i + 1} of 3`);
      for (const t of page.texts) expect(t.y, t.text).to.be.within(30, 762);
    }
    expect(pages[0].texts.map((t) => t.text)).to.include("No plan item with this label falls in this range.");
  });

  it("the receipt is one PDF, and every download is named for the label and range", () => {
    const pdf = labelReportPdf(report, "2026-12-23").toString("latin1");
    expect(pdf.startsWith("%PDF-")).to.equal(true);
    expect(pdf).to.include("(Renovation) Tj");
    expect(labelReportFilename("Rental: Oak St/2B", RANGE, "pdf")).to.equal("fi-fore-label-Rental-Oak-St-2B-2026-01-01-to-2026-12-31.pdf");
  });

  it("carries the comparison in the CSV, the workbook and the receipt (#2289)", async () => {
    const { buildLabelComparison } = require("../dist/services/LabelReportService");
    const labelled = report.transactions;
    const everyRow = [...labelled, txn(9, "2026-03-07", "Groceries", -100)];
    const compared = { ...report, comparison: buildLabelComparison(RANGE, labelled, [plan], everyRow, [plan, { ...plan, id: 10, amount: -50, title: "Food" }]) };
    expect(compared.comparison.without).to.deep.equal({ spent: 100, planned: 600, remaining: 500 });

    const csv = labelReportCsv(compared);
    expect(csv).to.contain("Comparison,Renovation cost $280.00; without it the year is $500.00 under plan.");
    expect(csv).to.contain("Spent without label,100.00");
    expect(csv).to.contain("Month,Label,With label,Without label\n2026-01,0.00,0.00,0.00");

    const book = await workbookOf(labelReportSheets(compared));
    expect(sheetValues(book.sheets.Comparison)[2].slice(0, 4)).to.deep.equal(["Without label", 100, 600, 500]);
    expect(sheetValues(book.sheets.Months)).to.have.length(13);

    const text = labelReportPdf(compared, "2026-05-01").toString("latin1");
    expect(text).to.contain("Renovation cost $280.00; without it the year is $500.00 under plan.");
    expect(labelReportCsv(report)).to.not.contain("Comparison");
  });
});
