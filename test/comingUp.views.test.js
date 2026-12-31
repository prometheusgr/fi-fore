// #1015: Mix names a large plan item, plan badges stay neutral.
const { expect } = require("chai");
const { pinTimezone } = require("./helpers/pinTimezone");
const { renderMonthMixView } = require("../dist/views/MonthMixView");

const tax = { forecastId: 1, month: "2026-12", label: "Property tax", category: "Taxes", amount: 3200, frequency: "yearly" };

describe("Coming up views (#1015)", () => {
  pinTimezone("America/Chicago");

  describe("Mix", () => {
    const { mixVerdict } = require("../dist/services/monthMixForecast");
    // The service hands each summary its verdict (#1723).
    const summary = (label, needs) => {
      const ratios = [
        { categoryName: "Needs", targetPercentage: 50, actualPercentage: needs, variance: needs - 50, colorCode: "#dc3545" },
        { categoryName: "Wants", targetPercentage: 30, actualPercentage: 40, variance: 10, colorCode: "#ffc107" },
        { categoryName: "Savings", targetPercentage: 20, actualPercentage: 60 - needs, variance: 40 - needs, colorCode: "#28a745" },
      ];
      return { period: "2026-12_2026-12", periodLabel: label, ratios, averageIncome: 4000, monthsIncluded: 1, verdict: mixVerdict(ratios) };
    };

    it("names an irregular item that is a large share of a planned bucket", () => {
      const html = renderMonthMixView({
        ruleActive: true, month: "2026-12", actual: null, plan: summary("Plan", 60), room: [],
        planDrivers: [{ ...tax, bucket: "Needs" }],
      });
      const plan = html.slice(html.indexOf('data-testid="mix-plan"'));
      expect(plan).to.match(/data-testid="mix-plan-driver"[^>]*>[^<]*Needs includes Property tax \$3,200(\.00)?, yearly/);
    });

    it("styles the plan's badge as neutral, never the danger color", () => {
      const html = renderMonthMixView({
        ruleActive: true, month: "2026-12", actual: null, plan: summary("Plan", 70), room: [],
      });
      const plan = html.slice(html.indexOf('data-testid="mix-plan"'));
      expect(plan).to.include("status-planned");
      expect(plan).not.to.match(/status-(alert|warning)/);
      expect(plan).not.to.include("⚠");
    });

    it("keeps the warning on actuals", () => {
      const html = renderMonthMixView({
        ruleActive: true, month: "2026-12", actual: summary("Actual", 70), plan: null, room: [],
      });
      const actual = html.slice(html.indexOf('data-testid="mix-actual"'), html.indexOf('data-testid="mix-no-plan"'));
      expect(actual).to.match(/status-(alert|warning)/);
    });
  });
});
