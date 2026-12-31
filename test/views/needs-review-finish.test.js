const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  generateNeedsReviewSection,
} = require("../../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-01";

const openItem = { forecast_id: 9, category: "Rent", forecasted_amount: -1000, frequency: "monthly", is_matched: false };
const reviewed = {
  forecasts: [{ ...openItem, forecast_id: 3, reviewed: true }],
  transactions: [],
};

function render(unmatchedForecasts, reviewedItems = { forecasts: [], transactions: [] }) {
  return new JSDOM(generateNeedsReviewSection(unmatchedForecasts, [], MONTH, [], reviewedItems)).window
    .document;
}

describe("Needs Review finish: on to the month view (#855)", () => {
  for (const [name, items] of [
    ["every item is matched", undefined],
    ["every item is matched or reviewed", reviewed],
  ]) {
    it(`offers one primary link to the Month page when ${name}`, () => {
      const doc = render([], items);
      const action = doc.querySelector('[data-testid="empty-state-action"]');

      expect(doc.querySelectorAll('[data-testid="empty-state-action"]')).to.have.length(1);
      expect(action.textContent.trim()).to.equal("See month over month");
      expect(action.getAttribute("href")).to.equal("/api/month");
      expect(action.getAttribute("hx-get")).to.equal(action.getAttribute("href"));
      expect(action.classList.contains("btn-primary")).to.equal(true);
    });
  }

  it("keeps the one-line message for reviewed items", () => {
    const message = render([], reviewed).querySelector('[data-testid="empty-state"] p').textContent.trim();

    expect(message).to.equal("Nothing left to review: every item is matched or reviewed.");
  });

  it("offers no way out while items still need review", () => {
    expect(render([openItem]).querySelector('[data-testid="empty-state-action"]')).to.equal(null);
  });
});
