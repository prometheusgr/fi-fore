// Month's months-side-by-side rows: a row per Needs and Wants category, month by month against plan (#2432).

const { expect } = require("chai");
const { categoryTrends, cellMark, CELL_MARK_MIN } = require("../dist/services/monthTrends");

const LINES = [{ bucket: "Needs", line: 50 }, { bucket: "Wants", line: 30 }, { bucket: "Savings", line: 20 }];

function month(month, kind, hasActual = kind !== "ahead") {
  return { month, kind, actual: hasActual ? { moneyIn: 1, spent: 1, saved: 0, savingsRate: 0 } : null };
}

const MONTHS = [month("2026-09", "past"), month("2026-10", "past"), month("2026-11", "past"), month("2026-12", "current"), month("2027-01", "ahead")];

const row = (m, category, bucket, amount) => ({ month: m, category, bucket, amount });

const ACTUAL = [
  row("2026-09", "Groceries", "Needs", 700), row("2026-10", "Groceries", "Needs", 690), row("2026-11", "Groceries", "Needs", 720), row("2026-12", "Groceries", "Needs", 230),
  row("2026-09", "Hobbies", "Wants", 20), row("2026-10", "Hobbies", "Wants", 140), row("2026-11", "Hobbies", "Wants", 60),
  row("2026-09", "Mortgage", "Needs", 1650), row("2026-10", "Mortgage", "Needs", 1650), row("2026-11", "Mortgage", "Needs", 1650),
  row("2026-10", "Emergency fund", "Savings", 500),
];

const PLAN = ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"].flatMap((m) => [
  row(m, "Groceries", "Needs", 620),
  row(m, "Mortgage", "Needs", 1650),
  row(m, "Emergency fund", "Savings", 500),
]);

const DRIFT = [
  { category: "Groceries", bucket: "Needs", kind: "over", average: 703.33, plan: 620, gap: 83.33, monthsRunning: 3, since: "2026-09", months: [] },
  { category: "Hobbies", bucket: "Wants", kind: "unplanned", average: 73.33, plan: 0, gap: 73.33, monthsRunning: 3, since: "2026-09", months: [] },
];

describe("categoryTrends (#2432)", () => {
  const rows = categoryTrends(MONTHS, ACTUAL, PLAN, LINES, DRIFT, new Set(["Groceries"]));
  const rowOf = (name) => rows.find((r) => r.category === name);

  it("has a row per Needs and Wants category, Needs first, the bigger spend first within a bucket", () => {
    expect(rows.map((r) => [r.bucket, r.category])).to.deep.equal([
      ["Needs", "Mortgage"],
      ["Needs", "Groceries"],
      ["Wants", "Hobbies"],
    ]);
  });

  it("gives every month its actual and its plan; months ahead have no actual", () => {
    expect(rowOf("Groceries").months).to.deep.equal([
      { month: "2026-09", actual: 700, plan: 620 },
      { month: "2026-10", actual: 690, plan: 620 },
      { month: "2026-11", actual: 720, plan: 620 },
      { month: "2026-12", actual: 230, plan: 620 },
      { month: "2027-01", actual: null, plan: 620 },
    ]);
    expect(rowOf("Hobbies").months[1]).to.deep.equal({ month: "2026-10", actual: 140, plan: 0 });
  });

  it("calls a row steady when its full months barely move, and says it varies when they do", () => {
    expect(rowOf("Mortgage").steady).to.equal(true);
    expect(rowOf("Groceries").steady).to.equal(true);
    expect(rowOf("Hobbies").steady).to.equal(false);
  });

  it("offers Update plan on a drifting category with a monthly plan line, Add to plan on an unplanned one, nothing on the rest", () => {
    expect(rowOf("Groceries")).to.deep.include({ action: "update" });
    expect(rowOf("Groceries").drift.kind).to.equal("over");
    expect(rowOf("Hobbies")).to.deep.include({ action: "add" });
    expect(rowOf("Mortgage")).to.deep.include({ action: null, drift: null });
  });

  it("offers nothing on a drifting category whose plan comes from lines it can't change in one step", () => {
    const [groceries] = categoryTrends(MONTHS, ACTUAL, PLAN, LINES, DRIFT, new Set()).filter((r) => r.category === "Groceries");
    expect(groceries.action).to.equal(null);
  });

  it("leaves a month with no data at all blank rather than zero", () => {
    const early = [month("2026-08", "past", false), ...MONTHS];
    const [mortgage] = categoryTrends(early, ACTUAL, PLAN, LINES, [], new Set());
    expect(mortgage.months[0]).to.deep.equal({ month: "2026-08", actual: null, plan: 0 });
  });
});

describe("cellMark (#2432)", () => {
  it("marks a month over or under its plan by the mark's dollars or more, and leaves the rest", () => {
    expect(cellMark(700, 620)).to.equal("over");
    expect(cellMark(620 - CELL_MARK_MIN, 620)).to.equal("under");
    expect(cellMark(650, 620)).to.equal(null);
    expect(cellMark(null, 620)).to.equal(null);
  });

  it("marks money spent with no plan line as over once it reaches the mark", () => {
    expect(cellMark(CELL_MARK_MIN, 0)).to.equal("over");
    expect(cellMark(10, 0)).to.equal(null);
  });
});

describe("groupCategoryTrends (#2767)", () => {
  const { groupCategoryTrends } = require("../dist/services/monthTrends");
  const plan = ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"].flatMap((m) => [row(m, "Dining", "Wants", 100), row(m, "Coffee", "Wants", 50), row(m, "Hobbies", "Wants", 30)]);
  const actual = ["2026-09", "2026-10", "2026-11"].flatMap((m) => [row(m, "Dining", "Wants", 180), row(m, "Coffee", "Wants", 90), row(m, "Hobbies", "Wants", 30)]);
  const parents = new Map([["Dining", "Food"], ["Coffee", "Food"], ["Hobbies", "Hobbies"]]);
  const leaves = categoryTrends(MONTHS, actual, plan, LINES, [], new Set());
  const groups = groupCategoryTrends(leaves, parents, MONTHS, LINES);
  const groupOf = (name) => groups.find((g) => g.category === name);

  it("stands children under their parent, the bigger spend first, and leaves a lone category as itself", () => {
    expect(groups.map((g) => g.category)).to.deep.equal(["Food", "Hobbies"]);
    expect(groupOf("Food").children.map((c) => c.category)).to.deep.equal(["Dining", "Coffee"]);
    expect(groupOf("Hobbies").children).to.deep.equal([]);
  });

  it("rolls the children's months up into the parent", () => {
    expect(groupOf("Food").months[0]).to.deep.equal({ month: "2026-09", actual: 270, plan: 150 });
    expect(groupOf("Food").months[4]).to.deep.equal({ month: "2027-01", actual: null, plan: 150 });
  });

  it("finds the parent's drift on the rolled-up months, and gives it no plan-line action", () => {
    const food = groupOf("Food");
    expect(food.drift).to.include({ category: "Food", kind: "over", average: 270, plan: 150, gap: 120, monthsRunning: 3 });
    expect(food.action).to.equal(null);
    expect(groupOf("Hobbies").drift).to.equal(null);
  });

  it("keeps a child's own drift and action on the child", () => {
    const drifting = [{ category: "Dining", bucket: "Wants", kind: "over", average: 180, plan: 100, gap: 80, monthsRunning: 3, since: "2026-09", months: [] }];
    const withDrift = groupCategoryTrends(categoryTrends(MONTHS, actual, plan, LINES, drifting, new Set(["Dining"])), parents, MONTHS, LINES);
    expect(withDrift.find((g) => g.category === "Food").children.find((c) => c.category === "Dining").action).to.equal("update");
  });

  it("treats charges filed on the parent itself as a child of its group", () => {
    const own = [...actual, row("2026-09", "Food", "Wants", 10)];
    const withOwn = groupCategoryTrends(categoryTrends(MONTHS, own, plan, LINES, [], new Set()), new Map([...parents, ["Food", "Food"]]), MONTHS, LINES);
    expect(withOwn.find((g) => g.category === "Food").children.map((c) => c.category)).to.include("Food");
  });
});
