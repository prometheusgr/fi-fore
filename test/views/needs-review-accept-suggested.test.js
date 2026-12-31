/**
 * #506: rows Accept all would link carry a Suggested badge; the Match suggested group header offers
 * Accept all (N) when more than one row qualifies.
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  generateNeedsReviewSection,
} = require("../../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-03";

const forecast = (id) => ({
  forecast_id: id,
  category: "Streaming",
  forecasted_amount: -15,
  frequency: "monthly",
  notes: `note-${id}`,
  is_matched: false,
});

const suggestion = (forecastId, transactionId, confidence, bulkAcceptable = confidence >= 90) => ({
  forecast_item_id: forecastId,
  transaction_id: transactionId,
  confidence,
  reason: "same category",
  forecast_category: "Streaming",
  forecast_amount: -15,
  transaction_date: "2026-03-05",
  transaction_description: `Charge ${transactionId}`,
  transaction_amount: -15,
  amount_difference: 0,
  bulk_acceptable: bulkAcceptable,
});

const transaction = (id) => ({
  transaction_id: id,
  date: "2026-03-05",
  account: "Chase Sapphire",
  account_type: "credit",
  description: `Charge ${id}`,
  amount: -15,
  category: "Streaming",
  is_matched: false,
});

// A suggestion's charge is listed, so its row sits in Match suggested (#2338).
function render(forecasts, suggestions) {
  const transactions = suggestions.map((s) => transaction(s.transaction_id));
  const html = generateNeedsReviewSection(forecasts, transactions, MONTH, suggestions);
  return new JSDOM(html).window.document;
}

const rowOf = (doc, forecastId) =>
  doc.querySelector(`.btn-confirm-inline[data-forecast-id="${forecastId}"]`).closest('[data-testid="txn-row"]');

describe("Needs Review accept all suggested (#506)", () => {
  it("badges only the rows Accept all would link", () => {
    const doc = render([forecast(1), forecast(2)], [suggestion(1, 11, 100), suggestion(2, 12, 80)]);

    expect(rowOf(doc, 1).querySelector('[data-testid="suggested-badge"]')).to.not.equal(null);
    expect(rowOf(doc, 2).querySelector('[data-testid="suggested-badge"]')).to.equal(null);
    expect(rowOf(doc, 2).querySelector(".btn-confirm-inline")).to.not.equal(null);
  });

  it("offers Accept all with the count when more than one row is suggested", () => {
    const doc = render(
      [forecast(1), forecast(2), forecast(3)],
      [suggestion(1, 11, 100), suggestion(2, 12, 95), suggestion(3, 13, 80)],
    );
    const button = doc.querySelector('[data-testid="accept-suggested-matches"]');

    expect(button).to.not.equal(null);
    expect(button.textContent.trim()).to.equal("Accept all (2)");
    expect(button.closest('[data-testid="review-group-actions"]')).to.not.equal(null);
    expect(button.closest('[data-testid="review-group-suggested"]')).to.not.equal(null);
    expect(doc.querySelector(".needs-review-actions-bar [data-testid=\"accept-suggested-matches\"]")).to.equal(null);
    expect(button.dataset.action).to.equal("accept-suggested-matches");
    expect(button.dataset.month).to.equal(MONTH);
    expect(button.getAttribute("onclick")).to.equal(null);
    expect(button.classList.contains("btn-primary")).to.equal(false);
  });

  it("takes the bulk-safe flag from the data, not its own rule", () => {
    const doc = render([forecast(1), forecast(2)], [suggestion(1, 11, 100, false), suggestion(2, 12, 100, false)]);

    expect(doc.querySelector('[data-testid="suggested-badge"]')).to.equal(null);
    expect(doc.querySelector('[data-testid="accept-suggested-matches"]')).to.equal(null);
  });

  it("leaves a single suggested row to its own Confirm", () => {
    const doc = render([forecast(1)], [suggestion(1, 11, 100)]);

    expect(doc.querySelector('[data-testid="accept-suggested-matches"]')).to.equal(null);
    expect(rowOf(doc, 1).querySelector('[data-testid="suggested-badge"]')).to.not.equal(null);
  });

  it("marks the badged rows' Confirm buttons as the pairs Accept all sends", () => {
    const doc = render([forecast(1), forecast(2)], [suggestion(1, 11, 100), suggestion(2, 12, 95)]);
    const pairs = [...doc.querySelectorAll('.btn-confirm-inline[data-suggested="true"]')].map((b) => [
      b.dataset.forecastId,
      b.dataset.transactionId,
    ]);

    expect(pairs).to.deep.equal([
      ["1", "11"],
      ["2", "12"],
    ]);
  });
});
