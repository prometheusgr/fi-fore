// Plan items' shared rules: the frequency a filter names, each line's state in a month, its bucket group (#1296, #2462).

const { expect } = require("chai");
const { frequencyFilterValue, forecastMonthStatuses, bucketGroupLabel } = require("../dist/services/forecastOverview");
const { filterPlanItems } = require("../dist/services/planItems");

const rent = { id: 1, category: "Rent", amount: -1500, frequency: "monthly", target_month: "2026-01", account_type: "cash" };
const water = { id: 2, category: "Utilities", amount: -80, frequency: "monthly", interval_months: 2, target_month: "2026-11", account_type: "cash" };
const insurance = { id: 3, category: "Insurance", amount: -600, frequency: "yearly", target_month: "2026-04", account_type: "credit" };
const gym = { id: 4, category: "Gym", amount: -40, frequency: "monthly", target_month: "2025-01", end_month: "2026-03", account_type: "credit" };
const trip = { id: 5, category: "Travel", amount: -900, frequency: "once", target_month: "2027-02", account_type: "credit" };
const all = [rent, water, insurance, gym, trip];

const ids = (items) => items.map((item) => item.id);

describe("forecastOverview (#1296)", () => {
  it("filters by account type, frequency and category (#2462)", () => {
    expect(ids(filterPlanItems(all, {}))).to.deep.equal([1, 2, 3, 4, 5]);
    expect(ids(filterPlanItems(all, { accountType: "credit" }))).to.deep.equal([3, 4, 5]);
    expect(ids(filterPlanItems(all, { frequency: "monthly" }))).to.deep.equal([1, 4]);
    expect(ids(filterPlanItems(all, { frequency: "every_n_months" }))).to.deep.equal([2]);
    expect(ids(filterPlanItems(all, { category: "Insurance" }))).to.deep.equal([3]);
    expect(ids(filterPlanItems(all, { accountType: "credit", frequency: "once" }))).to.deep.equal([5]);
  });

  it("names an every-N-months item's frequency by its form value", () => {
    expect(frequencyFilterValue(water)).to.equal("every_n_months");
    expect(frequencyFilterValue(rent)).to.equal("monthly");
  });
});

describe("forecastMonthStatuses (#1297)", () => {
  const row = (forecast_id, extra = {}) => ({ forecast_id, category: "X", forecasted_amount: -1, frequency: "monthly", is_matched: false, ...extra });

  it("reads each item's own occurrence from the month's reconciliation", () => {
    const statuses = forecastMonthStatuses(all, "2026-11", [
      row(1, { is_matched: true, transaction_date: "2026-11-03", actual_amount: -1490 }),
      row(2),
    ]);
    expect(statuses.get(1)).to.deep.equal({ kind: "matched", date: "2026-11-03", amount: -1490 });
    expect(statuses.get(2)).to.deep.equal({ kind: "open" });
  });

  it("calls an item missing from the month not due", () => {
    expect(forecastMonthStatuses(all, "2026-11", [row(1)]).get(3)).to.deep.equal({ kind: "not-due" });
  });

  it("names reviewed, delayed, cancelled and category occurrences, a match winning over a later delay", () => {
    const statuses = forecastMonthStatuses(all, "2026-11", [
      row(1, { reviewed: true }),
      row(2, { delayed_to: "2026-12" }),
      row(3, { cancelled: true }),
      row(4, { forecast_type: "category" }),
      row(5, { delayed_to: "2026-12", is_matched: true, transaction_date: "2026-11-09", actual_amount: -900 }),
    ]);
    expect(statuses.get(1)).to.deep.equal({ kind: "reviewed" });
    expect(statuses.get(2)).to.deep.equal({ kind: "delayed", to: "2026-12" });
    expect(statuses.get(3)).to.deep.equal({ kind: "cancelled" });
    expect(statuses.get(4)).to.deep.equal({ kind: "category" });
    expect(statuses.get(5).kind).to.equal("matched");
  });

  it("falls back to an occurrence delayed in when the item has none of its own", () => {
    const statuses = forecastMonthStatuses(all, "2026-12", [row(3, { delayed_from: "2026-11", occurrence_month: "2026-11" })]);
    expect(statuses.get(3)).to.deep.equal({ kind: "open", delayedFrom: "2026-11" });
  });

  it("calls a skipped category budget skipped, not a budget (#2463)", () => {
    expect(forecastMonthStatuses(all, "2026-11", [row(4, { forecast_type: "category", cancelled: true })]).get(4)).to.deep.equal({ kind: "cancelled" });
  });

  it("reads a skip in a future month, where nothing is reconciled yet (#2463)", () => {
    const statuses = forecastMonthStatuses(all, "2027-04", null, [{ forecast_id: 1, cancelled_month: "2027-04", is_permanent: 0 }]);
    expect(statuses.get(1)).to.deep.equal({ kind: "cancelled" });
    expect(statuses.get(3)).to.deep.equal({ kind: "upcoming" });
  });

  it("marks a future month's items upcoming by the shared rule, with no reconciliation", () => {
    const statuses = forecastMonthStatuses(all, "2027-04", null);
    expect(statuses.get(1)).to.deep.equal({ kind: "upcoming" });
    expect(statuses.get(3)).to.deep.equal({ kind: "upcoming" });
    expect(statuses.get(2)).to.deep.equal({ kind: "not-due" });
  });
});

describe("bucketGroupLabel (#1382)", () => {
  it("files a line under its bucket, an unbucketed spending line under the fallback", () => {
    expect(bucketGroupLabel(rent, { kind: "bucket", name: "Needs", assumed: false, inheritedFrom: null })).to.equal("Needs");
    expect(bucketGroupLabel(water, undefined)).to.equal("Wants");
  });

  it("puts income in its own group", () => {
    expect(bucketGroupLabel({ id: 6, category: "Salary", amount: 5000, frequency: "monthly" }, { kind: "income" })).to.equal("Income");
  });

  it("puts a positive Uncategorized item in Income even when Uncategorized has a bucket (#1589)", () => {
    const wants = { kind: "bucket", name: "Wants", assumed: true, inheritedFrom: null };
    expect(bucketGroupLabel({ id: 7, category: "Uncategorized", amount: 300, frequency: "monthly" }, wants)).to.equal("Income");
    expect(bucketGroupLabel({ id: 8, category: "Uncategorized", amount: -40, frequency: "monthly" }, wants)).to.equal("Wants");
  });
});
