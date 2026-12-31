const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { JSDOM } = require("jsdom");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getCurrentDate } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { readWorkbook, sheetValues } = require("./helpers/readXlsx");

// #1143: the Label report page and its three downloads, for the request's household.
describe("label report routes (#1143)", function () {
  this.timeout(30000);

  let dbManager;
  let container;

  function binary(res, callback) {
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    res.on("end", () => callback(null, Buffer.concat(chunks)));
  }

  const app = () => {
    const server = express();
    server.use((req, _res, next) => {
      req.services = container;
      next();
    });
    server.use("/api", require("../dist/routes/labelReport").default);
    server.use(errorHandler);
    return server;
  };
  const page = async (query) => {
    const res = await request(app()).get(`/api/label-report${query}`);
    return { res, doc: new JSDOM(res.text).window.document };
  };
  const YEAR = "from=2026-01-01&to=2026-12-31";

  const addTransaction = async (description, amount, date) => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES (?, ?, ?, 'Home') RETURNING id",
      [date, description, amount],
    );
    return row.id;
  };

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("label-report-routes"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  const seed = async () => {
    const labels = container.get("labelService");
    const paint = await addTransaction("Paint store", -49.5, "2026-02-01");
    const lumber = await addTransaction("Lumber yard", -250.5, "2026-03-05");
    await labels.setTransactionLabels(paint, ["Renovation"]);
    await labels.setTransactionLabels(lumber, ["Renovation"]);
    return { paint, lumber };
  };

  it("says how to get started when the household has no labels", async () => {
    const { res, doc } = await page("");
    expect(res.status).to.equal(200);
    expect(doc.querySelector('[data-testid="empty-state"]').textContent).to.include("No labels yet");
    expect(doc.querySelectorAll('[data-testid="purpose-line"]')).to.have.length(1);
  });

  it("asks for a label, with the current year as the range", async () => {
    await seed();
    const { doc } = await page("");
    const year = getCurrentDate().slice(0, 4);
    expect(doc.querySelector('[name="from"]').value).to.equal(`${year}-01-01`);
    expect(doc.querySelector('[name="to"]').value).to.equal(`${year}-12-31`);
    expect([...doc.querySelectorAll('[name="label"] option')].map((o) => o.textContent)).to.include("Renovation");
    expect(doc.querySelector('[data-testid="label-report-answer"]')).to.equal(null);
  });

  it("shows the label's total and each transaction linking to Transactions filtered by the label", async () => {
    const { lumber } = await seed();
    const { doc } = await page(`?label=Renovation&${YEAR}`);
    expect(doc.querySelector('[data-testid="label-report-answer"]').textContent).to.include("$300.00");
    const links = [...doc.querySelectorAll('[data-testid="txn-row-desc-link"]')];
    expect(links.map((a) => a.textContent.trim())).to.deep.equal(["Paint store", "Lumber yard"]);
    expect(doc.querySelectorAll('[data-testid="txn-row-status"]'), "no review tags: no reconciliation per month").to.have.length(0);
    expect(links[1].getAttribute("href")).to.equal(
      `/api/transactions?label=Renovation&dateFrom=2026-03-05&dateTo=2026-03-05&highlight=${lumber}`,
    );
    expect(doc.querySelector('[data-testid="label-report-all"]').getAttribute("href")).to.equal(
      "/api/transactions?label=Renovation&dateFrom=2026-01-01&dateTo=2026-12-31",
    );
  });

  it("downloads the CSV, the workbook and the PDF receipt as attachments", async () => {
    await seed();
    const csv = await request(app()).get(`/api/label-report/export.csv?label=Renovation&${YEAR}`);
    expect(csv.status).to.equal(200);
    expect(csv.headers["content-type"]).to.match(/^text\/csv/);
    expect(csv.headers["content-disposition"]).to.include("fi-fore-label-Renovation-2026-01-01-to-2026-12-31.csv");
    expect(csv.text).to.include("Lumber yard").and.include("Spent,300.00");

    const xlsx = await request(app()).get(`/api/label-report/export.xlsx?label=Renovation&${YEAR}`).buffer(true).parse(binary);
    expect(xlsx.headers["content-type"]).to.equal("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(sheetValues(readWorkbook(xlsx.body).sheets.Transactions).slice(1).map((row) => row[1])).to.deep.equal(["Paint store", "Lumber yard"]);

    const pdf = await request(app()).get(`/api/label-report/export.pdf?label=Renovation&${YEAR}`).buffer(true).parse(binary);
    expect(pdf.headers["content-type"]).to.equal("application/pdf");
    expect(pdf.headers["content-disposition"]).to.include(".pdf");
    expect(pdf.body.subarray(0, 5).toString("latin1")).to.equal("%PDF-");
  });

  it("keeps the picker on screen with an alert for a gone label or a bad range", async () => {
    await seed();
    const gone = await page(`?label=Nope&${YEAR}`);
    expect(gone.res.status).to.equal(200);
    expect(gone.doc.querySelector(".alert-error").textContent).to.include("Nope");
    expect(gone.doc.querySelector('[name="label"]')).to.not.equal(null);
    expect(gone.doc.querySelector('[data-testid="label-report-answer"]')).to.equal(null);
    const bad = await page("?label=Renovation&from=2026-05-01&to=2026-01-01");
    expect(bad.res.status).to.equal(200);
    expect(bad.doc.querySelector(".alert-error").textContent).to.include("The range ends before it starts.");
    expect(bad.doc.querySelector('[name="label"]').value).to.equal("Renovation");
    expect(bad.doc.querySelector('[name="from"]').value).to.equal("2026-05-01");
    expect(bad.doc.querySelector('[name="to"]').value).to.equal("2026-01-01");
    const typedLower = await page("?label=renovation&from=2026-05-01&to=2026-01-01");
    expect(typedLower.doc.querySelector('[name="label"]').value).to.equal("Renovation");
    const goneAndBad = await page("?label=Nope&from=2026-05-01&to=2026-01-01");
    expect(goneAndBad.doc.querySelector('[name="label"] option:checked').textContent).to.equal("Choose a label");
  });

  it("lists only the latest rows on the page, and counts and exports them all", async () => {
    const { LABEL_REPORT_PAGE_ROWS } = require("../dist/models/LabelReport");
    const labels = container.get("labelService");
    for (let i = 0; i <= LABEL_REPORT_PAGE_ROWS; i++) {
      const id = await addTransaction(`Charge ${i}`, -1, `2026-01-${String((i % 28) + 1).padStart(2, "0")}`);
      await labels.setTransactionLabels(id, ["Busy"]);
    }
    const { doc } = await page(`?label=Busy&${YEAR}`);
    expect(doc.querySelectorAll('[data-testid="label-report-transactions"] li')).to.have.length(LABEL_REPORT_PAGE_ROWS);
    expect(doc.querySelector("#label-report-transactions-title").textContent).to.equal(`${LABEL_REPORT_PAGE_ROWS + 1} transactions`);
    expect(doc.querySelector('[data-testid="label-report-shown"]').textContent).to.include(`latest ${LABEL_REPORT_PAGE_ROWS}`);
    const csv = await request(app()).get(`/api/label-report/export.csv?label=Busy&${YEAR}`);
    expect(csv.text.split("\n").filter((line) => line.includes("Charge "))).to.have.length(LABEL_REPORT_PAGE_ROWS + 1);
  });

  it("refuses an export for a bad range, an unknown label and an unknown format", async () => {
    await seed();
    expect((await request(app()).get("/api/label-report/export.csv?label=Renovation&from=2026-13-01&to=2026-12-31")).status).to.equal(400);
    expect((await request(app()).get(`/api/label-report/export.csv?label=Nope&${YEAR}`)).status).to.equal(404);
    expect((await request(app()).get(`/api/label-report/export.csv?${YEAR}`)).status).to.equal(400);
    expect((await request(app()).get(`/api/label-report/export.doc?label=Renovation&${YEAR}`)).status).to.equal(404);
  });
});
