// A growth rate per account (#2580): its own, else the household default for its kind; Year's money lands in one account per kind.

const { expect } = require("chai");
const { accountGrowthRate, growthDefaultsOf } = require("../dist/models/AccountGrowth");
const { buildLedger, growYear, startBalances, totalsOf } = require("../dist/services/accountGrowth");

const defaults = growthDefaultsOf({ savings_interest_rate: 4, investment_growth_rate: 7 });

describe("accountGrowthRate (#2580)", () => {
  it("takes the Savings interest default for a cash account with no rate of its own", () => {
    expect(accountGrowthRate({ account_type: "cash", growth_rate: null }, defaults)).to.deep.equal({ rate: 4, isDefault: true });
  });

  it("takes the Investments default for an investment account with no rate of its own", () => {
    expect(accountGrowthRate({ account_type: "investment" }, defaults)).to.deep.equal({ rate: 7, isDefault: true });
  });

  it("takes the account's own rate over the default, 0 too", () => {
    expect(accountGrowthRate({ account_type: "cash", growth_rate: 0.1 }, defaults)).to.deep.equal({ rate: 0.1, isDefault: false });
    expect(accountGrowthRate({ account_type: "cash", growth_rate: 0 }, defaults)).to.deep.equal({ rate: 0, isDefault: false });
  });

  it("gives cards and loans no growth rate: they keep their own interest", () => {
    expect(accountGrowthRate({ account_type: "credit", growth_rate: null }, defaults)).to.equal(null);
  });
});

describe("buildLedger (#2580)", () => {
  const checking = { id: 1, name: "Checking", account_type: "cash", growth_rate: 0.1, transaction_count: 80, total_balance: 3000 };
  const savings = { id: 2, name: "Savings", account_type: "cash", growth_rate: null, transaction_count: 3, total_balance: 20000 };
  const brokerage = { id: 3, name: "Brokerage", account_type: "investment", growth_rate: null, transaction_count: 12, total_balance: 50000 };
  const card = { id: 4, name: "Visa", account_type: "credit", transaction_count: 90, total_balance: -400 };
  const closed = { id: 5, name: "Old", account_type: "cash", transaction_count: 200, total_balance: 0, closed_on: "2026-01-01" };

  it("lists each open cash and investment account at its rate, cards and closed accounts left out", () => {
    const { ledger, today } = buildLedger([checking, savings, brokerage, card, closed], defaults);
    expect(ledger.accounts.map((a) => [a.accountId, a.rate, a.isDefault])).to.deep.equal([
      [1, 0.1, false],
      [2, 4, true],
      [3, 7, true],
    ]);
    expect(today).to.deep.equal([3000, 20000, 50000]);
  });

  it("lands the plan's money in the busiest account of each kind", () => {
    const { ledger } = buildLedger([savings, checking, brokerage], defaults);
    expect(ledger.accounts[ledger.cashLanding].accountId).to.equal(1);
    expect(ledger.accounts[ledger.investmentLanding].accountId).to.equal(3);
  });

  it("holds a kind's money at its default when no open account of that kind exists", () => {
    const { ledger, today } = buildLedger([checking], defaults);
    const holder = ledger.accounts[ledger.investmentLanding];
    expect(holder).to.include({ accountId: null, accountType: "investment", rate: 7, isDefault: true });
    expect(today[ledger.investmentLanding]).to.equal(0);
  });

  it("holds the plan's cash at the Savings default for a household with only investment accounts", () => {
    const { ledger, today } = buildLedger([brokerage], defaults);
    expect(ledger.accounts[ledger.cashLanding]).to.include({ accountId: null, accountType: "cash", rate: 4 });
    expect(ledger.accounts[ledger.investmentLanding].accountId).to.equal(3);
    expect(today).to.deep.equal([50000, 0]);
  });

  it("holds both kinds at their defaults with no accounts at all", () => {
    const { ledger } = buildLedger([], defaults);
    expect(ledger.accounts.map((a) => [a.accountType, a.rate])).to.deep.equal([["cash", 4], ["investment", 7]]);
  });

  it("starts the year end from today's balances, the plan's change to December in the landing accounts", () => {
    const { ledger, today } = buildLedger([checking, savings, brokerage], defaults);
    const start = startBalances(today, ledger, { cash: 24500, investment: 51000 });
    expect(start).to.deep.equal([4500, 20000, 51000]);
    expect(totalsOf(start, ledger)).to.deep.equal({ cash: 24500, investment: 51000 });
  });

  it("grows each account at its own rate, the totals the sum of the accounts", () => {
    const { ledger } = buildLedger([checking, savings, brokerage], defaults);
    const year = growYear([10000, 20000, 50000], ledger);
    [10, 800, 3500].forEach((growth, i) => expect(year.growth[i]).to.be.closeTo(growth, 1e-9));
    [10010, 20800, 53500].forEach((balance, i) => expect(year.balances[i]).to.be.closeTo(balance, 1e-9));
    expect(year.cashGrowth).to.be.closeTo(810, 1e-9);
    expect(year.investmentGrowth).to.be.closeTo(3500, 1e-9);
  });
});
