const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #1039: upload a plan sheet, see the preview, accept it into the request's household, undo it.

const PLAN = [
  "Name,Category,Bucket,Amount,Frequency,Start month,End month",
  "Rent,PR Rent,Needs,-1350,monthly,2027-01,",
  "Property tax,PR Taxes,Needs,-1200,yearly,2027-04,",
  "Broken,PR Misc,,,monthly,2027-01,",
].join("\n");

describe("plan import routes (#1039)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let app;

  const forecasts = async (db) => (await db.allAsync("SELECT id FROM forecasts")).length;
  const upload = (csv = PLAN) =>
    request(app).post("/api/forecasts/import/preview").set("HX-Request", "true").attach("file", Buffer.from(csv), "plan.csv");
  const sessionOf = (html) => /name="sessionId" value="([^"]+)"/.exec(html)[1];

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("plan-import-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("plan-import-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    const household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/planImport").default);
    app.use(errorHandler);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) await db.runAsync("DELETE FROM forecasts");
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("serves the upload page", async () => {
    const res = await request(app).get("/api/forecasts/import");

    expect(res.status).to.equal(200);
    expect(res.text).to.include('type="file"');
    expect(res.text).to.include('hx-post="/api/forecasts/import/preview"');
  });

  it("previews the file, names every row it could not read, and writes nothing", async () => {
    const res = await upload();

    expect(res.status).to.equal(200);
    expect(res.text).to.include("Found 2 plan items: 1 monthly, 1 yearly.");
    expect(res.text).to.include("Row 4: No amount");
    expect(res.text).to.include("Add 2 plan items");
    expect(await forecasts(householdDb)).to.equal(0);
  });

  it("refuses a request with no file", async () => {
    const res = await request(app).post("/api/forecasts/import/preview").set("HX-Request", "true");

    expect(res.status).to.equal(400);
    expect(res.text).to.include("Choose a CSV file first.");
  });

  it("says what it needs when the file is not a plan, with no Accept", async () => {
    const res = await upload("Date,Description,Amount\n2026-10-01,COFFEE,-4.50\n");

    expect(res.status).to.equal(200);
    expect(res.text).to.match(/couldn(&#39;|')t find the plan(&#39;|')s columns/);
    expect(res.text).to.not.include("data-testid=\"plan-import-accept\"");
  });

  it("accepts into the request's household and offers undo of exactly those items", async () => {
    const preview = await upload();
    const res = await request(app)
      .post("/api/forecasts/import/accept")
      .set("HX-Request", "true")
      .type("form")
      .send({ sessionId: sessionOf(preview.text) });

    expect(res.status).to.equal(200);
    expect(res.text).to.include("Added 2 plan items");
    expect(await forecasts(householdDb)).to.equal(2);
    expect(await forecasts(desktopDb)).to.equal(0);
    const ids = JSON.parse(/data-created-ids="([^"]+)"/.exec(res.text)[1].replace(/&quot;/g, '"'));
    expect(ids).to.have.length(2);

    const undo = await request(app).post("/api/forecasts/import/undo").send({ ids });

    expect(undo.status).to.equal(200);
    expect(undo.body).to.deep.equal({ success: true, data: { removed: 2 } });
    expect(await forecasts(householdDb)).to.equal(0);
  });

  it("adds nothing on a second import of the same file", async () => {
    const first = await upload();
    await request(app).post("/api/forecasts/import/accept").type("form").send({ sessionId: sessionOf(first.text) });

    const again = await upload();

    expect(again.text).to.include("2 already in your plan");
    expect(again.text).to.not.include('data-testid="plan-import-accept"');
    expect(await forecasts(householdDb)).to.equal(2);
  });

  it("says the upload expired when the session is gone, and writes nothing", async () => {
    const res = await request(app).post("/api/forecasts/import/accept").set("HX-Request", "true").type("form").send({ sessionId: "csv-gone" });

    expect(res.status).to.equal(400);
    expect(res.text).to.match(/expired/);
    expect(await forecasts(householdDb)).to.equal(0);
  });

  it("adds the items once when Accept is sent twice", async () => {
    const preview = await upload();
    const sessionId = sessionOf(preview.text);
    await request(app).post("/api/forecasts/import/accept").type("form").send({ sessionId });

    const second = await request(app).post("/api/forecasts/import/accept").set("HX-Request", "true").type("form").send({ sessionId });

    expect(second.status).to.equal(400);
    expect(await forecasts(householdDb)).to.equal(2);
  });

  it("refuses a file far larger than a plan, in words", async () => {
    const res = await upload("x".repeat(1024 * 1024 + 1));

    expect(res.status).to.equal(400);
    expect(res.text).to.include("over 1 MB");
  });

  it("refuses an undo without ids", async () => {
    const res = await request(app).post("/api/forecasts/import/undo").send({ ids: ["x"] });

    expect(res.status).to.equal(400);
  });
});
