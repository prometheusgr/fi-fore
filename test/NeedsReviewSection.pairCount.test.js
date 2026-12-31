const { expect } = require("chai");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const month = "2026-11";
const forecast = (id) => ({
  forecast_id: id, category: "Rent", forecasted_amount: -2100, frequency: "monthly", notes: `n${id}`, is_matched: false,
});
const txn = (id) => ({
  transaction_id: id, date: "2026-11-05", account: "Checking", description: `T${id}`, amount: -2100, category: "Rent", is_matched: false,
});
const suggestion = (forecastId, transactionId, extra = {}) => ({
  forecast_item_id: forecastId, transaction_id: transactionId, confidence: 95, reason: "match",
  forecast_category: "Rent", forecast_amount: -2100, transaction_date: "2026-11-05",
  transaction_description: `T${transactionId}`, transaction_amount: -2100, amount_difference: 0,
  bulk_acceptable: true, ...extra,
});

const heading = (html) => (html.match(/Needs Review \((\d+) items\)/) || [])[1];

describe("Needs Review heading counts decisions (#2311)", () => {
  it("counts a suggested pair once", () => {
    const html = generateNeedsReviewSection(
      [forecast(1), forecast(2)], [txn(11), txn(12)], month, [suggestion(1, 11)],
    );
    expect(heading(html)).to.equal("3");
  });

  it("counts a non-bulk top suggestion once too", () => {
    const html = generateNeedsReviewSection(
      [forecast(1)], [txn(11)], month, [suggestion(1, 11, { bulk_acceptable: false })],
    );
    expect(heading(html)).to.equal("1");
  });

  it("counts two forecasts competing for one transaction as two decisions", () => {
    const html = generateNeedsReviewSection(
      [forecast(1), forecast(2)], [txn(11)], month, [suggestion(1, 11), suggestion(2, 11)],
    );
    expect(heading(html)).to.equal("2");
  });

  it("ignores a suggestion whose transaction is not in the list", () => {
    const html = generateNeedsReviewSection([forecast(1)], [], month, [suggestion(1, 11)]);
    expect(heading(html)).to.equal("1");
  });
});
