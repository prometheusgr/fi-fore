// Years: what the projection assumes for cards and each loan, in plain words (#1892).

const { expect } = require("chai");
const { renderYearsDebt, describeLoan } = require("../../dist/views/components/YearsDebt");
const { findVoiceBreaches } = require("../../dist/utils/voiceGuard");

const path = (overrides = {}) => ({
  accountId: 3,
  name: "Car loan",
  balance: -24000,
  annualRate: 4.5,
  payment: { label: "Car payment", monthly: 500 },
  missing: [],
  yearEnd: [-23500, -18000, -12000],
  cashBack: [0, 0, 0],
  paidOffMonth: null,
  growing: false,
  ...overrides,
});

const projection = (overrides = {}) => ({ years: [2026, 2027, 2028], cardBalance: -500, loans: [], ...overrides });

const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

describe("YearsDebt (#1892)", () => {
  it("states the card assumption with the balance it holds", () => {
    const html = renderYearsDebt(projection());

    expect(html).to.include('data-testid="years-card-assumption"');
    expect(text(html)).to.include("Cards: paid in full each month; balance held at $500.");
  });

  it("says a card in credit is held in credit", () => {
    expect(text(renderYearsDebt(projection({ cardBalance: 40 })))).to.include("balance held at $40 in credit.");
  });

  it("names a loan's payment, rate and payoff month", () => {
    const line = describeLoan(path({ paidOffMonth: "2030-11" }), 2028);

    expect(text(line)).to.equal("Car loan: $24,000 owed, paid by Car payment at $500 a month and 4.5% a year; paid off by Nov 2030.");
  });

  it("says what is still owed in the last year when it outlasts the horizon", () => {
    expect(text(describeLoan(path(), 2028))).to.include("; $12,000 owed at the end of 2028.");
  });

  it("says when the payment is less than the interest", () => {
    expect(text(describeLoan(path({ growing: true }), 2028))).to.include("The payment is less than the interest, so what is owed grows.");
  });

  it("names what is missing and links the loan's payoff on its own page instead of guessing (#2470, #2472)", () => {
    const rate = describeLoan(path({ annualRate: null, missing: ["rate"], yearEnd: [-24000, -24000, -24000] }), 2028);
    const both = describeLoan(path({ annualRate: null, payment: null, missing: ["rate", "payment"] }), 2028);

    expect(text(rate)).to.equal("Car loan: held at $24,000 owed. Add its interest rate on its account page to project it.");
    expect(text(both)).to.include("Add its interest rate and planned payment on its account page to project it.");
    expect(rate).to.include(`hx-get="/api/accounts/${path().accountId}#account-loan"`);
  });

  it("says an overpaid loan owes nothing", () => {
    expect(text(describeLoan(path({ balance: 40, yearEnd: [40, 40, 40] }), 2028))).to.equal("Car loan: nothing owed.");
  });

  it("lists each loan after the card line, and none when there are no loans", () => {
    const html = renderYearsDebt(projection({ loans: [path(), path({ accountId: 4, name: "Mortgage" })] }));

    expect(html.match(/data-testid="years-loan"/g)).to.have.length(2);
    expect(renderYearsDebt(projection())).to.not.include('data-testid="years-loan"');
  });

  it("escapes names the household typed", () => {
    expect(describeLoan(path({ name: "<b>Loan</b>" }), 2028)).to.include("&lt;b&gt;Loan&lt;/b&gt;");
  });

  it("keeps to the voice guide", () => {
    const html = renderYearsDebt(projection({ loans: [path({ growing: true }), path({ missing: ["payment"], payment: null })] }));
    expect(findVoiceBreaches(text(html))).to.deep.equal([]);
  });
});
