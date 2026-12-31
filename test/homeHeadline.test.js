// Home's headline (#2381): one verdict on the month from Days' cash numbers and the cushion reading.

const { expect } = require("chai");
const { homeHeadline, CUSHION_SHORT_MONTHS } = require("../dist/services/homeHeadline");

function cash({ current = 17134.5, prior = 17002.81, inflows = 2850, outflows = -2718.31, income = 5700, expense = -4139.52, remainingIncome = 2850, remainingExpense = -1429.52 } = {}) {
  return {
    currentMonth: "2026-12",
    accountBalances: { cash: { actual: current, forecast: 0 }, credit: { actual: 0, forecast: 0 }, investment: { actual: 0, forecast: 0 } },
    priorMonthCashBalance: prior,
    cashChurnData: { totalInflows: inflows, totalOutflows: outflows, inflowCount: 1, outflowCount: 1 },
    cashForecastData: {
      incomeTotal: income,
      expenseTotal: expense,
      incomeItemCount: 1,
      expenseItemCount: 1,
      projectionBasis: "remaining",
      projectionIncomeTotal: remainingIncome,
      projectionExpenseTotal: remainingExpense,
    },
    accountTypes: ["cash", "credit", "investment"],
  };
}

const cushion = (monthsCovered) => monthsCovered;

describe("homeHeadline (#2381)", () => {
  it("is on plan when nothing is off, with the month end against the plan and the cushion", () => {
    const headline = homeHeadline(cash(), cushion(4.8));

    expect(headline).to.include({ kind: "on-plan", month: "2026-12", cushionMonths: 4.8 });
    expect(headline.monthEnd).to.be.closeTo(18554.98, 0.005);
    expect(headline.planGap).to.be.closeTo(-8.31, 0.005);
  });

  it("names money out past the month's whole plan as over plan, by how much", () => {
    const headline = homeHeadline(cash({ outflows: -4500 }), cushion(4.8));

    expect(headline.kind).to.equal("over-plan");
    expect(headline.overBy).to.be.closeTo(360.48, 0.005);
  });

  it("names a month that ends below zero before anything else", () => {
    const headline = homeHeadline(cash({ current: 100, outflows: -4500, remainingExpense: -3000, remainingIncome: 0 }), cushion(0.1));

    expect(headline.kind).to.equal("below-zero");
  });

  it("names cash below zero today", () => {
    expect(homeHeadline(cash({ current: -20, remainingExpense: 0 }), null).kind).to.equal("below-zero");
  });

  it("names a cushion under one month of Needs as short", () => {
    expect(CUSHION_SHORT_MONTHS).to.equal(1);
    expect(homeHeadline(cash(), cushion(0.6))).to.include({ kind: "cushion-short", cushionMonths: 0.6 });
    expect(homeHeadline(cash(), cushion(1)).kind).to.equal("on-plan");
  });

  it("says there is no plan when the month plans nothing", () => {
    const headline = homeHeadline(cash({ income: 0, expense: 0, remainingIncome: 0, remainingExpense: 0 }), null);

    expect(headline.kind).to.equal("no-plan");
    expect(headline.cushionMonths).to.equal(null);
    expect(headline.planGap, "no plan to fall short of").to.equal(null);
  });
});
