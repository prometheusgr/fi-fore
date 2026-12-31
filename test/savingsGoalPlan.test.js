const { expect } = require("chai");
const { monthlyToReach, nextContributionMonth, goalProgress } = require("../dist/services/savingsGoalPlan");

// #2301: the monthly amount that reaches a goal, and where the plan's pace leaves it.

describe("savings goal plan (#2301)", () => {
  describe("monthlyToReach", () => {
    it("spreads the amount over every month from the first to the target, both included", () => {
      expect(monthlyToReach(1200, "2027-01", "2027-12")).to.equal(100);
    });

    it("rounds up to the cent, so the months always reach the amount", () => {
      expect(monthlyToReach(1000, "2027-01", "2027-03")).to.equal(333.34);
    });

    it("is the whole amount when the target is the first month", () => {
      expect(monthlyToReach(500, "2027-01", "2027-01")).to.equal(500);
    });

    it("is null when the target is before the first month", () => {
      expect(monthlyToReach(500, "2027-02", "2027-01")).to.equal(null);
    });
  });

  describe("nextContributionMonth", () => {
    it("is this month until this month's contribution is reconciled", () => {
      expect(nextContributionMonth("2027-03", false)).to.equal("2027-03");
      expect(nextContributionMonth("2027-03", true)).to.equal("2027-04");
    });
  });

  describe("goalProgress", () => {
    const planItem = { amount: -100, frequency: "monthly", interval_months: null, end_month: "2027-12" };
    const base = { amount: 1200, saved: 300, contributedThisMonth: false, currentMonth: "2027-04", planItem };

    it("states saved so far, the amount left and the month the plan's pace reaches it", () => {
      expect(goalProgress(base)).to.deep.equal({
        saved: 300,
        left: 900,
        monthlyPace: 100,
        reachedMonth: "2027-12",
        status: "on-pace",
        planEndMonth: "2027-12",
      });
    });

    it("counts from next month once this month's contribution is in", () => {
      const progress = goalProgress({ ...base, saved: 400, contributedThisMonth: true });
      expect(progress.reachedMonth).to.equal("2027-12");
      expect(progress.left).to.equal(800);
    });

    it("says when the plan item ends before the goal is reached", () => {
      const progress = goalProgress({ ...base, planItem: { ...planItem, amount: -50 } });
      expect(progress.status).to.equal("past-plan-end");
      expect(progress.reachedMonth).to.equal("2028-09");
    });

    it("is reached once saved so far covers the amount", () => {
      const progress = goalProgress({ ...base, saved: 1250 });
      expect(progress).to.include({ left: 0, status: "reached", reachedMonth: null });
    });

    it("has no pace when its plan item is gone", () => {
      const progress = goalProgress({ ...base, planItem: null });
      expect(progress).to.include({ status: "no-plan-item", monthlyPace: null, reachedMonth: null });
    });

    it("has no pace when the plan item rounds to less than a cent a month", () => {
      const progress = goalProgress({ ...base, planItem: { ...planItem, amount: -0.004 } });
      expect(progress).to.include({ status: "no-plan-item", reachedMonth: null });
    });

    it("spreads a quarterly plan item over its months", () => {
      const progress = goalProgress({ ...base, planItem: { ...planItem, amount: -300, frequency: "quarterly", end_month: null } });
      expect(progress.monthlyPace).to.equal(100);
      expect(progress.reachedMonth).to.equal("2027-12");
    });
  });
});
