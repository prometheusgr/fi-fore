// Loans empty state: a dashed card with "Add a loan" when no loans exist (#2703).

const { expect } = require("chai");
const { renderAccountsResults } = require("../dist/views/accounts/AccountsList");

function pageData(overrides = {}) {
  return {
    show: "all",
    q: "",
    today: "2026-12-23",
    hasAccounts: true,
    counts: { all: 2, "needs-look": 0, cash: 2, cards: 0, loans: 0, investment: 0, closed: 0 },
    groups: [
      { kind: "cash", label: "Cash", total: 12000, rows: [{ id: 1, name: "Checking", kind: "cash", balance: 12000, facts: [], tag: null, closedOn: null, transactionCount: 10, check: null, deleteBlocked: null, edit: { id: 1, name: "Checking", account_type: "cash" } }] },
    ],
    closed: [],
    answer: { own: 12000, money: 12000, owned: 0, owe: 0, netWorth: 12000, facts: [] },
    owned: { items: [], hasAccounts: true, rateDefaults: {} },
    ...overrides,
  };
}

describe("Loans empty state (#2703)", () => {
  it("shows a dashed Loans card with an Add a loan action when no loan accounts exist", () => {
    const html = renderAccountsResults(pageData());
    expect(html).to.include('data-testid="loans-empty-state"');
    expect(html).to.include("Add a loan");
  });

  it("hides the empty state when a loans group exists", () => {
    const data = pageData({
      groups: [
        { kind: "cash", label: "Cash", total: 12000, rows: [{ id: 1, name: "Checking", kind: "cash", balance: 12000, facts: [], tag: null, closedOn: null, transactionCount: 10, check: null, deleteBlocked: null, edit: { id: 1, name: "Checking", account_type: "cash" } }] },
        { kind: "loans", label: "Loans", total: -200000, rows: [{ id: 2, name: "Mortgage", kind: "loans", balance: -200000, facts: [], tag: null, closedOn: null, transactionCount: 0, check: null, deleteBlocked: null, edit: { id: 2, name: "Mortgage", account_type: "credit", loan: { annual_rate: 6.5, payment_forecast_id: null } } }] },
      ],
    });
    const html = renderAccountsResults(data);
    expect(html).to.not.include('data-testid="loans-empty-state"');
  });

  it("hides the empty state when no accounts exist at all", () => {
    const html = renderAccountsResults(pageData({ hasAccounts: false, groups: [] }));
    expect(html).to.not.include('data-testid="loans-empty-state"');
  });

  it("hides the empty state when filtered to a different kind", () => {
    const html = renderAccountsResults(pageData({ show: "cash" }));
    expect(html).to.not.include('data-testid="loans-empty-state"');
  });

  it("shows the empty state when filtered to loans", () => {
    const html = renderAccountsResults(pageData({ show: "loans" }));
    expect(html).to.include('data-testid="loans-empty-state"');
  });

  it("opens the Create Account dialog with Loan pre-selected", () => {
    const html = renderAccountsResults(pageData());
    expect(html).to.match(/data-testid="loans-empty-state"[^]*?data-action="add-loan"/);
  });
});
