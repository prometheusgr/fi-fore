// Days › Cash says how current its figure is and flags it when stale (#1885).
const { expect } = require("chai");
const { generateCashTiles } = require("../../dist/views/days/CashTiles");

const cashStatus = (extra = {}) => ({
  currentMonth: "2026-11",
  accountBalances: {
    cash: { actual: 4210, forecast: 4210 },
    credit: { actual: 0, forecast: 0 },
    investment: { actual: 0, forecast: 0 },
  },
  priorMonthCashBalance: 4000,
  cashChurnData: { totalInflows: 500, totalOutflows: -290, inflowCount: 1, outflowCount: 3 },
  cashForecastData: { incomeTotal: 0, expenseTotal: 0, incomeItemCount: 0, expenseItemCount: 0 },
  accountTypes: ["cash"],
  today: "2026-11-30",
  ...extra,
});

const freshnessHtml = (html) => {
  const start = html.indexOf('data-testid="cash-freshness"');
  return start === -1 ? "" : html.slice(start, html.indexOf("</ul>", start));
};
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Days › Cash freshness line (#1885)", function () {
  it("says the figure is as of the newest pull, as a localizable day", function () {
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-24 09:00:00", stale: [] } })));

    expect(html).to.include('data-local-date="short"');
    expect(text(html)).to.include("Current cash as of Nov 24");
    expect(html).not.to.include("cash-stale");
  });

  it("fresh: no warning, no action", function () {
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-24 09:00:00", stale: [] } })));

    expect(html).not.to.include("<a ");
  });

  it("stale linked account: names it and SimpleFIN, says how long, offers Sync with SimpleFIN on Import (#2475)", function () {
    const stale = { accountName: "Checking", kind: "old", lastDataAt: "2026-11-15 09:00:00", linked: true };
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-15 09:00:00", stale: [stale] } })));

    expect(html).to.include('data-testid="cash-stale"');
    expect(html).to.include("data-local-age");
    expect(text(html)).to.match(/Checking: SimpleFIN last synced .* · Sync with SimpleFIN/);
    expect(html).to.include('href="/api/import"');
  });

  it("stale CSV-only account: last imported, Import", function () {
    const stale = { accountName: "Cash Box", kind: "old", lastDataAt: "2026-11-01 09:00:00", linked: false };
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-01 09:00:00", stale: [stale] } })));

    expect(text(html)).to.match(/Cash Box last imported .* · Import/);
    expect(html).to.include('href="/api/import"');
  });

  it("re-login: says so and offers Reconnect", function () {
    const stale = { accountName: "Checking", kind: "reauth", lastDataAt: "2026-11-24 09:00:00", linked: true };
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-24 09:00:00", stale: [stale] } })));

    expect(text(html)).to.include("Checking: needs a new SimpleFIN sign-in · Reconnect SimpleFIN");
    expect(html).to.include('href="/api/live-connections"');
  });

  it("never imported: no as-of line, an Import action", function () {
    const stale = { accountName: "Cash Box", kind: "never", lastDataAt: null, linked: false };
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: null, stale: [stale] } })));

    expect(text(html)).to.include("Cash Box never imported · Import");
    expect(text(html)).not.to.include("as of");
  });

  it("several stale accounts get a line each; an account name is escaped", function () {
    const stale = [
      { accountName: "<i>A</i>", kind: "old", lastDataAt: "2026-11-01 09:00:00", linked: true },
      { accountName: "B", kind: "old", lastDataAt: "2026-11-02 09:00:00", linked: false },
    ];
    const html = freshnessHtml(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-02 09:00:00", stale } })));

    expect(html.match(/data-testid="cash-stale"/g)).to.have.length(2);
    expect(html).to.include("&lt;i&gt;A&lt;/i&gt;");
  });

  it("shows nothing for a month it does not describe (no freshness data)", function () {
    expect(generateCashTiles(cashStatus())).not.to.include("cash-freshness");
  });

  it("changes no tile's number", function () {
    const cards = (html) => html.match(/class="[^"]*cash-tile-money[^"]*"[^>]*>[^<]*</g);
    const stale = { accountName: "Checking", kind: "old", lastDataAt: "2026-11-15 09:00:00", linked: true };

    expect(cards(generateCashTiles(cashStatus()))).to.have.length.greaterThan(2);
    expect(cards(generateCashTiles(cashStatus({ freshness: { asOf: "2026-11-15 09:00:00", stale: [stale] } })))).to.deep.equal(
      cards(generateCashTiles(cashStatus())),
    );
  });
});
