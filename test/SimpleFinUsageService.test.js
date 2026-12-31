const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { SIMPLEFIN_DAILY_REQUEST_LIMIT } = require("../dist/models/SimpleFinUsage");

const NOW = new Date("2026-12-15T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const hoursAgo = (hours) => new Date(NOW.getTime() - hours * HOUR);

describe("SimpleFinUsageService (#2441)", function () {
  let dbManager;
  let usage;

  const record = (at, { kind = "sync", status = 200, warned = false } = {}) => usage.record(kind, { status, warned }, at);
  const recordMany = async (count, at) => {
    for (let i = 0; i < count; i++) await record(at);
  };

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("simplefin-usage"));
    await dbManager.waitUntilReady();
    usage = ServiceContainer.forDatabase(dbManager).get("simpleFinUsageService");
  });

  after(async function () {
    await dbManager.close();
  });

  beforeEach(async function () {
    await dbManager.runAsync("DELETE FROM simplefin_requests");
  });

  it("publishes Bridge's 24 requests a day as a fixed limit", function () {
    expect(SIMPLEFIN_DAILY_REQUEST_LIMIT).to.equal(24);
  });

  it("keeps each request's time, kind, HTTP status and warning, a failed one too", async function () {
    await record(hoursAgo(1), { kind: "sync", status: 200, warned: true });
    await record(hoursAgo(1), { kind: "backfill", status: 403 });
    await record(hoursAgo(1), { kind: "accounts", status: null });

    const rows = await dbManager.allAsync("SELECT requested_at, kind, http_status, warned FROM simplefin_requests ORDER BY id");

    expect(rows).to.deep.equal([
      { requested_at: "2026-12-15 11:00:00", kind: "sync", http_status: 200, warned: 1 },
      { requested_at: "2026-12-15 11:00:00", kind: "backfill", http_status: 403, warned: 0 },
      { requested_at: "2026-12-15 11:00:00", kind: "accounts", http_status: null, warned: 0 },
    ]);
  });

  it("counts nothing and holds nothing before any request", async function () {
    expect(await usage.getUsage(NOW)).to.deep.equal({ count: 0, limit: 24, room: 24, nextSlotAt: null, hold: null });
  });

  it("counts the last 24 hours: a request exactly 24 hours old has dropped out", async function () {
    await record(hoursAgo(24));
    await record(new Date(hoursAgo(24).getTime() + 1000));
    await record(hoursAgo(2));

    const result = await usage.getUsage(NOW);

    expect(result).to.include({ count: 2, room: 22, nextSlotAt: "2026-12-15 12:00:01" });
    expect(result.hold).to.equal(null);
  });

  it("holds at 24 until the oldest request in the window drops out", async function () {
    await record(hoursAgo(21));
    await recordMany(SIMPLEFIN_DAILY_REQUEST_LIMIT - 1, hoursAgo(1));

    const result = await usage.getUsage(NOW);

    expect(result).to.include({ count: 24, room: 0, nextSlotAt: "2026-12-15 15:00:00" });
    expect(result.hold).to.deep.equal({ reason: "limit", until: "2026-12-15 15:00:00", hours: 3 });
  });

  it("past 24, holds until enough requests drop out to bring the count under 24", async function () {
    await record(hoursAgo(22));
    await record(hoursAgo(21));
    await record(hoursAgo(20));
    await recordMany(SIMPLEFIN_DAILY_REQUEST_LIMIT - 1, hoursAgo(1));

    expect((await usage.getUsage(NOW)).hold).to.deep.equal({ reason: "limit", until: "2026-12-15 16:00:00", hours: 4 });
  });

  it("holds a sync that needs more requests than the room left, until they fit", async function () {
    await record(hoursAgo(22));
    await record(hoursAgo(21));
    await recordMany(SIMPLEFIN_DAILY_REQUEST_LIMIT - 4, hoursAgo(1));

    expect((await usage.getUsage(NOW, 2)).hold).to.equal(null);
    expect((await usage.getUsage(NOW, 3)).hold).to.deep.equal({ reason: "limit", until: "2026-12-15 14:00:00", hours: 2 });
    expect((await usage.getUsage(NOW, 4)).hold).to.deep.equal({ reason: "limit", until: "2026-12-15 15:00:00", hours: 3 });
  });

  it("opens again once the oldest request is 24 hours old", async function () {
    await record(hoursAgo(24));
    await recordMany(SIMPLEFIN_DAILY_REQUEST_LIMIT - 1, hoursAgo(1));

    expect(await usage.getUsage(NOW)).to.include({ count: 23, room: 1, hold: null });
  });

  it("holds for 24 hours after a SimpleFIN warning, whatever the count", async function () {
    await record(hoursAgo(10));
    await record(hoursAgo(3), { warned: true });

    const result = await usage.getUsage(NOW);

    expect(result).to.include({ count: 2, room: 0 });
    expect(result.hold).to.deep.equal({ reason: "warning", until: "2026-12-16 09:00:00", hours: 21 });
  });

  it("rounds a part hour up, so the hold never says 0h", async function () {
    await record(new Date(hoursAgo(24).getTime() + 60 * 1000), { warned: true });

    expect((await usage.getUsage(NOW)).hold).to.deep.include({ hours: 1 });
  });

  it("names the later end when the count and a warning both hold", async function () {
    await record(hoursAgo(20));
    await recordMany(SIMPLEFIN_DAILY_REQUEST_LIMIT - 2, hoursAgo(5));
    await record(hoursAgo(2), { warned: true });

    expect((await usage.getUsage(NOW)).hold).to.deep.equal({ reason: "warning", until: "2026-12-16 10:00:00", hours: 22 });
  });

  it("prunes requests older than 7 days when it records one", async function () {
    await record(hoursAgo(7 * 24 + 1));
    await record(hoursAgo(7 * 24 - 1));
    await record(NOW);

    const rows = await dbManager.allAsync("SELECT requested_at FROM simplefin_requests ORDER BY id");

    expect(rows.map((r) => r.requested_at)).to.deep.equal(["2026-12-08 13:00:00", "2026-12-15 12:00:00"]);
  });
});
