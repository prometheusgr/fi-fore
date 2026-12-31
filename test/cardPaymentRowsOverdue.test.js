// An overdue inferred card payment keeps its overdue mark when it joins the plan rows (#1945).
const { expect } = require("chai");
const { withCardPaymentRows } = require("../dist/utils/accountBalances");

const empty = { income: [], expense: [], projectionIncome: [], projectionExpense: [] };
const payment = { cardAccountId: 1, cardName: "Visa", sourceAccountId: 2, sourceAccountName: "Checking", month: "2026-11", date: "2026-11-01", amount: 1340 };

describe("withCardPaymentRows overdue (#1945)", () => {
  it("carries overdue onto the plan row", () => {
    const rows = withCardPaymentRows(empty, [{ ...payment, overdue: true }]);

    expect(rows.expense[0]).to.include({ kind: "card-payment", overdue: true });
    expect(rows.projectionExpense[0]).to.include({ overdue: true });
  });

  it("leaves a payment still to come unmarked", () => {
    expect(withCardPaymentRows(empty, [payment]).expense[0]).to.not.have.property("overdue");
  });
});

describe("overdue plan items list (#1945)", () => {
  it("leaves an overdue card payment to its own line under the cards", () => {
    const { renderOverduePlanItems } = require("../dist/views/days/OverduePlanItems");
    const row = { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: "2026-11-01", amount: -1340, planned: null, overdue: true };
    const plan = { income: [], expense: [row], projectionIncome: [], projectionExpense: [row] };

    expect(renderOverduePlanItems({ currentMonth: "2026-11", rows: { churn: [], plan } })).to.equal("");
  });
});
