// Month trends' readings and drift from plain months (#2430).

const { expect } = require("chai");
const { trendWindow, trendReadings, categoryDrift, DRIFT_MIN_GAP, SPENDING_ON_PLAN_DOLLARS } = require("../dist/services/monthTrends");

const flows = (moneyIn, spent) => ({ moneyIn, spent, saved: moneyIn - spent, savingsRate: moneyIn > 0 ? ((moneyIn - spent) / moneyIn) * 100 : null });
const share = (bucket, amount, moneyIn) => ({ bucket, amount, share: (amount / moneyIn) * 100 });
const LINES = [{ bucket: "Needs", line: 50 }, { bucket: "Wants", line: 30 }, { bucket: "Savings", line: 20 }];

function past(month, moneyIn, spent, planSpent = spent) {
  return {
    month,
    kind: "past",
    actual: flows(moneyIn, spent),
    plan: flows(moneyIn, planSpent),
    split: { actual: [share("Needs", spent * 0.8, moneyIn), share("Wants", spent * 0.2, moneyIn), share("Savings", moneyIn - spent, moneyIn)], plan: [] },
    cashAtEnd: 1000,
  };
}

function ahead(month, saved) {
  return { month, kind: "ahead", actual: null, plan: flows(5000, 5000 - saved), split: { actual: null, plan: [] }, cashAtEnd: null };
}

describe("monthTrends (#2430)", () => {
  describe("trendWindow", () => {
    it("takes 24 months: eleven back, this month, twelve ahead", () => {
      const months = trendWindow("2026-12", 24);
      expect(months).to.have.length(24);
      expect(months[0]).to.equal("2026-01");
      expect(months[11]).to.equal("2026-12");
      expect(months[23]).to.equal("2027-12");
    });
  });

  describe("trendReadings", () => {
    it("reads spending within the on-plan dollars as on plan", () => {
      const months = [past("2026-10", 5000, 3010, 3000), past("2026-11", 5000, 2995, 3000)];
      const spending = trendReadings(months, LINES, "2026-12").find((r) => r.kind === "spending");
      expect(spending.text).to.equal(`Spending within $${SPENDING_ON_PLAN_DOLLARS} a month of plan.`);
    });

    it("counts the run only over the latest months on the same side", () => {
      const months = [past("2026-09", 5000, 3100, 3000), past("2026-10", 5000, 2900, 3000), past("2026-11", 5000, 3300, 3000)];
      const spending = trendReadings(months, LINES, "2026-12").find((r) => r.kind === "spending");
      expect(spending.monthsRunning).to.equal(1);
      expect(spending.text).to.equal("Spending about $100 a month above plan.");
    });

    it("says savings vary when they swing", () => {
      const months = [past("2026-10", 5000, 4500), past("2026-11", 5000, 2500)];
      expect(trendReadings(months, LINES, "2026-12").find((r) => r.kind === "saved").text).to.equal(
        "Savings vary around $1,500 a month, 10–50% of money in.",
      );
    });

    it("says how far spending runs past money in when nothing is saved", () => {
      const months = [past("2026-10", 3000, 3300), past("2026-11", 3000, 3100)];
      expect(trendReadings(months, LINES, "2026-12").find((r) => r.kind === "saved").text).to.equal(
        "Spending runs about $200 a month past money in.",
      );
    });

    it("reads only the plan with no full month behind", () => {
      const months = [{ ...past("2026-12", 5000, 1000), kind: "current" }, ahead("2027-01", 2000), ahead("2027-02", 300), ahead("2027-03", 2000)];
      expect(trendReadings(months, LINES, "2026-12").map((r) => r.kind)).to.deep.equal(["dip"]);
    });

    it("has no dip when every planned month saves at least half the usual", () => {
      const months = [ahead("2027-01", 2000), ahead("2027-02", 1100), ahead("2027-03", 2000)];
      expect(trendReadings(months, LINES, "2026-12").map((r) => r.kind)).to.deep.equal([]);
    });

    it("keeps the year on a month more than a year back", () => {
      const months = ["2025-10", "2025-11", "2025-12", "2026-01"].map((m) => past(m, 5000, 3200, 3000));
      const spending = trendReadings(months, LINES, "2026-12").find((r) => r.kind === "spending");
      expect(spending.text).to.equal("Spending about $200 a month above plan since October 2025, 4 months running.");
    });
  });

  describe("categoryDrift", () => {
    const FULL = ["2026-09", "2026-10", "2026-11"];
    const rows = (category, bucket, amounts) => amounts.map((amount, i) => ({ month: FULL[i], category, bucket, amount }));

    it("needs the gap every month of the run", () => {
      const actual = rows("Fuel", "Needs", [140 - DRIFT_MIN_GAP + 1, 60, 60]);
      const plan = rows("Fuel", "Needs", [140, 140, 140]);
      expect(categoryDrift(FULL, actual, plan)).to.deep.equal([]);
    });

    it("leaves out unplanned spending under ten dollars a month", () => {
      expect(categoryDrift(FULL, rows("Apps", "Wants", [3, 4, 5]), [])).to.deep.equal([]);
    });

    it("counts a planned category with nothing spent as under plan", () => {
      const [drift] = categoryDrift(FULL, [], rows("Gym", "Wants", [60, 60, 60]));
      expect(drift).to.include({ category: "Gym", kind: "under", average: 0, plan: 60, gap: -60, monthsRunning: 3 });
    });

    it("leaves Savings-bucket categories out", () => {
      expect(categoryDrift(FULL, rows("Investments", "Savings", [500, 500, 500]), [])).to.deep.equal([]);
    });
  });
});
