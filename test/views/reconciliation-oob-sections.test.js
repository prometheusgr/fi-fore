/**
 * #578: the Categories refresh returns Needs Review and the summary cards as
 * hx-swap-oob fragments. The generators set the attribute themselves, so a
 * markup change can't silently drop it and nest the section inside Categories.
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  generateNeedsReviewSection,
} = require("../../dist/views/reconciliation/sections/NeedsReviewSection");
const {
  generateSummarySection,
} = require("../../dist/views/reconciliation/components/SummarySection");

const MONTH = "2026-01";
const NO_REVIEWED = { forecasts: [], transactions: [] };

const openForecast = {
  forecast_id: 1,
  category: "Rent",
  forecasted_amount: -1000,
  frequency: "monthly",
  is_matched: false,
};

const summary = {
  total_forecasted_income: 0,
  total_actual_income: 0,
  income_variance: 0,
  income_variance_percent: 0,
  total_forecasted_expenses: 0,
  total_actual_expenses: 0,
  expenses_variance: 0,
  expenses_variance_percent: 0,
  net_forecasted: 0,
  net_actual: 0,
  net_variance: 0,
  net_variance_percent: 0,
};

const rootOf = (html) => new JSDOM(html).window.document.body.firstElementChild;

describe("Out-of-band reconciliation sections (#578)", () => {
  describe("generateNeedsReviewSection", () => {
    const cases = {
      "with items to review": [[openForecast], []],
      "with nothing left to review": [[], []],
    };

    for (const [name, [forecasts, transactions]] of Object.entries(cases)) {
      it(`marks the section out-of-band when asked, ${name}`, () => {
        const root = rootOf(
          generateNeedsReviewSection(forecasts, transactions, MONTH, [], NO_REVIEWED, {
            outOfBand: true,
          }),
        );

        expect(root.id).to.equal("needs-review-section");
        expect(root.getAttribute("hx-swap-oob")).to.equal("true");
      });

      it(`renders in place by default, ${name}`, () => {
        const root = rootOf(
          generateNeedsReviewSection(forecasts, transactions, MONTH, [], NO_REVIEWED),
        );

        expect(root.id).to.equal("needs-review-section");
        expect(root.hasAttribute("hx-swap-oob")).to.equal(false);
      });
    }
  });

  describe("generateSummarySection", () => {
    it("marks the section out-of-band when asked", () => {
      const root = rootOf(generateSummarySection(summary, { outOfBand: true }));

      expect(root.id).to.equal("summary-section");
      expect(root.getAttribute("hx-swap-oob")).to.equal("true");
    });

    it("renders in place by default", () => {
      const root = rootOf(generateSummarySection(summary));

      expect(root.id).to.equal("summary-section");
      expect(root.hasAttribute("hx-swap-oob")).to.equal(false);
    });
  });
});
