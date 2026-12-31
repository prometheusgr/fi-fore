const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

/**
 * A new install opens on first run (#792).
 *
 * The database is the one every migration builds from empty — no reset endpoint,
 * no seeding step — because that is exactly what a brand-new install gets.
 * /days is the real Days router (routes/days.ts), so this pins its onboarding
 * gate against the migrated database.
 */

describe("First-run gate on a migrated empty database (#792)", () => {
  let app;
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("first-run-gate"),
    );
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(dbManager);

    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    const { createFirstRunRouter } = require("../dist/routes/firstRun");
    app.use("/first-run", createFirstRunRouter(services));
    app.use(require("../dist/routes/days").default);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("redirects /days to /first-run", async () => {
    const response = await request(app).get("/days");

    expect(response.status).to.equal(302);
    expect(response.header.location).to.equal("/first-run");
  });

  it("serves the start page first, without a reset", async () => {
    const response = await request(app).get("/first-run");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="start-page"');
  });

  it("leaves first run once any route has written a transaction", async () => {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?)",
      ["2025-02-05", "Checking", "Coffee", -4.5],
    );

    const response = await request(app).get("/days");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="days-month-label"');
  });

  it("leaves first run once the household has imported real data", async () => {
    const csv = [
      "Date,Description,Amount",
      "2025-02-05,Coffee,-4.50",
    ].join("\n");
    const upload = await request(app)
      .post("/first-run/upload")
      .field("accountName", "Checking")
      .field("accountType", "cash")
      .attach("file", Buffer.from(csv), "statement.csv");
    const sessionId = /name="sessionId" value="([^"]+)"/.exec(upload.text)?.[1];
    expect(sessionId, upload.text.slice(0, 400)).to.be.a("string");
    const imported = await request(app).post("/first-run/import").type("form").send({
      sessionId,
      accountName: "Checking",
      accountType: "cash",
      columnCount: 3,
      skipHeaderRows: 1,
      role_0: "date",
      role_1: "description",
      role_2: "amount",
      dateFormat: "YYYY-MM-DD",
    });
    expect(imported.text).to.include('data-testid="first-run-ratio"');

    const response = await request(app).get("/days");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="days-month-label"');
  });
});
