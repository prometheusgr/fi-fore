"use strict";

const { expect } = require("chai");
const { shownCashStatusCells } = require("../dist/utils/cashStatusMath");
const { buildCashStatusBreakdown } = require("../dist/services/cashStatusBreakdown");
const { NotFoundError } = require("../dist/errors/AppError");

const emptyRows = { churn: [], plan: { income: [], expense: [], projectionIncome: [], projectionExpense: [] } };

function source({ basis, prior = null, cash = 0 }) {
  return {
    currentMonth: "2026-03",
    accountTypes: ["cash"],
    priorMonthCashBalance: prior,
    accountBalances: { cash: { actual: cash, forecast: cash } },
    cashChurnData: { totalInflows: 0, totalOutflows: 0, inflowCount: 0, outflowCount: 0 },
    cashForecastData: { incomeTotal: 0, expenseTotal: 0, incomeItemCount: 0, expenseItemCount: 0, projectionBasis: basis },
    rows: emptyRows,
  };
}

describe("Cash Status cells the month shows (#2261)", () => {
  it("a month with no starting cash has no Planned EOM or Starting cash", () => {
    const shown = shownCashStatusCells(source({ basis: "closed" }));
    expect(shown.has("planned-eom")).to.equal(false);
    expect(shown.has("starting-cash")).to.equal(false);
    expect(() => buildCashStatusBreakdown(source({ basis: "closed" }), "planned-eom")).to.throw(NotFoundError);
  });

  it("a closed month has no Remaining or Projected EOM cells", () => {
    const closed = source({ basis: "closed", prior: 100, cash: 100 });
    const shown = shownCashStatusCells(closed);
    for (const cell of ["remaining-revenue", "remaining-expense", "remaining-net", "projected-eom"]) {
      expect(shown.has(cell), cell).to.equal(false);
      expect(() => buildCashStatusBreakdown(closed, cell), cell).to.throw(NotFoundError);
    }
    expect(shown.has("planned-eom")).to.equal(true);
  });

  it("a month still open shows its Remaining cells", () => {
    const open = source({ basis: "remaining", prior: 100, cash: 100 });
    for (const cell of ["remaining-revenue", "remaining-expense", "remaining-net", "projected-eom", "planned-eom"]) {
      expect(buildCashStatusBreakdown(open, cell).cell).to.equal(cell);
    }
  });

  it("an open month ending below zero has no Planned EOM button, so no breakdown", () => {
    const below = source({ basis: "remaining", prior: 100, cash: -50 });
    expect(shownCashStatusCells(below).has("planned-eom")).to.equal(false);
  });
});
