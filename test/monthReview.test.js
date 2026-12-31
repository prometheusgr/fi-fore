// The month in review's rules, from a month's figures (#2631).

const { expect } = require("chai");
const { monthHeadline, reviewLines, missedCharges, ratioRows, yearEffect } = require("../dist/services/monthReview");

const flows = (moneyIn, spent) => ({ moneyIn, spent, saved: moneyIn - spent, savingsRate: moneyIn > 0 ? ((moneyIn - spent) / moneyIn) * 100 : null });

describe("month in review rules (#2631)", function () {
  describe("monthHeadline", function () {
    it("says the month held to plan when it spent the plan or less", function () {
      expect(monthHeadline(flows(8000, 6120), flows(8000, 6400))).to.deep.equal({ kind: "held", spent: 6120, planSpent: 6400, savingsRate: 23.5 });
    });

    it("says the month ran over when it spent past the plan", function () {
      expect(monthHeadline(flows(8000, 6500), flows(8000, 6400)).kind).to.equal("over");
    });

    it("reads the verdict in whole dollars, as the sentence shows them", function () {
      expect(monthHeadline(flows(8000, 6400.4), flows(8000, 6400)).kind).to.equal("held");
      expect(monthHeadline(flows(8000, 6401), flows(8000, 6400)).kind).to.equal("over");
    });

    it("has no verdict without figures, and none against a plan that spends nothing", function () {
      expect(monthHeadline(null, flows(8000, 6400)).kind).to.equal("no-figures");
      expect(monthHeadline(flows(8000, 6500), flows(0, 0)).kind).to.equal("no-plan");
    });
  });

  describe("reviewLines", function () {
    const row = (category, actual, plan, bucket = "Wants") => ({ category, bucket, months: [{ month: "2026-10", actual: 0, plan: 0 }, { month: "2026-11", actual, plan }] });

    it("lists categories over and under plan by $50 or more, largest gap first, tagging an unplanned one", function () {
      const { over, under } = reviewLines(
        [row("Dining", 380, 250), row("Gifts", 120, 0), row("Fuel", 210, 200), row("Groceries", 540, 650, "Needs"), row("Travel", 0, 300)],
        "2026-11",
      );
      expect(over).to.deep.equal([
        { category: "Dining", bucket: "Wants", actual: 380, plan: 250, gap: 130, unplanned: false },
        { category: "Gifts", bucket: "Wants", actual: 120, plan: 0, gap: 120, unplanned: true },
      ]);
      expect(under.map((line) => [line.category, line.gap])).to.deep.equal([["Travel", 300], ["Groceries", 110]]);
    });
  });

  describe("missedCharges", function () {
    const item = (fields) => ({ forecast_id: 1, category: "Streaming", forecasted_amount: -15, frequency: "monthly", is_matched: false, occurrence_month: "2026-11", ...fields });

    it("lists the ended month's charges never seen, reviewed or not, with the day from their last charge", function () {
      const reconciliation = {
        month: "2026-11",
        unmatched_forecasts: [item({ forecast_id: 1, notes: "Netflix" }), item({ forecast_id: 2, category: "Gym", forecasted_amount: -45 })],
        reviewed_forecasts: [item({ forecast_id: 3, title: "Water bill", category: "Utilities", forecasted_amount: -60 })],
      };
      const missed = missedCharges(reconciliation, new Map([[1, "2026-10-31"]]));
      expect(missed).to.deep.equal([
        { name: "Water bill", category: "Utilities", due: null, month: "2026-11", amount: 60, income: false },
        { name: "Gym", category: "Gym", due: null, month: "2026-11", amount: 45, income: false },
        { name: "Netflix", category: "Streaming", due: "2026-11-30", month: "2026-11", amount: 15, income: false },
      ]);
    });

    it("lists money in that never came too, marked as income", function () {
      const reconciliation = { month: "2026-11", unmatched_forecasts: [item({ forecasted_amount: 3000, category: "Salary", title: "Paycheck" })], reviewed_forecasts: [] };
      expect(missedCharges(reconciliation, new Map())).to.deep.equal([{ name: "Paycheck", category: "Salary", due: null, month: "2026-11", amount: 3000, income: true }]);
    });

    it("leaves out category budgets, matched, cancelled and delayed-out items", function () {
      const reconciliation = {
        month: "2026-11",
        unmatched_forecasts: [
          item({ forecast_type: "category", category: "Groceries" }),
          item({ is_matched: true }),
          item({ cancelled: true }),
          item({ delayed_to: "2026-12" }),
        ],
        reviewed_forecasts: [],
      };
      expect(missedCharges(reconciliation, new Map())).to.deep.equal([]);
    });
  });

  describe("ratioRows", function () {
    it("sets each bucket's share against its plan share and the rule's target", function () {
      const month = {
        split: {
          actual: [{ bucket: "Needs", amount: 4000, share: 50 }, { bucket: "Wants", amount: 2120, share: 26.5 }],
          plan: [{ bucket: "Needs", amount: 4100, share: 51.25 }],
        },
      };
      const lines = [{ bucket: "Needs", line: 50 }, { bucket: "Wants", line: 30, colorCode: "#7a3" }];
      expect(ratioRows(month, lines)).to.deep.equal([
        { bucket: "Needs", colorCode: undefined, actual: 50, plan: 51.25, target: 50 },
        { bucket: "Wants", colorCode: "#7a3", actual: 26.5, plan: null, target: 30 },
      ]);
    });
  });

  describe("yearEffect", function () {
    it("moves the year's saved by the month's saved against its plan", function () {
      const year = { year: 2026, total: flows(96000, 80000), plan: flows(96000, 80400) };
      expect(yearEffect(flows(8000, 6120), flows(8000, 6400), year)).to.deep.equal({ year: 2026, change: 280, yearSaved: 16000, yearPlanSaved: 15600 });
    });

    it("has no effect to show without the month's figures", function () {
      expect(yearEffect(null, flows(8000, 6400), { year: 2026, total: flows(1, 1), plan: flows(1, 1) })).to.equal(null);
    });
  });
});
