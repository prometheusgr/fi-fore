/**
 * #503, #2323: the off-amount threshold is a household setting on Budget Rules, saved to
 * the request's household and read back on the next request (no restart).
 */
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { SETUP_GROUPS } = require("../dist/views/NavigationView");

describe("Surprise settings routes (#503)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let household;
  let app;

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("surprise-settings-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("surprise-settings-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/surpriseSettings").default);
    app.use("/budget-rules", require("../dist/routes/budgetRules").default);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      await db.runAsync("DELETE FROM user_preferences WHERE preference_key = 'surprise_off_amount_percent'");
    }
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("is no longer a Setup entry, and its old URL lands on Budget Rules", async () => {
    const items = SETUP_GROUPS.flatMap((g) => g.items);
    expect(items.find((i) => i.id === "surprises")).to.equal(undefined);

    const res = await request(app).get("/api/surprise-settings");
    expect(res.status).to.equal(302);
    expect(res.headers.location).to.equal("/budget-rules/config");
  });

  it("shows the current threshold on Budget Rules, 10% by default", async () => {
    const res = await request(app).get("/budget-rules/config");
    expect(res.status).to.equal(200);
    expect(res.text).to.match(/name="off_amount_percent"[^>]*value="10"/);
    expect(res.text).to.include("Off-amount threshold (%)");
    expect(res.text).to.include("Check-in › Needs Review lists matched charges");
    expect(res.text).not.to.match(/\son[a-z]+=/i);
  });

  it("saves a new threshold to the request's household and shows it", async () => {
    const res = await request(app).post("/budget-rules/off-amount").type("form").send({ off_amount_percent: "25" });
    expect(res.status).to.equal(200);
    expect(res.text).to.include('data-testid="surprise-settings-saved"');
    expect(res.text).to.match(/value="25"/);

    expect(await household.get("surpriseService").getOffAmountPercent()).to.equal(25);
    expect(await desktopContainer.get("surpriseService").getOffAmountPercent()).to.equal(10);
  });

  it("rejects a threshold outside 1 to 100 and keeps the old one", async () => {
    const res = await request(app).post("/budget-rules/off-amount").type("form").send({ off_amount_percent: "0" });
    // 200, not 400: htmx drops 4xx bodies, and the form must show why.
    expect(res.status).to.equal(200);
    expect(res.text).to.include("alert-error");
    expect(await household.get("surpriseService").getOffAmountPercent()).to.equal(10);
  });
});
