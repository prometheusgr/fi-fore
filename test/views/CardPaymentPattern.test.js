const { expect } = require("chai");
const {
  describeCardPaymentPattern,
  renderCardPaymentPattern,
  ordinalDay,
  describeStatementCycle,
} = require("../../dist/views/components/CardPaymentPattern");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");

const inferred = {
  status: "monthly-day",
  cardAccountId: 7,
  cardName: "Visa",
  paymentDay: 25,
  earliestDay: 24,
  latestDay: 26,
  sourceAccountId: 1,
  sourceAccountName: "Checking",
  paymentCount: 6,
  lastPaymentDate: "2026-10-25",
};
const interval = {
  status: "interval",
  cardAccountId: 10,
  cardName: "Discover",
  intervalDays: 14,
  sourceAccountId: 1,
  sourceAccountName: "Checking",
  paymentCount: 9,
  lastPaymentDate: "2026-11-19",
  nextPaymentDate: "2026-12-03",
};
const irregular = {
  status: "irregular",
  cardAccountId: 11,
  cardName: "Store Card",
  sourceAccountId: 1,
  sourceAccountName: "Checking",
  paymentCount: 7,
  lastPaymentDate: "2026-11-02",
};
const insufficient = { status: "insufficient", cardAccountId: 8, cardName: "Amex", paymentCount: 1 };

describe("Card payment pattern line (#1864)", () => {
  it("names day, spread, source and how many payments it read", () => {
    expect(describeCardPaymentPattern(inferred)).to.equal(
      "Usually paid around the 25th (24th to 26th) from Checking (from 6 payments)",
    );
  });

  it("drops the spread when every payment landed on the same day", () => {
    expect(describeCardPaymentPattern({ ...inferred, earliestDay: 25, latestDay: 25 })).to.equal(
      "Usually paid on the 25th from Checking (from 6 payments)",
    );
  });

  it("leaves out the source when no payment named one", () => {
    expect(describeCardPaymentPattern({ ...inferred, sourceAccountId: null, sourceAccountName: null })).to.equal(
      "Usually paid around the 25th (24th to 26th) (from 6 payments)",
    );
  });

  it("says there is not enough history instead of guessing", () => {
    expect(describeCardPaymentPattern(insufficient)).to.equal("Not enough payment history yet");
  });

  it("says when a card was last paid once its habit has stopped (#1920)", () => {
    const stale = { status: "stale", cardAccountId: 12, cardName: "Old Card", sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 9, lastPaymentDate: "2026-05-17" };

    expect(describeCardPaymentPattern(stale)).to.equal("No payment since May 17");
  });

  it("names the interval, the source and the next expected payment for an every-N-days habit (#1877)", () => {
    expect(describeCardPaymentPattern(interval)).to.equal(
      "Usually paid every 14 days from Checking, next around Dec 3 (from 9 payments)",
    );
    expect(describeCardPaymentPattern({ ...interval, sourceAccountId: null, sourceAccountName: null })).to.equal(
      "Usually paid every 14 days, next around Dec 3 (from 9 payments)",
    );
  });

  it("says there is no steady payment day when payments scatter, instead of making one up (#1877)", () => {
    expect(describeCardPaymentPattern(irregular)).to.equal("No steady payment day (from 7 payments)");
  });

  it("writes English ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinalDay)).to.deep.equal([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st",
    ]);
  });

  it("escapes the account name", () => {
    const html = renderCardPaymentPattern({ ...inferred, sourceAccountName: "<b>Joint</b>" });
    expect(html).to.include("&lt;b&gt;Joint&lt;/b&gt;");
    expect(html).to.include('data-testid="card-payment-pattern-7"');
  });

  it("leaves the habit line to the card's own page; an Accounts card row states its next payment (#2469, #2471)", () => {
    const accounts = [
      { id: 1, name: "Checking", account_type: "cash", transaction_count: 3, current_balance: 0 },
      { id: 7, name: "Visa", account_type: "credit", transaction_count: 3, current_balance: 0 },
    ];
    const html = generateAccountsView({ accounts });

    expect(html).not.to.include("card-payment-pattern-");
    expect(html).to.match(/<span data-testid="account-next-payment-7"/);
    expect(html).not.to.include('data-testid="account-next-payment-1"');
  });
});

describe("Statement cycle line on the card's page (#1866, #2471)", () => {
  const payment = (overrides = {}) => ({
    cardAccountId: 7,
    cardName: "Visa",
    sourceAccountId: 1,
    sourceAccountName: "Checking",
    month: "2026-11",
    date: "2026-11-25",
    amount: 980,
    ...overrides,
  });
  const cycle = { closeDay: 2, start: "2026-10-03", end: "2026-11-02" };

  it("states the close day and the cycle the next payment covers", () => {
    expect(describeStatementCycle(inferred, payment({ statementCycle: cycle }))).to.equal(
      "Statement closes around the 2nd; the next payment covers Oct 3 to Nov 2",
    );
  });

  it("says the next payment is an estimate when no close day fits", () => {
    expect(describeStatementCycle(inferred, payment({ amount: 750 }))).to.equal(
      "Statement close day not known yet, so the next payment is estimated from the balance and the card plan",
    );
  });

  it("names what the last statement left when the next payment also clears it", () => {
    expect(describeStatementCycle(inferred, payment({ amount: 1200, statementCycle: { ...cycle, carried: 300 } }))).to.equal(
      "Statement closes around the 2nd; the next payment covers Oct 3 to Nov 2 and $300.00 left from the statement before",
    );
  });

  it("names the years of a cycle outside this year", () => {
    const later = payment({ date: "2031-01-25", statementCycle: { closeDay: 2, start: "2030-12-03", end: "2031-01-02" } });

    expect(describeStatementCycle(inferred, later)).to.equal(
      "Statement closes around the 2nd; the next payment covers Dec 3, 2030 to Jan 2, 2031",
    );
  });

  it("says nothing for a card paid every N days, or with no projected payment", () => {
    expect(describeStatementCycle(interval, payment({ cardAccountId: 10 }))).to.equal("");
    expect(describeStatementCycle(inferred, undefined)).to.equal("");
  });
});

describe("card paid in small steps (#2730)", () => {
  const smallSteps = { status: "small-steps", cardAccountId: 7, cardName: "Visa", paymentCount: 4, monthlyAmount: 1234.5, lastPaymentDate: "2026-10-13" };

  it("says about how much a month and when it was last paid", () => {
    expect(describeCardPaymentPattern(smallSteps)).to.equal("Paid in small steps, about $1,234.50 a month, last on Oct 13 (from 4 payments)");
  });

  it("renders it as the card's muted pattern line", () => {
    expect(renderCardPaymentPattern(smallSteps)).to.contain('data-testid="card-payment-pattern-7"').and.contain("Paid in small steps");
  });
});
