const { expect } = require("chai");
const { staleAccount } = require("../dist/utils/accountStaleness");

describe("account staleness: one rule for every staleness flag (#1408)", () => {
  const today = new Date(2026, 10, 10, 12, 0, 0);
  const quiet = {
    account_id: 1,
    account_name: "Rainy Day Savings",
    account_type: "savings",
    last_transaction_date: "2026-10-20",
    last_imported_date: "2026-11-10 08:00:00",
    last_synced_at: null,
    source: null,
    sync_status: null,
  };

  it("a quiet account imported today is not stale", () => {
    expect(staleAccount(quiet, today)).to.equal(null);
  });

  it("a quiet account synced today is not stale though the import is old", () => {
    const synced = { ...quiet, last_imported_date: "2026-10-01 08:00:00", last_synced_at: "2026-11-10 09:00:00" };
    expect(staleAccount(synced, today)).to.equal(null);
  });

  it("an account not pulled for over a week is stale", () => {
    const old = { ...quiet, last_imported_date: "2026-10-20 08:00:00" };
    expect(staleAccount(old, today).reason).to.equal("old");
  });
});
