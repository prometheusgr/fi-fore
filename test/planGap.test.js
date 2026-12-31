// Cash Status: actual net against the month plan, split into the rows that made the difference (#1288).

const { expect } = require("chai");
const { buildPlanGap, PLAN_GAP_ROWS_SHOWN } = require("../dist/utils/planGap");

const MONTH = "2026-10";
const cents = (value) => Math.round(value * 100);

const churn = (id, amount, description, extra = {}) => ({
  id,
  date: `${MONTH}-${String(id).padStart(2, "0")}`,
  description,
  amount,
  accountName: "Checking",
  transferAccountName: null,
  ...extra,
});

const txn = (id, amount, category, extra = {}) => ({
  transaction_id: id,
  date: `${MONTH}-${String(id).padStart(2, "0")}`,
  account: "Checking",
  description: `Charge ${id}`,
  amount,
  category,
  is_matched: false,
  ...extra,
});

const item = (id, amount, category, extra = {}) => ({
  forecast_id: id,
  category,
  forecasted_amount: amount,
  frequency: "monthly",
  account_type: "cash",
  is_matched: false,
  ...extra,
});

const recon = (parts) => ({
  transactions: [],
  forecast_items: [],
  unmatched_forecasts: [],
  unmatched_transactions: [],
  reviewed_forecasts: [],
  reviewed_transactions: [],
  category_forecast_aggregations: [],
  transfer_suggestions: [],
  ...parts,
});

function gapOf({ rows, reconciliation, planNet, cardPayments = [], paidCardPayments = [], monthOpen = false }) {
  return buildPlanGap({ month: MONTH, monthOpen, churn: rows, reconciliation, planNet, cardPayments, paidCardPayments });
}

const group = (gap, kind) => gap.groups.find((g) => g.kind === kind);
const allLines = (gap) => gap.groups.flatMap((g) => [...g.lines.map((l) => l.amount), g.more ? g.more.amount : 0]);

function expectAddsUp(gap) {
  const parts = allLines(gap).reduce((sum, amount) => sum + cents(amount), 0) + cents(gap.other);
  expect(parts, "parts vs delta").to.equal(cents(gap.delta));
  expect(cents(gap.delta), "delta").to.equal(cents(gap.actualNet) - cents(gap.planNet));
  for (const g of gap.groups) {
    const sum = g.lines.reduce((s, l) => s + cents(l.amount), 0) + (g.more ? cents(g.more.amount) : 0);
    expect(sum, `${g.kind} total`).to.equal(cents(g.total));
  }
}

describe("buildPlanGap: what made actual net differ from the plan (#1288)", function () {
  it("splits the gap into an off-amount match, an unplanned charge and a plan item not seen, adding up to it", function () {
    const gap = gapOf({
      rows: [churn(1, 2500, "Pay"), churn(2, -1200, "Flat rent"), churn(3, -45.5, "Corner shop")],
      reconciliation: recon({
        transactions: [
          txn(1, 2500, "Salary", { is_matched: true, forecast_id: 10 }),
          txn(2, -1200, "Rent", { is_matched: true, forecast_id: 11 }),
          txn(3, -45.5, "Shopping"),
        ],
        forecast_items: [
          item(10, 2500, "Salary", { is_matched: true, transaction_id: 1 }),
          item(11, -1500, "Rent", { is_matched: true, transaction_id: 2, notes: "Flat" }),
          item(12, -50, "Gym"),
        ],
        unmatched_forecasts: [item(12, -50, "Gym", { notes: "Gym membership" })],
        unmatched_transactions: [txn(3, -45.5, "Shopping")],
      }),
      planNet: 2500 - 1500 - 50,
    });

    expect(cents(gap.actualNet)).to.equal(cents(1254.5));
    expect(cents(gap.delta)).to.equal(cents(304.5));
    expect(cents(gap.other)).to.equal(0);
    expectAddsUp(gap);

    const [off] = group(gap, "off-amount").lines;
    expect(off).to.include({ label: "Flat", planned: -1500, actual: -1200, amount: 300, item: "t2", accountName: "Checking", date: `${MONTH}-02` });
    const [unplanned] = group(gap, "unplanned").lines;
    expect(unplanned).to.include({ label: "Corner shop", amount: -45.5, item: "t3", accountName: "Checking", date: `${MONTH}-03` });
    const [missing] = group(gap, "missing").lines;
    expect(missing).to.include({ label: "Gym membership", planned: -50, amount: 50, item: "f12", date: null });
    expect(group(gap, "off-amount").lines.map((l) => l.label), "an exact match is not listed").to.deep.equal(["Flat"]);
  });

  it(`lists the ${PLAN_GAP_ROWS_SHOWN} largest unplanned rows and sums the rest into one "more" part`, function () {
    const amounts = [-3, -8, -1, -6, -2, -7, -4, -5];
    const rows = amounts.map((amount, i) => churn(i + 1, amount, `Shop ${-amount}`));
    const gap = gapOf({
      rows,
      reconciliation: recon({ transactions: rows.map((r) => txn(r.id, r.amount, "Shopping")) }),
      planNet: 0,
    });

    const unplanned = group(gap, "unplanned");
    expect(unplanned.lines.map((l) => l.amount)).to.deep.equal([-8, -7, -6, -5, -4].slice(0, PLAN_GAP_ROWS_SHOWN));
    expect(unplanned.more).to.deep.equal({ count: amounts.length - PLAN_GAP_ROWS_SHOWN, amount: -6 });
    expect(cents(unplanned.total)).to.equal(cents(-36));
    expectAddsUp(gap);
  });

  it("a charge in an open item's category pays it; only the rest of the charge is unplanned", function () {
    const reconciliation = (amount) =>
      recon({
        transactions: [txn(5, amount, "Groceries")],
        forecast_items: [item(20, -400, "Groceries")],
        unmatched_forecasts: [item(20, -400, "Groceries")],
        unmatched_transactions: [txn(5, amount, "Groceries")],
      });

    const over = gapOf({ rows: [churn(5, -450, "Big shop")], reconciliation: reconciliation(-450), planNet: -400 });
    expect(group(over, "off-amount").lines).to.deep.equal([]);
    expect(group(over, "missing").lines).to.deep.equal([]);
    expect(group(over, "unplanned").lines.map((l) => [l.label, l.amount])).to.deep.equal([["Big shop", -50]]);
    expectAddsUp(over);

    const under = gapOf({ rows: [churn(5, -300, "Small shop")], reconciliation: reconciliation(-300), planNet: -400 });
    expect(group(under, "unplanned").lines).to.deep.equal([]);
    expect(group(under, "off-amount").lines[0]).to.include({ label: "Groceries", planned: -400, actual: -300, amount: 100, item: "f20" });
    expectAddsUp(under);
  });

  it("a budget's charges count against the budget, not as unplanned", function () {
    const budget = item(30, -200, "Dining", { forecast_type: "category" });
    const gap = gapOf({
      rows: [churn(6, -260, "Bistro")],
      reconciliation: recon({
        transactions: [txn(6, -260, "Dining")],
        unmatched_transactions: [txn(6, -260, "Dining")],
        category_forecast_aggregations: [{ forecast: budget, transactions: [txn(6, -260, "Dining")], forecastAmount: -200, actualTotal: -260 }],
      }),
      planNet: -200,
    });

    expect(group(gap, "unplanned").lines).to.deep.equal([]);
    expect(group(gap, "off-amount").lines[0]).to.include({ label: "Dining", budget: true, planned: -200, actual: -260, amount: -60, item: "b30" });
    expectAddsUp(gap);
  });

  it("an inferred card payment not seen is a plan line with no Days row; a move to the card is unplanned", function () {
    const cardPayment = { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: `${MONTH}-27`, amount: -300, planned: null };
    const gap = gapOf({
      rows: [churn(7, -120, "Visa payment", { transferAccountName: "Visa" })],
      reconciliation: recon({}),
      planNet: -300,
      cardPayments: [cardPayment],
      monthOpen: true,
    });

    expect(group(gap, "missing").lines[0]).to.include({ label: "Card payment, Visa", inferred: true, amount: 300, item: null, date: `${MONTH}-27` });
    expect(group(gap, "unplanned").lines[0]).to.include({ label: "Visa payment", transferAccountName: "Visa", amount: -120, item: null });
    expect(gap.monthOpen).to.equal(true);
    expectAddsUp(gap);
  });

  it("a card payment already paid is planned at what it paid: its move to the card is no line at all (#2260)", function () {
    const paidRow = { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: `${MONTH}-05`, amount: -1200, planned: null, paid: true };
    const gap = gapOf({
      rows: [churn(5, -1200, "Visa payment", { transferAccountName: "Visa" })],
      reconciliation: recon({}),
      planNet: -1200,
      cardPayments: [paidRow],
      paidCardPayments: [{ transactionId: 5 }],
      monthOpen: true,
    });

    expect(gap.delta).to.equal(0);
    expect(gap.groups.flatMap((g) => g.lines)).to.deep.equal([]);
    expectAddsUp(gap);
  });

  it("a reviewed plan item with nothing matched is not seen", function () {
    const gap = gapOf({
      rows: [],
      reconciliation: recon({ forecast_items: [item(40, -80, "Phone", { reviewed: true })], reviewed_forecasts: [item(40, -80, "Phone", { reviewed: true })] }),
      planNet: -80,
    });

    expect(group(gap, "missing").lines[0]).to.include({ label: "Phone", amount: 80, item: "f40" });
    expectAddsUp(gap);
  });

  it("several charges on one plan item are one off-amount line, linked to the largest", function () {
    const gap = gapOf({
      rows: [churn(8, -30, "Water part 1"), churn(9, -45, "Water part 2")],
      reconciliation: recon({
        transactions: [txn(8, -30, "Water", { is_matched: true, forecast_id: 50 }), txn(9, -45, "Water", { is_matched: true, forecast_id: 50 })],
        forecast_items: [item(50, -60, "Water", { is_matched: true, transaction_id: 9 })],
      }),
      planNet: -60,
    });

    const lines = group(gap, "off-amount").lines;
    expect(lines).to.have.length(1);
    expect(lines[0]).to.include({ label: "Water", planned: -60, actual: -75, amount: -15, item: "t9" });
    expectAddsUp(gap);
  });

  it("what no single row explains is its own part, so the parts still add up", function () {
    const gap = gapOf({
      rows: [churn(1, -100, "Rent", {})],
      reconciliation: recon({
        transactions: [txn(1, -100, "Rent", { is_matched: true, forecast_id: 60, matched_forecast_month: "2026-09" })],
      }),
      planNet: -250,
    });

    expect(group(gap, "unplanned").lines[0]).to.include({ label: "Rent", amount: -100 });
    expect(cents(gap.other)).to.equal(cents(250));
    expectAddsUp(gap);
  });

  it("a month that went as planned has no rows and no difference", function () {
    const gap = gapOf({
      rows: [churn(1, -1500, "Rent")],
      reconciliation: recon({
        transactions: [txn(1, -1500, "Rent", { is_matched: true, forecast_id: 70 })],
        forecast_items: [item(70, -1500, "Rent", { is_matched: true, transaction_id: 1 })],
      }),
      planNet: -1500,
    });

    expect(gap.groups.every((g) => g.lines.length === 0 && g.more === null)).to.equal(true);
    expect(cents(gap.delta)).to.equal(0);
    expect(cents(gap.other)).to.equal(0);
  });
});
