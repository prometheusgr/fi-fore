const { expect } = require("chai");
const { getMarketSyncAge, MARKET_SYNC_STALE_AFTER_DAYS } = require("../dist/utils/marketSyncAge");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-10-22T12:00:00Z");
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString().slice(0, 19).replace("T", " ");

describe("marketSyncAge (#744)", () => {
  it("calls a daily source stale after a couple of missed days, not the CSV-era 7", () => {
    expect(MARKET_SYNC_STALE_AFTER_DAYS).to.equal(3);
  });

  it("is current when the last update is under the threshold", () => {
    const age = getMarketSyncAge({ lastUpdatedAt: ago(2 * DAY), lastFailed: false, hoursUntilNext: 22 }, NOW);
    expect(age).to.deep.equal({ lastUpdatedAt: ago(2 * DAY), stale: false });
  });

  it("is stale at the threshold and beyond", () => {
    expect(getMarketSyncAge({ lastUpdatedAt: ago(3 * DAY), lastFailed: false, hoursUntilNext: 0 }, NOW).stale).to.equal(true);
    expect(getMarketSyncAge({ lastUpdatedAt: ago(6 * DAY), lastFailed: false, hoursUntilNext: 0 }, NOW).stale).to.equal(true);
  });

  it("is stale when the newest attempt failed and no newer update exists", () => {
    const age = getMarketSyncAge({ lastUpdatedAt: ago(4 * HOUR), lastFailed: true, hoursUntilNext: 20 }, NOW);
    expect(age.stale).to.equal(true);
  });

  it("trusts a newer update over an older failure", () => {
    const age = getMarketSyncAge({ lastUpdatedAt: ago(4 * HOUR), lastFailed: false, hoursUntilNext: 20 }, NOW);
    expect(age.stale).to.equal(false);
  });

  it("has no age when nothing has updated, so the strip stays quiet", () => {
    expect(getMarketSyncAge({ lastUpdatedAt: null, lastFailed: false, hoursUntilNext: 0 }, NOW)).to.deep.equal({
      lastUpdatedAt: null,
      stale: false,
    });
  });

  it("is stale when every attempt failed and nothing ever updated", () => {
    expect(getMarketSyncAge({ lastUpdatedAt: null, lastFailed: true, hoursUntilNext: 0 }, NOW)).to.deep.equal({
      lastUpdatedAt: null,
      stale: true,
    });
  });

  it("reads an unreadable timestamp as no age rather than stale", () => {
    expect(getMarketSyncAge({ lastUpdatedAt: "not a timestamp", lastFailed: false, hoursUntilNext: 0 }, NOW).stale).to.equal(false);
  });
});
