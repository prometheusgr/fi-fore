// The household's time zone sits on the Setup page (server mode only), saved to the request's household (#1343, #290).

const { expect } = require("chai");
const sinon = require("sinon");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { SETUP_GROUPS } = require("../dist/views/NavigationView");
const { HOUSEHOLD_TIME_ZONE_KEY } = require("../dist/services/HouseholdClockService");

let Features;
let timeZoneRouter;
let setupHubRouter;

// Another file may reload config/features; load the router fresh so both bind the same Features object.
function loadRouter() {
  delete require.cache[require.resolve("../dist/routes/timeZoneSettings")];
  timeZoneRouter = require("../dist/routes/timeZoneSettings").default;
  Features = require("../dist/config/features").Features;
  delete require.cache[require.resolve("../dist/routes/setupHub")];
  setupHubRouter = require("../dist/routes/setupHub").default;
}

describe("Time zone settings routes (#1343)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let household;
  let app;

  afterEach(() => sinon.restore());

  const zoneOf = (container) => container.get("householdClockService").getTimeZone();

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("time-zone-settings-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("time-zone-settings-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    household = ServiceContainer.forDatabase(householdDb);
    loadRouter();
    app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", timeZoneRouter, setupHubRouter);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      await db.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", [HOUSEHOLD_TIME_ZONE_KEY]);
    }
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("is no longer a Setup entry, and its old URL lands on Setup", async () => {
    const items = SETUP_GROUPS.flatMap((g) => g.items);
    expect(items.find((i) => i.id === "time-zone")).to.equal(undefined);

    const res = await request(app).get("/api/time-zone");
    expect(res.status).to.equal(302);
    expect(res.headers.location).to.equal("/api/setup");
  });

  it("lists IANA zones on Setup in server mode, with the process zone selected while none is set", async () => {
    sinon.replace(Features, "SERVER_MODE", true);

    const res = await request(app).get("/api/setup");

    expect(res.status).to.equal(200);
    expect(res.text).to.match(/<select[^>]*name="time_zone"[^>]*data-searchable/);
    expect(res.text).to.include('<option value="America/Los_Angeles">');
    expect(res.text).to.match(/<option value="" selected>/);
    expect(res.text).to.include("Everyone in the household sees the same day.");
    expect(res.text).not.to.match(/\son[a-z]+=/i);
  });

  it("shows no time zone field on desktop", async () => {
    sinon.replace(Features, "SERVER_MODE", false);

    const res = await request(app).get("/api/setup");

    expect(res.status).to.equal(200);
    expect(res.text).not.to.include('name="time_zone"');
  });

  it("saves a zone to the request's household and shows it selected", async () => {
    sinon.replace(Features, "SERVER_MODE", true);
    const res = await request(app).post("/api/time-zone").type("form").send({ time_zone: "America/Los_Angeles" });

    expect(res.status).to.equal(200);
    expect(res.text).to.include('data-testid="time-zone-saved"');
    expect(res.text).to.include('<option value="America/Los_Angeles" selected>');
    expect(await zoneOf(household)).to.equal("America/Los_Angeles");
    expect(await zoneOf(desktopContainer)).to.equal(null);
  });

  it("rejects a name that is not an IANA zone and keeps the old one", async () => {
    sinon.replace(Features, "SERVER_MODE", true);
    await household.get("householdClockService").setTimeZone("Europe/Zurich");

    const res = await request(app).post("/api/time-zone").type("form").send({ time_zone: "Mars/Olympus_Mons" });

    // 200, not 400: htmx drops 4xx bodies, and the form must show why.
    expect(res.status).to.equal(200);
    expect(res.text).to.include("alert-error");
    expect(await zoneOf(household)).to.equal("Europe/Zurich");
  });

  it("clears the zone back to the process zone", async () => {
    sinon.replace(Features, "SERVER_MODE", true);
    await household.get("householdClockService").setTimeZone("Europe/Zurich");

    await request(app).post("/api/time-zone").type("form").send({ time_zone: "" });

    expect(await zoneOf(household)).to.equal(null);
  });

  describe("browser seed", () => {
    it("takes the browser's zone once in server mode", async () => {
      sinon.replace(Features, "SERVER_MODE", true);

      const first = await request(app).post("/api/time-zone/seed").type("form").send({ time_zone: "America/Los_Angeles" });
      await request(app).post("/api/time-zone/seed").type("form").send({ time_zone: "Asia/Tokyo" });

      expect(first.status).to.equal(204);
      expect(await zoneOf(household)).to.equal("America/Los_Angeles");
    });

    it("ignores the browser's zone on desktop, which keeps the computer's", async () => {
      sinon.replace(Features, "SERVER_MODE", false);

      const res = await request(app).post("/api/time-zone/seed").type("form").send({ time_zone: "America/Los_Angeles" });

      expect(res.status).to.equal(204);
      expect(await zoneOf(household)).to.equal(null);
    });
  });
});
