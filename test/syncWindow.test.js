const { expect } = require("chai");
const { hoursUntilNextSync, hoursUntilBatchSync, SIMPLEFIN_AUTO_SYNC_AFTER_HOURS } = require("../dist/utils/syncWindow");

const NOW = new Date("2026-10-19T15:00:00Z");

describe("syncWindow (#743)", function () {
  it("is 8 hours, so an evening and the next morning can both sync (#2433)", function () {
    expect(SIMPLEFIN_AUTO_SYNC_AFTER_HOURS).to.equal(8);
  });

  it("counts down whole hours, raised, so the next sync is never announced early", function () {
    expect(hoursUntilNextSync("2026-10-19 13:00:00", NOW)).to.equal(6);
    expect(hoursUntilNextSync("2026-10-19 14:30:00", NOW)).to.equal(8);
    expect(hoursUntilNextSync("2026-10-19 14:00:01", NOW)).to.equal(8);
  });

  it("is zero exactly at the window's edge", function () {
    expect(hoursUntilNextSync("2026-10-19 07:00:00", NOW)).to.equal(0);
    expect(hoursUntilNextSync("2026-10-19 06:59:59", NOW)).to.equal(0);
    expect(hoursUntilNextSync("2026-10-19 07:00:01", NOW)).to.equal(1);
  });

  it("is zero when nothing has synced or the time can't be read, so the sync stops being held back", function () {
    expect(hoursUntilNextSync(null, NOW)).to.equal(0);
    expect(hoursUntilNextSync("not a timestamp", NOW)).to.equal(0);
  });

  describe("a batch", function () {
    const link = (synced, attempted = synced) => ({ last_synced_at: synced, last_attempted_at: attempted });

    it("may run as soon as any one account may, since one request returns them all", function () {
      expect(hoursUntilBatchSync([link("2026-10-19 13:00:00"), link("2026-10-19 10:00:00")], NOW)).to.equal(3);
      expect(hoursUntilBatchSync([link("2026-10-19 13:00:00"), link(null, null)], NOW)).to.equal(0);
      expect(hoursUntilBatchSync([link("2026-10-19 13:00:00"), link("2026-10-17 13:00:00")], NOW)).to.equal(0);
    });

    it("waits from a failing account's last attempt, not its missing success (#819)", function () {
      expect(hoursUntilBatchSync([link("2026-10-19 13:00:00"), link(null, "2026-10-19 14:00:00")], NOW)).to.equal(6);
      expect(hoursUntilBatchSync([link("2026-10-19 13:00:00"), link("2026-10-10 13:00:00", "2026-10-19 14:00:00")], NOW)).to.equal(6);
    });

    it("reopens once a failing account's attempt is a window old", function () {
      expect(hoursUntilBatchSync([link("2026-10-19 13:00:00"), link(null, "2026-10-19 07:00:00")], NOW)).to.equal(0);
    });
  });
});
