const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { readWorkbook, sheetValues } = require("./helpers/readXlsx");

// #1302: GET /api/export/workbook downloads the request's household as one .xlsx.

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function binary(res, callback) {
  const chunks = [];
  res.on("data", (chunk) => chunks.push(chunk));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
}

describe("workbook export route (#1302)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;

  const appFor = (household) => {
    const app = express();
    if (household) {
      app.use((req, _res, next) => {
        req.services = household;
        next();
      });
    }
    app.use("/api", require("../dist/routes/workbookExport").default);
    app.use(errorHandler);
    return app;
  };
  const download = (app, query = "") => request(app).get(`/api/export/workbook${query}`).buffer(true).parse(binary);
  const descriptions = (res) => sheetValues(readWorkbook(res.body).sheets.Transactions).slice(1).map((row) => row[1]);

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("workbook-export-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("workbook-export-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    for (const [db, description] of [[desktopDb, "Desktop coffee"], [householdDb, "Household groceries"]]) {
      await db.runAsync("DELETE FROM transactions");
      await db.runAsync("INSERT INTO transactions (date, description, amount, category) VALUES ('2026-02-03', ?, -5, 'Dining')", [description]);
    }
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("downloads the desktop household as an .xlsx attachment", async () => {
    const res = await download(appFor(null), "?year=2026");

    expect(res.status).to.equal(200);
    expect(res.headers["content-type"]).to.contain(XLSX_TYPE);
    expect(res.headers["content-disposition"]).to.match(/^attachment; filename="?fi-fore-2026-\d{4}-\d{2}-\d{2}\.xlsx"?$/);
    expect(res.headers["cache-control"]).to.equal("no-store");
    expect(readWorkbook(res.body).sheetNames).to.deep.equal(["Plan", "Months", "Transactions", "Readings"]);
    expect(descriptions(res)).to.deep.equal(["Desktop coffee"]);
  });

  it("exports the request's own household in server mode", async () => {
    const res = await download(appFor(ServiceContainer.forDatabase(householdDb)), "?year=2026");

    expect(res.status).to.equal(200);
    expect(descriptions(res)).to.deep.equal(["Household groceries"]);
  });

  it("defaults to the current year", async () => {
    const res = await download(appFor(null));

    expect(res.status).to.equal(200);
    expect(res.headers["content-disposition"]).to.contain(`fi-fore-${getCurrentMonth().slice(0, 4)}-`);
  });

  it("refuses a year that isn't one", async () => {
    const res = await request(appFor(null)).get("/api/export/workbook?year=20x6");

    expect(res.status).to.equal(400);
    expect(res.body.error.message).to.equal("Choose a year to export.");
  });
});
