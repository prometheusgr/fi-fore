// Years: a loan falls by its planned payment less monthly interest on what is owed (#1892).

const { expect } = require("chai");
const { amortize, projectLoan } = require("../dist/services/loanAmortization");

const hasCents = (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

describe("amortize (#1892)", () => {
  it("pays a zero-rate loan down by the payment alone", () => {
    const step = amortize({ owed: 1200, annualRate: 0, monthlyPayment: 100, months: 12 });
    expect(step).to.include({ owed: 0, interest: 0, paid: 1200, paidOffAfterMonths: 12, growing: false });
  });

  it("charges a month's interest on what is owed before the payment", () => {
    const step = amortize({ owed: 10000, annualRate: 6, monthlyPayment: 500, months: 1 });
    expect(step).to.include({ owed: 9550, interest: 50, paid: 500 });
  });

  it("matches a lender's 30-year schedule after the first year", () => {
    const step = amortize({ owed: 200000, annualRate: 6, monthlyPayment: 1199.1, months: 12 });
    // The textbook figure rounds the payment, not each month; cents rounding drifts a few cents.
    expect(step.owed).to.be.closeTo(197543.93, 0.1);
    expect(step.paid).to.equal(14389.2);
  });

  it("pays a 30-year loan off in its last month", () => {
    const step = amortize({ owed: 200000, annualRate: 6, monthlyPayment: 1199.1, months: 400 });
    expect(step.owed).to.equal(0);
    expect(step.paidOffAfterMonths).to.be.within(359, 361);
  });

  it("stops at zero when the balance is paid off mid-year, taking only what is owed", () => {
    const step = amortize({ owed: 250, annualRate: 0, monthlyPayment: 100, months: 12 });
    expect(step).to.include({ owed: 0, paid: 250, paidOffAfterMonths: 3 });
  });

  it("grows what is owed when the payment is below the interest, and says so", () => {
    const step = amortize({ owed: 10000, annualRate: 12, monthlyPayment: 50, months: 1 });
    expect(step).to.include({ owed: 10050, interest: 100, paid: 50, growing: true, paidOffAfterMonths: null });
  });

  it("compounds interest with no payment at all", () => {
    const step = amortize({ owed: 1000, annualRate: 12, monthlyPayment: 0, months: 2 });
    expect(step).to.include({ owed: 1020.1, interest: 20.1, paid: 0, growing: true });
  });

  it("leaves a paid-off or credit balance alone", () => {
    expect(amortize({ owed: 0, annualRate: 5, monthlyPayment: 100, months: 12 })).to.include({ owed: 0, paid: 0, interest: 0 });
    expect(amortize({ owed: -50, annualRate: 5, monthlyPayment: 100, months: 12 })).to.include({ owed: -50, paid: 0, interest: 0, growing: false });
  });

  it("rounds each month's interest and balance to cents", () => {
    const step = amortize({ owed: 333.33, annualRate: 5, monthlyPayment: 7, months: 7 });
    expect(hasCents(step.owed)).to.equal(true);
    expect(hasCents(step.interest)).to.equal(true);
    expect(amortize({ owed: 333.33, annualRate: 5, monthlyPayment: 7, months: 1 }).interest).to.equal(1.39);
  });
});

describe("projectLoan (#1892)", () => {
  const loan = (overrides = {}) => ({
    accountId: 1,
    name: "Car loan",
    balance: -1200,
    annualRate: 0,
    payment: { label: "Car payment", monthly: 100 },
    ...overrides,
  });

  it("carries the current year's remaining months, then twelve a year, as signed balances", () => {
    const path = projectLoan(loan({ balance: -3000 }), 2, "2026-10");
    expect(path.yearEnd).to.deep.equal([-2800, -1600, -400]);
    expect(path.missing).to.deep.equal([]);
  });

  it("returns the payment to cash once the loan is paid off, from the first projected year", () => {
    const path = projectLoan(loan({ balance: -1500 }), 2, "2026-10");
    expect(path.yearEnd).to.deep.equal([-1300, -100, 0]);
    expect(path.cashBack).to.deep.equal([0, 0, 1100]);
    expect(path.paidOffMonth).to.equal("2028-01");
  });

  it("names the month a loan is paid off inside the current year", () => {
    const path = projectLoan(loan({ balance: -150 }), 1, "2026-10");
    expect(path.paidOffMonth).to.equal("2026-12");
    expect(path.yearEnd).to.deep.equal([0, 0]);
    expect(path.cashBack).to.deep.equal([0, 1200]);
  });

  it("holds a loan with no rate at its balance and says the rate is missing", () => {
    const path = projectLoan(loan({ annualRate: null }), 2, "2026-10");
    expect(path.yearEnd).to.deep.equal([-1200, -1200, -1200]);
    expect(path.cashBack).to.deep.equal([0, 0, 0]);
    expect(path.missing).to.deep.equal(["rate"]);
  });

  it("holds a loan with no planned payment and says the payment is missing", () => {
    const path = projectLoan(loan({ payment: null, annualRate: null }), 1, "2026-10");
    expect(path.yearEnd).to.deep.equal([-1200, -1200]);
    expect(path.missing).to.deep.equal(["rate", "payment"]);
  });

  it("flags a payment below the interest", () => {
    const path = projectLoan(loan({ balance: -100000, annualRate: 12, payment: { label: "Loan", monthly: 500 } }), 1, "2026-06");
    expect(path.growing).to.equal(true);
    expect(path.yearEnd[1]).to.be.below(path.yearEnd[0]);
  });

  it("holds an overpaid loan's credit balance and takes no payment from it", () => {
    const path = projectLoan(loan({ balance: 40 }), 1, "2026-10");
    expect(path.yearEnd).to.deep.equal([40, 40]);
    expect(path.cashBack).to.deep.equal([0, 1200]);
    expect(path.paidOffMonth).to.equal(null);
  });
});

describe("loanMonths (#2149)", () => {
  const { loanMonths } = require("../dist/services/loanAmortization");
  const loan = { accountId: 3, name: "Car loan", balance: -10000, annualRate: 6, payment: { label: "Car", monthly: 500 } };
  const principal = (steps) => steps.map((step) => step.principal);

  it("is each month's payment less that month's interest on what is still owed", () => {
    expect(loanMonths(loan, 2)).to.deep.equal([{ principal: 450, kept: 0 }, { principal: 452.25, kept: 0 }]);
  });

  it("stops at what is owed once the loan is paid off and keeps the rest of the payment in cash", () => {
    const steps = loanMonths({ ...loan, balance: -700, annualRate: 0 }, 3);
    expect(principal(steps)).to.deep.equal([500, 200, 0]);
    expect(steps.map((step) => step.kept)).to.deep.equal([0, 300, 500]);
  });

  it("moves nothing without a rate or a payment", () => {
    expect(principal(loanMonths({ ...loan, annualRate: null }, 2))).to.deep.equal([0, 0]);
    expect(principal(loanMonths({ ...loan, payment: null }, 2))).to.deep.equal([0, 0]);
  });
});
