// One rule for "does this forecast occur in month M" (#460).

const { expect } = require("chai");
const {
  forecastAppliesToMonth,
  itemOccursInMonth,
  occurrencesInYear,
  occurrencesPerYear,
  frequencyLabel,
} = require("../dist/utils/forecastApplicability");

const YEAR_2026 = [
  "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
  "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
];

function monthsWhere(item, start = "2000-01", end = null) {
  return YEAR_2026.filter((month) => forecastAppliesToMonth(item, month, start, end));
}

describe("forecastApplicability (#460)", () => {
  describe("forecastAppliesToMonth", () => {
    it("places a one-time item in its target month only", () => {
      expect(monthsWhere({ frequency: "once", target_month: "2026-05" })).to.deep.equal(["2026-05"]);
    });

    it("places a monthly item in every month from its start", () => {
      expect(monthsWhere({ frequency: "monthly", target_month: "2026-10" })).to.deep.equal([
        "2026-10", "2026-11", "2026-12",
      ]);
    });

    it("places a quarterly item every third month from its anchor, across a year boundary", () => {
      expect(monthsWhere({ frequency: "quarterly", target_month: "2025-11" })).to.deep.equal([
        "2026-02", "2026-05", "2026-08", "2026-11",
      ]);
    });

    it("places a yearly item in its anchor's calendar month", () => {
      expect(monthsWhere({ frequency: "yearly", target_month: "2024-04" })).to.deep.equal(["2026-04"]);
    });

    it("stops a recurring item after its end month, inclusive", () => {
      expect(
        monthsWhere({ frequency: "monthly", target_month: "2026-01", end_month: "2026-03" }),
      ).to.deep.equal(["2026-01", "2026-02", "2026-03"]);
    });

    it("keeps a scenario item inside the scenario range", () => {
      expect(monthsWhere({ frequency: "monthly" }, "2026-06", "2026-08")).to.deep.equal([
        "2026-06", "2026-07", "2026-08",
      ]);
    });

    it("anchors an item without a target month at the scenario start", () => {
      expect(monthsWhere({ frequency: "quarterly" }, "2026-02")).to.deep.equal([
        "2026-02", "2026-05", "2026-08", "2026-11",
      ]);
    });

    it("places an every-2-months item on alternate months across a year boundary (#1362)", () => {
      expect(monthsWhere({ frequency: "monthly", interval_months: 2, target_month: "2025-11" })).to.deep.equal([
        "2026-01", "2026-03", "2026-05", "2026-07", "2026-09", "2026-11",
      ]);
    });

    it("places an every-3-months item like quarterly from its anchor (#1362)", () => {
      expect(monthsWhere({ frequency: "monthly", interval_months: 3, target_month: "2026-02" })).to.deep.equal([
        "2026-02", "2026-05", "2026-08", "2026-11",
      ]);
    });

    it("places an every-6-months item twice a year, stopping at its end month (#1362)", () => {
      expect(monthsWhere({ frequency: "monthly", interval_months: 6, target_month: "2025-10" })).to.deep.equal([
        "2026-04", "2026-10",
      ]);
      expect(
        monthsWhere({ frequency: "monthly", interval_months: 6, target_month: "2025-10", end_month: "2026-09" }),
      ).to.deep.equal(["2026-04"]);
    });

    it("treats a monthly item with no interval as every month (#1362)", () => {
      expect(monthsWhere({ frequency: "monthly", interval_months: null, target_month: "2026-11" })).to.deep.equal([
        "2026-11", "2026-12",
      ]);
    });

    it("ignores an unknown frequency", () => {
      expect(monthsWhere({ frequency: "fortnightly", target_month: "2026-01" })).to.deep.equal([]);
    });
  });

  describe("itemOccursInMonth", () => {
    it("uses the item's own dates, with no start meaning it always applied", () => {
      expect(itemOccursInMonth({ frequency: "monthly" }, "2026-03")).to.equal(true);
      expect(itemOccursInMonth({ frequency: "monthly", end_month: "2026-02" }, "2026-03")).to.equal(false);
      expect(itemOccursInMonth({ frequency: "once", target_month: "2026-03" }, "2026-03")).to.equal(true);
      expect(itemOccursInMonth({ frequency: "once" }, "2026-03")).to.equal(false);
    });
  });

  describe("occurrencesInYear", () => {
    it("counts a quarterly item's real occurrences in a partial scenario year", () => {
      const item = { frequency: "quarterly", target_month: "2026-01" };
      expect(occurrencesInYear(item, 2026, "2026-02", "2026-03")).to.equal(0);
      expect(occurrencesInYear(item, 2026, "2026-01", "2026-12")).to.equal(4);
    });

    it("counts a monthly item in the overlapping months only", () => {
      expect(occurrencesInYear({ frequency: "monthly" }, 2026, "2026-10", null)).to.equal(3);
      expect(occurrencesInYear({ frequency: "monthly" }, 2027, "2026-10", "2027-02")).to.equal(2);
    });

    it("counts a one-time item in its target year only", () => {
      const item = { frequency: "once", target_month: "2027-06" };
      expect(occurrencesInYear(item, 2026, "2026-01", null)).to.equal(0);
      expect(occurrencesInYear(item, 2027, "2026-01", null)).to.equal(1);
    });
  });

  describe("frequencyLabel", () => {
    it("names every-N-months items and keeps the other frequencies (#1362)", () => {
      expect(frequencyLabel({ frequency: "monthly", interval_months: 2 })).to.equal("every 2 months");
      expect(frequencyLabel({ frequency: "monthly" })).to.equal("monthly");
      expect(frequencyLabel({ frequency: "quarterly" })).to.equal("quarterly");
      expect(frequencyLabel({ frequency: "once" })).to.equal("once");
    });
  });

  describe("occurrencesPerYear", () => {
    it("gives a full year's occurrences per frequency", () => {
      expect(occurrencesPerYear({ frequency: "monthly" })).to.equal(12);
      expect(occurrencesPerYear({ frequency: "quarterly" })).to.equal(4);
      expect(occurrencesPerYear({ frequency: "yearly" })).to.equal(1);
      expect(occurrencesPerYear({ frequency: "once" })).to.equal(1);
    });

    it("annualizes an every-N-months item as 12 / N occurrences (#1362)", () => {
      expect(occurrencesPerYear({ frequency: "monthly", interval_months: 2 })).to.equal(6);
      expect(occurrencesPerYear({ frequency: "monthly", interval_months: 6 })).to.equal(2);
      expect(occurrencesPerYear({ frequency: "monthly", interval_months: 24 })).to.equal(0.5);
    });
  });
});
