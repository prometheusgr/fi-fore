const { expect } = require("chai");
const { renderBalanceCheck } = require("../../dist/views/components/BalanceCheck");
const { generateLiveConnectionsContent } = require("../../dist/views/LiveConnectionsView");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

function check(overrides = {}) {
  return {
    status: "matches",
    difference: 0,
    bankBalance: 800,
    balanceDate: "2026-10-19",
    staleDays: null,
    startingBalance: null,
    ...overrides,
  };
}

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

describe("renderBalanceCheck (#748)", () => {
  it("renders nothing when the bank reported no balance", () => {
    expect(renderBalanceCheck(7, undefined)).to.equal("");
  });

  it("says Matches your bank for a match", () => {
    const html = renderBalanceCheck(7, check());
    expect(html).to.include('data-testid="balance-check-7"');
    expect(text(html)).to.equal("Matches your bank");
  });

  it("reports a bank balance below fi-fore's with the amount and a missing-or-double-counted hint", () => {
    const html = renderBalanceCheck(7, check({ status: "bank_lower", difference: 40 }));
    expect(text(html)).to.equal("Bank balance is $40.00 lower than fi-fore's — a transaction may be missing or double-counted");
  });

  it("reports a bank balance above fi-fore's with the amount and the same hint", () => {
    const html = renderBalanceCheck(7, check({ status: "bank_higher", difference: 120 }));
    expect(text(html)).to.equal("Bank balance is $120.00 higher than fi-fore's — a transaction may be missing or double-counted");
  });

  it("says a lower bank balance on a credit card is more owed", () => {
    const html = renderBalanceCheck(7, check({ status: "bank_lower", difference: 40, isCredit: true }));
    expect(text(html)).to.equal("Bank shows $40.00 more owed than fi-fore — a transaction may be missing or double-counted");
  });

  it("says a higher bank balance on a credit card is less owed", () => {
    const html = renderBalanceCheck(7, check({ status: "bank_higher", difference: 120, isCredit: true }));
    expect(text(html)).to.equal("Bank shows $120.00 less owed than fi-fore — a transaction may be missing or double-counted");
  });

  it("names the starting balance taken from the bank on a baseline", () => {
    const html = renderBalanceCheck(7, check({ status: "baseline", startingBalance: 1234.5 }));
    expect(text(html)).to.equal("Starting balance of $1,234.50 taken from your bank. Later syncs are checked against it.");
  });

  it("says how old a stale balance is, and does not read as a fresh confirmation when it matches", () => {
    const html = renderBalanceCheck(7, check({ staleDays: 3 }));
    expect(text(html)).to.equal("Bank balance as of 3 days ago matched fi-fore's");
    expect(text(html)).to.not.include("Matches your bank");
  });

  it("uses the singular for one day", () => {
    expect(text(renderBalanceCheck(7, check({ staleDays: 1 })))).to.include("as of 1 day ago");
  });

  it("adds the age after a stale mismatch", () => {
    const html = renderBalanceCheck(7, check({ status: "bank_higher", difference: 5, staleDays: 2 }));
    expect(text(html)).to.equal("Bank balance is $5.00 higher than fi-fore's — a transaction may be missing or double-counted. Bank balance as of 2 days ago.");
  });

  it("marks a mismatch as a warning and a match as neutral", () => {
    expect(renderBalanceCheck(7, check({ status: "bank_lower", difference: 1 }))).to.include("balance-check-warning");
    expect(renderBalanceCheck(7, check())).to.not.include("balance-check-warning");
  });
});

describe("balance check placement (#748)", () => {
  const connection = {
    id: 1,
    account_id: 7,
    provider: "simplefin",
    external_account_id: "ACT-1",
    sync_status: "connected",
    last_synced_at: "2026-10-19 12:00:00",
    last_attempted_at: "2026-10-19 12:00:00",
    last_error: null,
    account_name: "Everyday Checking",
    bank_name: null,
  };
  const account = { id: 7, name: "Everyday Checking", account_type: "cash", transaction_count: 1, total_balance: 100 };
  const lower = check({ status: "bank_lower", difference: 40 });

  it("appears on the Live Connections row", () => {
    const html = generateLiveConnectionsContent({ connected: true, connections: [connection], balanceChecks: { 7: lower } });
    expect(html).to.include('data-testid="balance-check-7"');
    expect(html).to.include("Bank balance is $40.00 lower than fi-fore&#39;s");
  });

  it("is absent from a Live Connections row with no check", () => {
    const html = generateLiveConnectionsContent({ connected: true, connections: [connection] });
    expect(html).to.not.include("balance-check-7");
  });

  it("shows on Accounts as the row's tag, with both figures and a Check (#2469)", () => {
    const html = generateAccountsView({ accounts: [account], balanceChecks: { 7: lower } });
    expect(html).to.match(/data-testid="account-tag-7"[^>]*>[^]*?Bank says \$800\.00 · \$40\.00 less/);
    expect(html).to.include('data-testid="account-check-7"');
  });

  it("puts no Check on an Accounts row whose bank matches", () => {
    const html = generateAccountsView({ accounts: [account], balanceChecks: { 7: check() } });
    expect(html).to.include("Matches the bank");
    expect(html).to.not.include("account-check-7");
  });
});
