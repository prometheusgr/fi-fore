// Accounts (#2469): the answer card, groups by kind with a Loans group, each row's state tag and facts, Show and search.

const { expect } = require("chai");
const { buildAccountsPage } = require("../dist/services/accountsPage");

const TODAY = "2026-12-16";

const checking = { id: 1, name: "Everyday Checking", account_type: "cash", transaction_count: 32, total_balance: 8722.25 };
const savings = {
  id: 2,
  name: "Rainy Day Savings",
  account_type: "cash",
  transaction_count: 3,
  calculated_balance: 8412.25,
  latest_statement_date: "2026-11-30",
  latest_statement_balance: 8408.4,
  balance_discrepancy: 0,
};
const card = {
  id: 3,
  name: "Rewards Card",
  account_type: "credit",
  transaction_count: 59,
  calculated_balance: -1418.01,
  latest_statement_date: "2026-12-02",
  latest_statement_balance: -1031.62,
  balance_discrepancy: 402.15,
};
const loan = {
  id: 4,
  name: "Home Loan",
  account_type: "credit",
  transaction_count: 0,
  calculated_balance: -248412.37,
  latest_statement_date: "2026-11-30",
  latest_statement_balance: -248412.37,
  balance_discrepancy: 0,
  loan: { account_id: 4, annual_rate: 6.25, payment_forecast_id: 9 },
};
const brokerage = { id: 5, name: "Brokerage", account_type: "investment", transaction_count: 3, total_balance: 23718.46 };
const oldChecking = { id: 6, name: "Old Checking", account_type: "cash", transaction_count: 12, total_balance: 0, closed_on: "2026-03-03" };

const bankGap = {
  status: "bank_higher",
  difference: 28.5,
  bankBalance: 8750.75,
  isCredit: false,
  balanceDate: TODAY,
  staleDays: null,
  startingBalance: null,
};
const loanInput = {
  accountId: 4,
  name: "Home Loan",
  balance: -248412.37,
  annualRate: 6.25,
  payment: { label: "Home Mortgage", monthly: 1650 },
  paymentForecastId: 9,
};
const nextPayment = {
  cardAccountId: 3,
  cardName: "Rewards Card",
  sourceAccountId: 1,
  sourceAccountName: "Everyday Checking",
  month: "2026-12",
  date: "2026-12-25",
  amount: 1272.52,
};

function build(overrides = {}) {
  return buildAccountsPage({
    accounts: [checking, savings, card, loan, brokerage, oldChecking],
    balanceChecks: { 1: bankGap },
    historyRanges: { 1: { earliest: "2026-09-01", latest: "2026-12-15" } },
    cardPaymentPatterns: [],
    nextCardPayments: [nextPayment],
    loans: [loanInput],
    show: "all",
    q: "",
    today: TODAY,
    ...overrides,
  });
}

const rowOf = (page, id) => [...page.groups.flatMap((g) => g.rows), ...page.closed].find((r) => r.id === id);

describe("buildAccountsPage (#2469)", () => {
  describe("the answer", () => {
    const { answer } = build();

    it("owns cash and investment, owes cards and loans, nets them; closed accounts count nowhere", () => {
      expect(answer.own).to.be.closeTo(8722.25 + 8412.25 + 23718.46, 0.001);
      expect(answer.owe).to.be.closeTo(1418.01 + 248412.37, 0.001);
      expect(answer.netWorth).to.be.closeTo(answer.own - answer.owe, 0.001);
    });

    it("gives four facts in order: cash, investment, cards with the next payment, loans with the payoff", () => {
      expect(answer.facts.map((f) => f.kind)).to.deep.equal(["cash", "investment", "cards", "loans"]);
      const [cash, investment, cards, loans] = answer.facts;
      expect(cash.note).to.equal("2 accounts");
      expect(investment.note).to.equal("1 account");
      expect(cards.total).to.be.closeTo(-1418.01, 0.001);
      expect(cards.note).to.equal("About $1,272.52 around Dec 25 from Everyday Checking");
      expect(loans.total).to.be.closeTo(-248412.37, 0.001);
      expect(loans.note).to.match(/^Paid off around [A-Z][a-z]{2} 20\d\d$/);
    });

    it("says what a loan lacks for a payoff date", () => {
      const facts = build({ loans: [{ ...loanInput, payment: null }] }).answer.facts;
      expect(facts[3].note).to.equal("Add its payment for a payoff date");
    });

    it("says no card payment is expected when none is projected", () => {
      expect(build({ nextCardPayments: [] }).answer.facts[2].note).to.equal("No payment expected yet");
    });
  });

  describe("groups", () => {
    const page = build();

    it("groups open accounts Cash, Cards, Loans, Investment, each with its total; a loan leaves the Cards total", () => {
      expect(page.groups.map((g) => [g.kind, g.rows.map((r) => r.id)])).to.deep.equal([
        ["cash", [1, 2]],
        ["cards", [3]],
        ["loans", [4]],
        ["investment", [5]],
      ]);
      expect(page.groups[1].total).to.be.closeTo(-1418.01, 0.001);
      expect(page.groups[2].total).to.be.closeTo(-248412.37, 0.001);
    });

    it("keeps closed accounts apart, with the day they closed", () => {
      expect(page.closed.map((r) => r.id)).to.deep.equal([6]);
      expect(page.closed[0].closedOn).to.equal("2026-03-03");
    });

    it("leaves out a kind with no accounts", () => {
      expect(build({ accounts: [checking] }).groups.map((g) => g.kind)).to.deep.equal(["cash"]);
    });
  });

  describe("a row's state and facts", () => {
    const page = build();

    it("names a bank gap in words, with both figures, and asks to check the rows", () => {
      const row = rowOf(page, 1);
      expect(row.tag).to.deep.equal({ text: "Bank says $8,750.75 · $28.50 more", tone: "attention" });
      expect(row.check).to.deep.equal({ kind: "transactions", href: "/api/transactions?accountId=1" });
    });

    it("words a card's bank gap in what is owed, not as a signed balance (#2541)", () => {
      const owedCard = { ...card, balance_discrepancy: 0 };
      const lower = { ...bankGap, status: "bank_lower", difference: 40, bankBalance: -240, isCredit: true };
      const higher = { ...bankGap, status: "bank_higher", difference: 120, bankBalance: -80, isCredit: true };
      expect(rowOf(build({ accounts: [owedCard], balanceChecks: { 3: lower } }), 3).tag).to.deep.equal({ text: "Bank says you owe $240.00 · $40.00 more", tone: "attention" });
      expect(rowOf(build({ accounts: [owedCard], balanceChecks: { 3: higher } }), 3).tag).to.deep.equal({ text: "Bank says you owe $80.00 · $120.00 less", tone: "attention" });
    });

    it("names a statement gap and shows both figures behind it as text", () => {
      const row = rowOf(page, 3);
      expect(row.tag).to.deep.equal({ text: "Off by $402.15 vs the Dec 2 statement", tone: "attention" });
      expect(row.facts.map((f) => f.text)).to.include("Statement -$1,031.62 · the one before plus transactions since -$629.47");
      expect(row.check).to.deep.equal({ kind: "statements" });
    });

    it("never shows Check without the tag that explains it", () => {
      const row = rowOf(build({ accounts: [{ ...card, calculated_balance: null }] }), 3);
      expect(row.check).to.deep.equal({ kind: "statements" });
      expect(row.tag.text).to.equal("Off by $402.15 vs the Dec 2 statement");
    });

    it("says a statement-kept balance matches, a loan's comes from its statement, and asks nothing", () => {
      expect(rowOf(page, 2).tag).to.deep.equal({ text: "Matches the Nov 30 statement", tone: "good" });
      expect(rowOf(page, 2).check).to.equal(null);
      expect(rowOf(page, 4).tag).to.deep.equal({ text: "From the Nov 30 statement", tone: "info" });
    });

    it("leaves a quiet account without a tag", () => {
      expect(rowOf(page, 5).tag).to.equal(null);
    });

    it("links each account's transactions, counted", () => {
      expect(rowOf(page, 1).facts[0]).to.deep.include({ text: "32 transactions", href: "/api/transactions?accountId=1" });
      expect(rowOf(page, 4).facts[0]).to.deep.include({ text: "No transactions yet" });
    });

    it("says each kind's own fact: history, the card's next payment, the loan's terms", () => {
      expect(rowOf(page, 1).facts[1].text).to.equal("Sep 2026 → today");
      expect(rowOf(page, 3).facts.map((f) => f.text)).to.have.lengthOf(2);
      expect(rowOf(build({ accounts: [{ ...card, balance_discrepancy: 0 }] }), 3).facts[1]).to.deep.include({
        text: "Next payment about $1,272.52 around Dec 25 from Everyday Checking",
      });
      expect(rowOf(build({ accounts: [{ ...card, balance_discrepancy: 0 }] }), 3).facts[1]).not.to.have.property("href");
      expect(rowOf(page, 4).facts[1].text).to.match(/^6\.25% · Home Mortgage \$1,650\.00 a month · paid off around [A-Z][a-z]{2} 20\d\d$/);
    });

    it("blocks Delete while an account has transactions", () => {
      expect(rowOf(page, 1).deleteBlocked).to.equal("It has transactions. Close it instead.");
      expect(rowOf(page, 4).deleteBlocked).to.equal(null);
    });
  });

  describe("a loan's figure after the payments since its statement (#2472)", () => {
    const paid = { loanPaidDates: { 9: "2026-11-03" } };
    const loanTag = (overrides) => rowOf(build({ ...paid, ...overrides }), 4).tag;

    it("tags the row with what is owed after the planned payment, from the loan's rate", () => {
      expect(loanTag()).to.deep.equal({ text: "Nov 30 statement · about $248,056 after Dec 3", tone: "info" });
    });

    it("counts every payment since an older statement, naming the last", () => {
      const older = { ...loan, latest_statement_date: "2026-10-31", calculated_balance: -248768, latest_statement_balance: -248768 };
      expect(loanTag({ accounts: [older], loans: [{ ...loanInput, balance: -248768 }] }).text).to.equal("Oct 31 statement · about $248,057 after Dec 3");
    });

    it("lets a newer statement replace it", () => {
      const newer = { ...loan, latest_statement_date: "2026-12-05", calculated_balance: -248056.18, latest_statement_balance: -248056.18 };
      expect(loanTag({ accounts: [newer], loans: [{ ...loanInput, balance: -248056.18 }] })).to.deep.equal({ text: "From the Dec 5 statement", tone: "info" });
    });

    it("waits for a payment day it has seen, and for the day to come", () => {
      expect(rowOf(build(), 4).tag.text).to.equal("From the Nov 30 statement");
      expect(loanTag({ loanPaidDates: { 9: "2026-11-20" } }).text).to.equal("From the Nov 30 statement");
    });

    it("leaves it to the loan's own rows, a bank's balance or missing terms", () => {
      expect(loanTag({ historyRanges: { 4: { earliest: "2026-01-01", latest: "2026-12-03" } } }).text).to.equal("From the Nov 30 statement");
      expect(loanTag({ balanceChecks: { 4: { ...bankGap, status: "matches", isCredit: true, bankBalance: -248412.37, difference: 0 } } }).text).to.equal("Matches the bank");
      expect(loanTag({ loans: [{ ...loanInput, annualRate: null }] }).text).to.equal("From the Nov 30 statement");
    });
  });

  describe("Show and search", () => {
    it("counts every Show on the searched accounts; All counts the rows All lists, Closed ones too", () => {
      expect(build().counts).to.deep.equal({ all: 6, "needs-look": 2, cash: 2, cards: 1, loans: 1, investment: 1, closed: 1 });
      expect(build({ q: "check" }).counts).to.deep.equal({ all: 2, "needs-look": 1, cash: 1, cards: 0, loans: 0, investment: 0, closed: 1 });
    });

    it("shows only the chosen kind", () => {
      const page = build({ show: "loans" });
      expect(page.groups.map((g) => g.kind)).to.deep.equal(["loans"]);
      expect(page.closed).to.deep.equal([]);
    });

    it("shows the accounts that need a look across kinds", () => {
      expect(build({ show: "needs-look" }).groups.flatMap((g) => g.rows.map((r) => r.id))).to.deep.equal([1, 3]);
    });

    it("shows closed accounts alone under Closed", () => {
      const page = build({ show: "closed" });
      expect(page.groups).to.deep.equal([]);
      expect(page.closed.map((r) => r.id)).to.deep.equal([6]);
    });

    it("matches a name case-insensitively", () => {
      expect(build({ q: "REWARDS" }).groups.flatMap((g) => g.rows.map((r) => r.id))).to.deep.equal([3]);
    });

    it("keeps the answer on every account whatever is shown", () => {
      expect(build({ show: "cash", q: "zzz" }).answer.netWorth).to.equal(build().answer.netWorth);
    });
  });
});
