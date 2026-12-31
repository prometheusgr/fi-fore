const { expect } = require("chai");
const { renderAccountsView: generateAccountsView } = require("./helpers/accountsView");

describe("AccountsView statement tag (#2315, #2469)", () => {
  const account = (extra) => ({
    id: 1, name: "Checking", account_type: "cash", closed_on: null, transaction_count: 3,
    total_balance: 100, latest_statement_date: "2026-08-31", latest_statement_balance: 3800, calculated_balance: 3700,
    ...extra,
  });
  const view = (extra) => generateAccountsView({ accounts: [account(extra)], unlinkedAccounts: [] });

  it("shows the statement date as a short date, not the ISO day", () => {
    const html = view({ balance_discrepancy: 0 });
    expect(html).to.include("Matches the Aug 31 statement");
    expect(html).to.not.include(">2026-08-31<");
  });

  it("shows no warning when the statement agrees", () => {
    expect(view({ balance_discrepancy: 0 })).to.not.include("Off by");
  });

  it("names both compared figures on a real gap", () => {
    const html = view({ balance_discrepancy: 100 });
    expect(html).to.include("Off by");
    expect(html).to.include("$3,800.00");
    expect(html).to.include("$3,900.00");
  });
});
