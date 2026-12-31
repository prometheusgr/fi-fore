const { expect } = require("chai");
const { accountAttention, attentionLabel } = require("../dist/utils/accountAttention");
const { buildAccountSummary } = require("../dist/utils/accountSummary");

describe("accountAttention: which account needs you, and what to do (#1600)", () => {
  const today = new Date(2026, 10, 20, 12, 0, 0);
  const status = {
    account_id: 1,
    account_name: "Chase Checking",
    account_type: "cash",
    last_transaction_date: "2026-11-19",
    last_imported_date: "2026-11-20 08:00:00",
    last_synced_at: null,
    source: null,
    sync_status: null,
  };
  const cash = (overrides = {}) => ({ type: "cash", balance: 100, status: { ...status, ...overrides } });

  it("leaves a fresh account with a positive balance quiet", () => {
    expect(accountAttention(cash(), today)).to.equal(null);
  });

  it("flags a cash account with no data for more than 3 days, naming the days and Import (#1964)", () => {
    const attention = accountAttention(cash({ last_imported_date: "2026-11-08 08:00:00" }), today);
    expect(attention).to.include({ reason: "old", tone: "attention", word: "Not updated in 12 days" });
  });

  it("does not flag a cash account updated exactly 3 days ago (#1964)", () => {
    expect(accountAttention(cash({ last_imported_date: "2026-11-17 08:00:00" }), today)).to.equal(null);
    expect(accountAttention(cash({ last_imported_date: "2026-11-16 08:00:00" }), today)).to.include({ reason: "old" });
  });

  it("gives a credit or investment account a week (#1964)", () => {
    const aged = { type: "investment", balance: 100, status: { ...status, account_type: "investment", last_imported_date: "2026-11-13 08:00:00" } };

    expect(accountAttention(aged, today)).to.equal(null);
    expect(accountAttention({ ...aged, status: { ...aged.status, last_imported_date: "2026-11-12 08:00:00" } }, today)).to.include({ reason: "old" });
  });

  it("flags a never-imported account", () => {
    const attention = accountAttention(cash({ last_imported_date: null }), today);
    expect(attention).to.include({ reason: "never", tone: "attention", word: "Never imported" });
  });

  it("flags a stale synced account by its last sync", () => {
    const attention = accountAttention(cash({ last_imported_date: null, last_synced_at: "2026-11-01 08:00:00", source: "simplefin" }), today);
    expect(attention).to.include({ reason: "old" });
  });

  it("says below zero as a fact beside the word, so views never parse the word (#2382)", () => {
    expect(accountAttention({ ...cash({ last_imported_date: null }), balance: -20 }, today)).to.include({ reason: "never", belowZero: true });
    expect(accountAttention({ ...cash(), balance: -1 }, today)).to.include({ reason: "below-zero", belowZero: true });
    expect(accountAttention(cash({ last_imported_date: null }), today)).to.include({ belowZero: false });
  });

  it("leaves the action to accountUpdate(): the flag carries no action of its own (#2382)", () => {
    const attention = accountAttention(cash({ last_imported_date: null }), today);
    expect(attention).to.not.have.any.keys("actionLabel", "actionUrl");
  });

  it("flags a connection that needs reauthorization and sends it to Reconnect", () => {
    const attention = accountAttention(cash({ sync_status: "needs_reauth", source: "simplefin" }), today);
    expect(attention).to.include({ reason: "reauth", tone: "attention", word: "Needs a new SimpleFIN sign-in" });
  });

  it("flags a non-credit balance below zero in the danger tone", () => {
    const attention = accountAttention({ ...cash(), balance: -0.01 }, today);
    expect(attention).to.include({ reason: "below-zero", tone: "danger", word: "Below zero" });
    expect(accountAttention({ ...cash(), type: "investment", balance: -5 }, today).reason).to.equal("below-zero");
  });

  it("never flags a credit balance owed", () => {
    expect(accountAttention({ ...cash(), type: "credit", balance: -450 }, today)).to.equal(null);
  });

  it("puts stale data ahead of a below-zero balance, since the balance may be behind, and still says below zero", () => {
    const attention = accountAttention({ ...cash({ last_imported_date: null }), balance: -20 }, today);
    expect(attention).to.include({ reason: "never", tone: "attention", word: "Never imported · below zero" });
  });

  it("checks only the balance when no import status is known", () => {
    expect(accountAttention({ type: "cash", balance: 5 }, today)).to.equal(null);
    expect(accountAttention({ type: "cash", balance: -5 }, today).reason).to.equal("below-zero");
  });

  it("names the action, account and reason for a screen reader", () => {
    const attention = accountAttention(cash({ last_imported_date: "2026-11-08 08:00:00" }), today);
    expect(attentionLabel("Chase Checking", attention, "Import CSV")).to.equal("Import CSV Chase Checking: not updated in 12 days");
  });

  it("is attached to each account summary row", () => {
    const summary = buildAccountSummary(
      [
        { id: 1, name: "Chase Checking", account_type: "cash", total_balance: 100 },
        { id: 2, name: "Savings", account_type: "cash", total_balance: -3 },
      ],
      [{ ...status, last_imported_date: null }, { ...status, account_id: 2, account_name: "Savings" }],
      today,
    );
    const [stale, below] = summary.groups[0].accounts;
    expect(stale.attention.reason).to.equal("never");
    expect(below.attention.reason).to.equal("below-zero");
  });
});
