const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #507: Add, Add all, Undo, Dismiss and Restore, all in the request's household; the page itself is Plan items' From your history (#2462).

describe("recurring proposal routes (#507)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let household;
  let app;

  const forecasts = async (db) => db.allAsync("SELECT id, notes FROM forecasts ORDER BY id");
  const keyOf = async (label) => (await household.get("recurringProposalService").proposals()).find((p) => p.label === label).key;

  async function seed(db) {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    for (let back = 3; back >= 1; back--) {
      const month = addMonths(getCurrentMonth(), -back);
      await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 1, 'Gym Club', -45, 'Utilities')", [`${month}-05`]);
      await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 1, 'City Power', -160, 'Utilities')", [`${month}-12`]);
    }
  }

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("recurring-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("recurring-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/recurringProposals").default);
    app.use(errorHandler);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      for (const table of ["transactions", "forecasts", "recurring_proposal_dismissals", "accounts"]) await db.runAsync(`DELETE FROM ${table}`);
    }
    await seed(householdDb);
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("sends the old page to Plan items' From your history, writing nothing (#2462)", async () => {
    const res = await request(app).get("/api/forecasts/recurring");

    expect(res.status).to.equal(303);
    expect(res.headers.location).to.equal("/api/forecasts?show=history");
    expect(await forecasts(householdDb)).to.deep.equal([]);
  });

  it("adds one proposal, then Undo removes it", async () => {
    const res = await request(app).post("/api/forecasts/recurring/accept").type("form").send({ keys: await keyOf("Gym Club") });

    const added = await forecasts(householdDb);
    expect(res.status).to.equal(303);
    expect(res.headers.location).to.equal(`/api/forecasts?show=history&added=${added[0].id}`);
    expect(added.map((f) => f.notes)).to.deep.equal(["Gym Club"]);
    expect(await forecasts(desktopDb)).to.deep.equal([]);

    const undo = await request(app).post("/api/forecasts/recurring/undo").send({ ids: added.map((f) => f.id) });
    expect(undo.status).to.equal(200);
    expect(undo.body.data.removed).to.equal(1);
    expect(await forecasts(householdDb)).to.deep.equal([]);
  });

  it("adds every posted proposal at once, back on the page it came from", async () => {
    const keys = [await keyOf("Gym Club"), await keyOf("City Power")];
    const back = "/api/forecasts?month=2026-12&q=club";
    const res = await request(app)
      .post("/api/forecasts/recurring/accept")
      .type("form")
      .send(`keys=${encodeURIComponent(keys[0])}&keys=${encodeURIComponent(keys[1])}&return=${encodeURIComponent(back)}`);

    expect(res.headers.location).to.match(/^\/api\/forecasts\?month=2026-12&q=club&added=\d+%2C\d+$/);
    expect(await forecasts(householdDb)).to.have.length(2);
  });

  it("dismisses a proposal for good, and Restore brings it back", async () => {
    const key = await keyOf("Gym Club");
    const res = await request(app).post("/api/forecasts/recurring/dismiss").type("form").send({ keys: key });

    expect(res.headers.location).to.equal(`/api/forecasts?show=history&${new URLSearchParams({ dismissed: key, dismissedLabel: "Gym Club" })}`);
    const labels = async () => (await household.get("recurringProposalService").proposals()).map((p) => p.label);
    expect(await labels()).to.not.include("Gym Club");

    await request(app).post("/api/forecasts/recurring/restore").send({ key }).expect(200);
    expect(await labels()).to.include("Gym Club");
  });

  it("refuses an accept or dismiss with no proposal named, and an undo with no ids", async () => {
    expect((await request(app).post("/api/forecasts/recurring/accept").type("form").send({})).status).to.equal(400);
    expect((await request(app).post("/api/forecasts/recurring/dismiss").type("form").send({})).status).to.equal(400);
    expect((await request(app).post("/api/forecasts/recurring/undo").send({ ids: [] })).status).to.equal(400);
    expect((await request(app).post("/api/forecasts/recurring/restore").send({})).status).to.equal(400);
  });
});
