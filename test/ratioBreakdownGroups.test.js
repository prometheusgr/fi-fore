const { expect } = require("chai");
const { groupBreakdown } = require("../dist/services/ratioBreakdownGroups");

// #2766: subcategories roll up under their parent in "How it adds up".
const parents = new Map([["Parking", "Automotive"], ["Fuel", "Automotive"], ["Automotive", "Automotive"], ["Rent", "Rent"], ["Gym", "Health"]]);
const trend = (...amounts) => amounts.map((amount, i) => ({ month: `2026-0${i + 1}`, amount }));
const breakdown = (parts) => ({
  total: 1000,
  uncategorized: 0,
  buckets: [{ bucket: "Needs", amount: 1000, share: 100, parts, rest: 0 }],
});

describe("groupBreakdown (#2766)", () => {
  it("rolls subcategories up under their parent with the parent's total, largest first", () => {
    const grouped = groupBreakdown(breakdown([{ category: "Rent", amount: 500 }, { category: "Parking", amount: 100 }, { category: "Fuel", amount: 150 }]), parents);
    const groups = grouped.buckets[0].groups;

    expect(groups.map((g) => [g.category, g.amount])).to.deep.equal([["Rent", 500], ["Automotive", 250]]);
    expect(groups[1].children.map((c) => [c.category, c.amount])).to.deep.equal([["Fuel", 150], ["Parking", 100]]);
    expect(groups[0].children).to.equal(undefined);
  });

  it("keeps the flat parts the readings use", () => {
    const parts = [{ category: "Parking", amount: 100 }, { category: "Fuel", amount: 150 }];
    expect(groupBreakdown(breakdown(parts), parents).buckets[0].parts).to.deep.equal(parts);
  });

  it("shows a lone category as its own row, and a lone child still under its parent", () => {
    const groups = groupBreakdown(breakdown([{ category: "Automotive", amount: 80 }, { category: "Gym", amount: 40 }]), parents).buckets[0].groups;

    expect(groups.map((g) => [g.category, g.children])).to.deep.equal([["Automotive", undefined], ["Health", [{ category: "Gym", amount: 40 }]]]);
  });

  it("treats a category with no known parent as its own parent", () => {
    const groups = groupBreakdown(breakdown([{ category: "Mystery", amount: 5 }]), parents).buckets[0].groups;
    expect(groups).to.deep.equal([{ category: "Mystery", amount: 5 }]);
  });

  it("sums trend, recurring and typical into the parent for the drill-in", () => {
    const parts = [
      { category: "Fuel", amount: 150, trend: trend(10, 20), recurring: 50 },
      { category: "Parking", amount: 100, trend: trend(5, 5), recurring: 0, typical: 30 },
    ];
    const [group] = groupBreakdown(breakdown(parts), parents).buckets[0].groups;

    expect(group.trend).to.deep.equal(trend(15, 25));
    expect(group.recurring).to.equal(50);
    expect(group.typical).to.equal(30);
  });
});
