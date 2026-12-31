// How current Cash Status figure is: the newest pull, and the cash accounts that fell behind (#1885).
const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { cashFreshness } = require("../dist/utils/cashFreshness");
const { CASH_STALE_AFTER_DAYS } = require("../dist/utils/importFreshness");

const TODAY = new Date(2026, 10, 25, 12, 0, 0);

const accountStatus = (extra = {}) => ({
  account_id: 1,
  account_name: "Checking",
  account_type: "cash",
  last_transaction_date: null,
  last_imported_date: null,
  last_synced_at: null,
  source: null,
  sync_status: null,
  last_error: null,
  ...extra,
});

describe("cashFreshness (#1885)", function () {
  it("names the stale threshold as 3 days", function () {
    expect(CASH_STALE_AFTER_DAYS).to.equal(3);
  });

  it("reads the one threshold Home's Needs you reads, defined in one place (#1964)", function () {
    const source = (file) => fs.readFileSync(path.join(__dirname, "..", "src", "utils", file), "utf8");
    const defines = /\bconst\s+\w*STALE_AFTER_DAYS\s*=/;

    for (const file of ["cashFreshness.ts", "accountStaleness.ts", "accountAttention.ts"]) expect(source(file), file).to.not.match(defines);
    expect(source("importFreshness.ts")).to.match(/CASH_STALE_AFTER_DAYS\s*=\s*3/);
  });

  it("is as of the newest pull and not stale when the sync was yesterday", function () {
    const result = cashFreshness([accountStatus({ source: "simplefin", last_synced_at: "2026-11-24 09:00:00" })], TODAY);

    expect(result).to.deep.equal({ asOf: "2026-11-24 09:00:00", stale: [] });
  });

  it("is not stale at exactly the threshold, a weekend without an import", function () {
    const result = cashFreshness([accountStatus({ last_imported_date: "2026-11-22 09:00:00" })], TODAY);

    expect(result.stale).to.deep.equal([]);
  });

  it("flags a linked account past the threshold and names it", function () {
    const result = cashFreshness([accountStatus({ source: "simplefin", last_synced_at: "2026-11-15 09:00:00" })], TODAY);

    expect(result.asOf).to.equal("2026-11-15 09:00:00");
    expect(result.stale).to.deep.equal([{ accountName: "Checking", kind: "old", lastDataAt: "2026-11-15 09:00:00", linked: true }]);
  });

  it("flags a CSV-only account as not linked", function () {
    const result = cashFreshness([accountStatus({ last_imported_date: "2026-11-01 09:00:00" })], TODAY);

    expect(result.stale[0]).to.include({ kind: "old", linked: false });
  });

  it("flags a login that needs a re-login, however recent the data", function () {
    const result = cashFreshness([accountStatus({ source: "simplefin", sync_status: "needs_reauth", last_synced_at: "2026-11-24 09:00:00" })], TODAY);

    expect(result.stale).to.deep.equal([{ accountName: "Checking", kind: "reauth", lastDataAt: "2026-11-24 09:00:00", linked: true }]);
  });

  it("flags a cash account that was never imported, with no as-of day", function () {
    const result = cashFreshness([accountStatus()], TODAY);

    expect(result).to.deep.equal({ asOf: null, stale: [{ accountName: "Checking", kind: "never", lastDataAt: null, linked: false }] });
  });

  it("takes the as-of day from the newest account and names only the ones behind", function () {
    const result = cashFreshness(
      [
        accountStatus({ account_id: 1, source: "simplefin", last_synced_at: "2026-11-25 06:00:00" }),
        accountStatus({ account_id: 2, account_name: "Savings", last_imported_date: "2026-11-10 09:00:00" }),
      ],
      TODAY,
    );

    expect(result.asOf).to.equal("2026-11-25 06:00:00");
    expect(result.stale.map((a) => a.accountName)).to.deep.equal(["Savings"]);
  });

  it("ignores accounts that are not cash", function () {
    const result = cashFreshness([accountStatus({ account_type: "credit", last_imported_date: "2026-10-01 09:00:00" })], TODAY);

    expect(result).to.deep.equal({ asOf: null, stale: [] });
  });
});
