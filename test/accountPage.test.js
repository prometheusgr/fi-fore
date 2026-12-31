// An account's own page (#2470): the reading, four facts, its statements and its history range.

const { expect } = require("chai");
const { buildAccountPage } = require("../dist/services/accountPage");

const TODAY = "2026-12-16";

const checking = { id: 1, name: "Everyday Checking", account_type: "cash", transaction_count: 32, total_balance: 8722.25 };
const savings = {
  id: 2,
  name: "Rainy Day Savings",
  account_type: "cash",
  transaction_count: 3,
  calculated_balance: 8412.25,
  latest_statement_date: "2026-11-30",
  latest_statement_balance: 8412.25,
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
const spare = { id: 5, name: "Spare Savings", account_type: "cash", transaction_count: 0, total_balance: 0 };
const old = { id: 6, name: "Old Checking", account_type: "cash", transaction_count: 12, total_balance: 0, closed_on: "2026-03-03" };

const bankGap = { status: "bank_higher", difference: 28.5, bankBalance: 8750.75, isCredit: false, balanceDate: TODAY, staleDays: null, startingBalance: null };
const bankMatch = { ...bankGap, status: "matches", difference: 0, bankBalance: 8722.25 };
const loanInput = { accountId: 4, name: "Home Loan", balance: -248412.37, annualRate: 6.25, payment: { label: "Home Mortgage", monthly: 1650 }, paymentForecastId: 9 };
const nextPayment = { cardAccountId: 3, cardName: "Rewards Card", sourceAccountId: 1, sourceAccountName: "Everyday Checking", month: "2026-12", date: "2026-12-25", amount: 1272.52 };

const cardPattern = {
  cardAccountId: 3,
  cardName: "Rewards Card",
  status: "monthly-day",
  paymentDay: 25,
  earliestDay: 24,
  latestDay: 26,
  sourceAccountId: 1,
  sourceAccountName: "Everyday Checking",
  paymentCount: 6,
  lastPaymentDate: "2026-11-25",
};
const ahead = (month, amount) => ({ ...nextPayment, month, date: `${month}-25`, amount });
const cardInput = {
  months: [
    { month: "2026-09", spent: 1285.1, paid: 1483, charges: 20 },
    { month: "2026-11", spent: 1248, paid: 1076.45, charges: 19 },
    { month: "2026-12", spent: 510.47, paid: 0, charges: 8 },
  ],
  categories: [
    { name: "Restaurants", amount: 95.05, bucket: "Wants" },
    { name: "Groceries", amount: 236.04, bucket: "Needs" },
  ],
  pattern: cardPattern,
  paymentsAhead: [nextPayment, ahead("2027-01", 1100), ahead("2027-02", 1100), ahead("2027-03", 1100)],
  handPlanned: [],
};

const statements = [
  { id: 11, account_id: 3, statement_date: "2026-08-31", balance: -629.47 },
  { id: 12, account_id: 3, statement_date: "2026-12-02", balance: -1031.62, notes: "December" },
];

function build(accountId, overrides = {}) {
  return buildAccountPage({
    accountId,
    accounts: [checking, savings, card, loan, spare, old],
    balanceChecks: { 1: bankGap },
    historyRanges: { 1: { earliest: "2026-09-01", latest: "2026-12-15" }, 3: { earliest: "2025-06-03", latest: "2026-11-20" } },
    nextCardPayments: [nextPayment],
    loans: [loanInput],
    statements: accountId === 3 ? statements : [],
    card: accountId === 3 ? cardInput : undefined,
    today: TODAY,
    ...overrides,
  });
}

const factOf = (page, label) => page.facts.find((f) => f.label === label);

describe("buildAccountPage (#2470)", () => {
  it("finds nothing for an account that isn't there", () => {
    expect(build(99)).to.equal(null);
  });

  describe("the reading: what it holds or owes, and whether to trust the figure", () => {
    it("names a bank gap with both figures and asks to check the transactions", () => {
      const page = build(1);
      expect(page.reading).to.equal("Everyday Checking holds $8,722.25. The bank says $8,750.75, $28.50 more, so check the transactions behind it.");
      expect(page.row.check).to.deep.equal({ kind: "transactions", href: "/api/transactions?accountId=1" });
    });

    it("says the figure matches the bank", () => {
      expect(build(1, { balanceChecks: { 1: bankMatch } }).reading).to.equal("Everyday Checking holds $8,722.25. That matches the bank.");
    });

    it("names a statement gap on a card, owed in words", () => {
      expect(build(3).reading).to.equal(
        "You owe $1,418.01. The next payment, about $1,272.52, comes around Dec 25 from Everyday Checking. That's $402.15 off the Dec 2 statement, so check its statements.",
      );
    });

    it("says a matching statement backs it, and a loan's balance comes from its statement", () => {
      expect(build(2).reading).to.equal("Rainy Day Savings holds $8,412.25. That matches the Nov 30 statement.");
      expect(build(4).reading).to.equal("You owe $248,412.37 on Home Loan. That's from the Nov 30 statement.");
    });

    it("says nothing backs it yet", () => {
      expect(build(5).reading).to.equal("Spare Savings holds $0.00. No bank balance or statement backs it yet; add a statement to check it.");
    });

    it("says a closed account is out of today's figures", () => {
      expect(build(6).reading).to.match(/^Old Checking closed Mar 3, so it's not in today's cash or net worth\./);
    });
  });

  describe("four facts", () => {
    it("gives today's balance, the kind's own fact, the bank and the latest statement, in order", () => {
      expect(build(1).facts.map((f) => f.label)).to.deep.equal(["Holds today", "Latest transaction", "Bank", "Latest statement"]);
      expect(build(3).facts.map((f) => f.label)).to.deep.equal(["Owed today", "Spent in December", "Bank", "Latest statement"]);
      expect(build(4).facts.map((f) => f.label)).to.deep.equal(["Owed today", "Paid off", "Bank", "Latest statement"]);
    });

    it("counts the transactions behind today's balance", () => {
      expect(factOf(build(3), "Owed today")).to.deep.include({ value: "$1,418.01", note: "from 59 transactions" });
      expect(factOf(build(5), "Holds today")).to.deep.include({ value: "$0.00", note: "No transactions yet" });
    });

    it("says a card in credit is in credit, not owed below zero", () => {
      const inCredit = { ...card, calculated_balance: 50, latest_statement_balance: 20, balance_discrepancy: 0 };
      const page = build(3, { accounts: [inCredit] });
      expect(factOf(page, "In credit today")).to.deep.include({ value: "$50.00" });
      expect(factOf(page, "Latest statement")).to.deep.include({ value: "$20.00 in credit" });
    });

    it("writes a statement gap as text, both figures", () => {
      expect(factOf(build(3), "Latest statement")).to.deep.include({
        value: "$1,031.62 owed",
        note: "Dec 2 · the one before plus transactions since: $629.47 owed · off by $402.15",
        tone: "attention",
      });
      expect(factOf(build(2), "Latest statement")).to.deep.include({ value: "$8,412.25", note: "Nov 30 · matches" });
      expect(factOf(build(5), "Latest statement")).to.deep.include({ value: "None yet", note: "Add one to check the balance" });
    });

    it("words a card's bank gap as what is owed, not as a signed balance", () => {
      const cardGap = { ...bankGap, status: "bank_lower", difference: 40, bankBalance: -1458.01, isCredit: true };
      const page = build(3, { balanceChecks: { 3: cardGap } });
      expect(page.reading).to.equal(
        "You owe $1,418.01. The next payment, about $1,272.52, comes around Dec 25 from Everyday Checking. The bank says you owe $1,458.01, $40.00 more, so check the transactions behind it.",
      );
      expect(factOf(page, "Bank")).to.deep.include({ value: "$1,458.01 owed", note: "$40.00 more owed than here", tone: "attention" });
    });

    it("gives the bank's figure in words", () => {
      expect(factOf(build(1), "Bank")).to.deep.include({ value: "$8,750.75", note: "$28.50 more than here", tone: "attention" });
      expect(factOf(build(1, { balanceChecks: { 1: bankMatch } }), "Bank")).to.deep.include({ value: "$8,722.25", note: "Matches, as of Dec 16" });
      expect(factOf(build(5), "Bank")).to.deep.include({ value: "None", note: "No balance from a bank yet" });
    });

    it("gives the card's spending this month, the loan's payoff and a cash account's latest day", () => {
      expect(factOf(build(3), "Spent in December")).to.deep.include({ value: "$510.47", note: "so far, 8 charges" });
      expect(factOf(build(3, { card: { ...cardInput, months: [] } }), "Spent in December")).to.deep.include({ value: "$0.00", note: "No charges yet" });
      expect(factOf(build(4), "Paid off").value).to.match(/^[A-Z][a-z]{2} 20\d\d$/);
      expect(factOf(build(4), "Paid off").note).to.equal("6.25% · Home Mortgage $1,650.00 a month");
      expect(factOf(build(4, { loans: [{ ...loanInput, annualRate: null }] }), "Paid off")).to.deep.include({ value: "Not yet", note: "Add its rate for a payoff date" });
      expect(factOf(build(1), "Latest transaction")).to.deep.include({ value: "Dec 15", note: "" });
      expect(factOf(build(5), "Latest transaction")).to.deep.include({ value: "None yet", note: "" });
    });
  });

  describe("a loan's page that moves with each payment (#2472)", () => {
    const paid = { loanPaidDates: { 9: "2026-11-03" } };

    it("reads what is owed after the payment since the statement, split into interest and principal", () => {
      expect(build(4, paid).reading).to.equal(
        "You owe about $248,056 after the Dec 3 payment of $1,650 ($1,294 interest, $356 off the loan). The Nov 30 statement said $248,412.37.",
      );
    });

    it("counts each payment since an older statement", () => {
      const older = { ...loan, latest_statement_date: "2026-10-31", calculated_balance: -248768, latest_statement_balance: -248768 };
      expect(build(4, { ...paid, accounts: [older], loans: [{ ...loanInput, balance: -248768 }] }).reading).to.equal(
        "You owe about $248,057 after 2 payments of $1,650, the last on Dec 3 ($2,589 interest, $711 off the loan). The Oct 31 statement said $248,768.00.",
      );
    });

    it("gives today's owed fact as the same about figure, the statement's beside it", () => {
      expect(factOf(build(4, paid), "Owed today")).to.deep.include({ value: "About $248,056", note: "$248,412.37 on the Nov 30 statement" });
      expect(factOf(build(4), "Owed today")).to.deep.include({ value: "$248,412.37", note: "No transactions yet" });
    });

    it("reads the statement alone until a payment day is known", () => {
      expect(build(4).reading).to.equal("You owe $248,412.37 on Home Loan. That's from the Nov 30 statement.");
    });

    it("gives the payoff by year from Year's loan path, and when it ends", () => {
      const { loan: section } = build(4, paid);
      expect(section.payoff).to.equal("At 6.25% and $1,650 a month it's paid off around Aug 2051.");
      expect(section.termsMissing).to.equal(false);
      expect(section.years).to.have.lengthOf(26);
      expect(section.years[0]).to.deep.equal({ year: 2026, owed: 248412.37 });
      expect(section.years[5].owed).to.be.closeTo(223401, 1);
      expect(section.years[25]).to.deep.equal({ year: 2051, owed: 0 });
    });

    it("asks for the terms a payoff needs, and draws no years", () => {
      const { loan: section } = build(4, { loans: [{ ...loanInput, annualRate: null, payment: null }] });
      expect(section).to.deep.equal({ payoff: "Add its rate and payment for a payoff date.", years: [], termsMissing: true });
    });

    it("says when the payment never clears it", () => {
      const { loan: section } = build(4, { loans: [{ ...loanInput, payment: { label: "Home Mortgage", monthly: 1000 } }] });
      expect(section).to.deep.equal({ payoff: "At 6.25% and $1,000 a month it isn't paid off: the payment is less than the interest.", years: [], termsMissing: false });
    });

    it("says a loan that owes nothing is paid off, not short of its payment", () => {
      const clear = { ...loan, calculated_balance: 0, latest_statement_balance: 0 };
      const page = build(4, { accounts: [clear], loans: [{ ...loanInput, balance: 0 }] });
      expect(page.loan).to.deep.equal({ payoff: "Nothing is owed on it.", years: [], termsMissing: false });
      expect(factOf(page, "Paid off")).to.deep.include({ value: "Nothing owed" });
    });

    it("asks a new loan with nothing owed yet for its terms first", () => {
      const fresh = { ...loan, calculated_balance: 0, latest_statement_date: null, latest_statement_balance: null, loan: { ...loan.loan, annual_rate: null } };
      const page = build(4, { accounts: [fresh], loans: [{ ...loanInput, balance: 0, annualRate: null, payment: null }] });
      expect(page.loan).to.deep.equal({ payoff: "Add its rate and payment for a payoff date.", years: [], termsMissing: true });
      expect(factOf(page, "Paid off")).to.deep.include({ value: "Not yet", note: "Add its rate and payment for a payoff date" });
    });

    it("is only on an open loan's page", () => {
      expect(build(3).loan).to.equal(null);
      expect(build(4, { loans: [] }).loan).to.equal(null);
    });
  });

  describe("a card's page takes over Credit View (#2471)", () => {
    const quiet = { accounts: [{ ...card, balance_discrepancy: 0 }] };

    it("says the next payment once, in the row's wording, after what is owed", () => {
      expect(build(3, quiet).reading).to.equal(
        "You owe $1,418.01. The next payment, about $1,272.52, comes around Dec 25 from Everyday Checking. That matches the Dec 2 statement.",
      );
    });

    it("names a payment planned by hand as such, ahead of the inferred one it stands in for (#1925)", () => {
      const page = build(3, { ...quiet, nextCardPayments: [ahead("2027-01", 1100)], card: { ...cardInput, paymentsAhead: cardInput.paymentsAhead.slice(1), handPlanned: [{ month: "2026-12", amount: 1200 }] } });
      expect(page.reading).to.match(/^You owe \$1,418\.01\. The next payment, \$1,200\.00, is the one you planned by hand for December\./);
      expect(page.card.months.find((m) => m.month === "2026-12").planned).to.equal(1200);
      expect(page.card.next, "the statement cycle describes the guess, not the payment planned by hand").to.equal(null);
      expect(page.card.later.map((p) => p.month)).to.include("2027-01");
    });

    it("says a payment that is late, and when none is expected", () => {
      const late = { ...nextPayment, date: "2026-12-10", overdue: true };
      expect(build(3, { ...quiet, nextCardPayments: [late] }).reading).to.match(
        /^You owe \$1,418\.01\. The payment of about \$1,272\.52 was expected around Dec 10 from Everyday Checking; not seen yet\./,
      );
      expect(build(3, { ...quiet, nextCardPayments: [] }).reading).to.match(/^You owe \$1,418\.01\. No payment is expected yet\./);
    });

    it("charts spent and paid for three months back and this one, then the payments planned for two months on", () => {
      const months = build(3).card.months;
      expect(months.map((m) => m.label)).to.deep.equal(["Sep", "Oct", "Nov", "Dec", "Jan", "Feb"]);
      expect(months[0]).to.deep.include({ month: "2026-09", spent: 1285.1, paid: 1483, planned: 0, isNow: false });
      expect(months[1]).to.deep.include({ spent: 0, paid: 0, planned: 0 });
      expect(months[3]).to.deep.include({ month: "2026-12", spent: 510.47, paid: 0, planned: 1272.52, isNow: true });
      expect(months[4]).to.deep.include({ month: "2027-01", spent: 0, paid: 0, planned: 1100 });
    });

    it("lists this month's spending by category, largest first, each with its bucket", () => {
      const page = build(3);
      expect(page.card.monthWords).to.equal("December");
      expect(page.card.spent).to.equal(510.47);
      expect(page.card.categories.map((c) => [c.name, c.amount, c.bucket])).to.deep.equal([
        ["Groceries", 236.04, "Needs"],
        ["Restaurants", 95.05, "Wants"],
      ]);
    });

    it("plans this card's next payment, saved for this card so it covers only this one (#1908)", () => {
      expect(build(3).card.plan).to.deep.equal({ month: "2026-12", amount: 1272.52, notes: "Credit Card Payment, Rewards Card", cardAccountId: 3 });
      expect(build(3, { nextCardPayments: [] }).card.plan).to.deep.equal({ month: "2027-01", amount: null, notes: "Credit Card Payment, Rewards Card", cardAccountId: 3 });
    });

    it("keeps the habit and lists only the payments after the next one", () => {
      const page = build(3);
      expect(page.card.pattern).to.equal(cardPattern);
      expect(page.card.next).to.equal(nextPayment);
      expect(page.card.later.map((p) => p.month)).to.deep.equal(["2027-01", "2027-02", "2027-03"]);
    });

    it("is only on an open card's page", () => {
      expect(build(1).card).to.equal(null);
      expect(build(4).card).to.equal(null);
      expect(build(3, { accounts: [{ ...card, closed_on: "2026-11-01" }] }).card).to.equal(null);
    });
  });

  describe("statements", () => {
    it("lists them newest first, dates in words", () => {
      expect(build(3).statements).to.deep.equal([
        { id: 12, date: "2026-12-02", dateWords: "Dec 2", balance: -1031.62, notes: "December" },
        { id: 11, date: "2026-08-31", dateWords: "Aug 31", balance: -629.47, notes: "" },
      ]);
    });
  });

  describe("its place", () => {
    it("names its kind, history range and transactions link", () => {
      const page = build(3);
      expect(page.kindLabel).to.equal("Cards");
      expect(page.history).to.equal("Jun 2025 → Nov 2026");
      expect(build(1).history).to.equal("Sep 2026 → today");
      expect(build(5).history).to.equal(null);
      expect(page.transactionsHref).to.equal("/api/transactions?accountId=3");
    });
  });

  describe("its growth rate (#2580)", () => {
    const growthDefaults = { cash: 4, investment: 7 };
    const brokerage = { id: 7, name: "Brokerage", account_type: "investment", transaction_count: 3, total_balance: 50000, growth_rate: null };
    const grows = (accountId, accounts = {}) =>
      build(accountId, { growthDefaults, accounts: [{ ...checking, growth_rate: 0.1 }, savings, card, loan, spare, old, brokerage, ...(accounts.extra ?? [])] }).growth;

    it("says an account with no rate of its own grows at its kind's default, and says so", () => {
      expect(grows(2)).to.deep.equal({ rate: 4, isDefault: true, own: null, defaultRate: 4, words: "4% a year, the default", kindWords: "cash accounts" });
      expect(grows(7)).to.deep.include({ rate: 7, isDefault: true, words: "7% a year, the default", kindWords: "investment accounts" });
    });

    it("says an account's own rate as it is", () => {
      expect(grows(1)).to.deep.include({ rate: 0.1, isDefault: false, own: 0.1, defaultRate: 4, words: "0.1% a year" });
    });

    it("gives cards, loans and closed accounts none", () => {
      expect(grows(3)).to.equal(null);
      expect(grows(4)).to.equal(null);
      expect(grows(6)).to.equal(null);
    });
  });
});
