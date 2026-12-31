const { expect } = require("chai");
const { DRILL_IN_TREND_MONTHS, drillInMonths, drillIn } = require("../dist/services/bucketDrillIn");

// #1815: a bucket's categories largest first, each with a 6-month trend and its recurring part.
const breakdown = {
  total: 4000,
  uncategorized: 0,
  buckets: [
    { bucket: "Needs", amount: 1800, share: 45, parts: [{ category: "Rent", amount: 1500 }, { category: "Electric", amount: 300 }], rest: 0 },
    { bucket: "Wants", amount: 600, share: 15, parts: [{ category: "Dining", amount: 400 }, { category: "Streaming", amount: 150 }], rest: 50 },
    { bucket: "Savings", amount: 1600, share: 40, parts: [], rest: 1600 },
  ],
};

const row = (month, category, amount, recurring = 0) => ({ month, category, amount, recurring });

describe("bucketDrillIn (#1815)", () => {
  it("trends over six months ending at the month shown", () => {
    expect(DRILL_IN_TREND_MONTHS).to.equal(6);
    expect(drillInMonths("2026-02")).to.deep.equal(["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("gives each category of the focused bucket its trend, a zero where nothing was spent", () => {
    const rows = [row("2026-11", "Dining", 400), row("2026-09", "Dining", 250), row("2026-11", "Streaming", 150, 150)];
    const wants = drillIn(breakdown, "wants", "2026-11", rows).buckets[1];

    expect(wants.parts[0].trend).to.deep.equal([
      { month: "2026-06", amount: 0 },
      { month: "2026-07", amount: 0 },
      { month: "2026-08", amount: 0 },
      { month: "2026-09", amount: 250 },
      { month: "2026-10", amount: 0 },
      { month: "2026-11", amount: 400 },
    ]);
  });

  it("sums a category's rows for one month, as one category may sit under two bucket overrides", () => {
    const rows = [row("2026-11", "Dining", 300, 0), row("2026-11", "Dining", 100, 100)];
    const dining = drillIn(breakdown, "wants", "2026-11", rows).buckets[1].parts[0];

    expect(dining.trend[5].amount).to.equal(400);
    expect(dining.recurring).to.equal(100);
  });

  it("counts what matched a recurring plan item, plus recurring plan still to come, never above the line", () => {
    const rows = [row("2026-11", "Dining", 400, 0), row("2026-11", "Streaming", 100, 100)];
    const pending = new Map([["Streaming", 80]]);
    const [dining, streaming] = drillIn(breakdown, "wants", "2026-11", rows, pending).buckets[1].parts;

    expect(dining.recurring).to.equal(0);
    expect(streaming.recurring).to.equal(150);
  });

  it("marks the focus and leaves the other buckets and the lines as they were", () => {
    const focused = drillIn(breakdown, "wants", "2026-11", []);

    expect(focused.focus).to.equal("wants");
    expect(focused.buckets[0]).to.deep.equal(breakdown.buckets[0]);
    expect(focused.buckets[1].parts.map((part) => [part.category, part.amount])).to.deep.equal([["Dining", 400], ["Streaming", 150]]);
    expect(focused.buckets[1].rest).to.equal(50);
  });

  it("ignores a bucket the breakdown does not have", () => {
    expect(drillIn(breakdown, "fun", "2026-11", [])).to.deep.equal(breakdown);
  });
});
