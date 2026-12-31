const { expect } = require("chai");
const sinon = require("sinon");
const { pinTimezone } = require("./helpers/pinTimezone");
const express = require("express");
const request = require("supertest");
const { generateBackupFilename } = require("../dist/routes/backup");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("generateBackupFilename date west of UTC (#288)", () => {
  pinTimezone("America/Los_Angeles");

  let clock;
  beforeEach(() => {
    // Evening of Oct 12 in Los Angeles is already Oct 13 in UTC.
    clock = sinon.useFakeTimers(new Date("2026-10-13T03:46:54.000Z"));
  });
  afterEach(() => clock.restore());

  it("dates the file with the local day", () => {
    expect(generateBackupFilename("1.0.0", 36)).to.equal(
      "fi-fore-backup-v1.0.0-schema36-2026-10-12.sqlite",
    );
  });
});

describe("backup filename date on a UTC server (#290)", () => {
  pinTimezone("UTC");

  let db;
  let household;
  let app;
  let clock;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("backup-filename-household-day"));
    await db.waitUntilReady();
    household = ServiceContainer.forDatabase(db);
    app = express();
    app.use((req, _res, next) => {
      req.services = household;
      req.dbManager = db;
      next();
    });
    app.use("/api", require("../dist/routes/backup").default);
    // 20:00 on Oct 12 in Los Angeles is already Oct 13 on the server.
    clock = sinon.useFakeTimers({ now: new Date("2026-10-13T03:00:00Z"), toFake: ["Date"], shouldClearNativeTimers: true });
  });

  after(async () => {
    clock.restore();
    await db.close();
  });

  it("dates the suggested file with the household's day", async () => {
    await household.get("householdClockService").setTimeZone("America/Los_Angeles");

    const res = await request(app).get("/api/backup/status");

    expect(res.status).to.equal(200);
    expect(res.body.suggestedFilename).to.match(/-2026-10-12\.sqlite$/);
  });
});
