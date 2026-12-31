// The sidebar's Loans line (#2469): a loan leaves the Credit total, gets its own line, and a statement-kept loan isn't "never imported".
const { expect } = require("chai");
const { buildAccountSummary } = require("../dist/utils/accountSummary");
const { renderAccountSummaryPanel } = require("../dist/views/components/AccountSummaryPanel");

const TODAY = new Date("2026-12-16T12:00:00");

const card = { id: 1, name: "Visa", account_type: "credit", transaction_count: 4, total_balance: -400 };
const mortgage = {
  id: 2,
  name: "Mortgage",
  account_type: "credit",
  transaction_count: 0,
  total_balance: 0,
  calculated_balance: -150000,
  latest_statement_date: "2026-11-30",
};
const neverImported = (account) => ({
  account_id: account.id,
  account_name: account.name,
  account_type: account.account_type,
  last_transaction_date: null,
  last_imported_date: null,
  source: null,
});

describe("Sidebar Loans line (#2469)", () => {
  const summary = buildAccountSummary([card, mortgage], [neverImported(card), neverImported(mortgage)], TODAY, { loanIds: new Set([2]) });

  it("lists loans in their own group, out of the Cards total", () => {
    expect(summary.groups.map((g) => g.type)).to.deep.equal(["cash", "credit", "loan"]);
    expect(summary.groups.find((g) => g.type === "credit").total).to.equal(-400);
    expect(summary.groups.find((g) => g.type === "loan").total).to.equal(-150000);
  });

  it("doesn't flag a loan its statements keep as never imported; a card still is", () => {
    expect(summary.groups.find((g) => g.type === "loan").accounts[0].attention).to.equal(null);
    expect(summary.groups.find((g) => g.type === "credit").accounts[0].attention.reason).to.equal("never");
  });

  it("leaves the Loans group out when the household has no loan", () => {
    expect(buildAccountSummary([card], [], TODAY).groups.map((g) => g.type)).to.deep.equal(["cash", "credit"]);
  });

  it("labels the sidebar line Loans", () => {
    const html = renderAccountSummaryPanel(summary, { today: "2026-12-16" });
    expect(html).to.include('data-testid="account-summary-group-loan"');
    expect(html).to.match(/account-summary-label nav-label">Loans</);
  });
});
