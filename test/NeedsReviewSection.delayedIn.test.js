const { expect } = require("chai");
const {
  generateNeedsReviewSection,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2025-02";

const forecast = (overrides = {}) => ({
  forecast_id: 7,
  occurrence_month: MONTH,
  category: "Restaurants",
  forecasted_amount: -100,
  frequency: "monthly",
  is_matched: false,
  ...overrides,
});

const suggestion = (occurrenceMonth, transactionId) => ({
  forecast_item_id: 7,
  occurrence_month: occurrenceMonth,
  transaction_id: transactionId,
  confidence: 80,
  reason: "same category",
  forecast_category: "Restaurants",
  forecast_amount: -100,
  transaction_date: "2025-02-03",
  transaction_description: `Bistro ${transactionId}`,
  transaction_amount: -100,
  amount_difference: 0,
});

const render = (forecasts, suggestions = []) =>
  generateNeedsReviewSection(forecasts, [], MONTH, suggestions);

const rowFor = (html, occurrenceMonth) =>
  html
    .split('data-testid="txn-row" data-kind="plan"')
    .slice(1)
    .find((row) =>
      occurrenceMonth
        ? row.includes(`data-occurrence-month="${occurrenceMonth}"`)
        : !row.includes("data-occurrence-month"),
    );

describe("NeedsReviewSection - occurrence delayed into the month (#447)", () => {
  const html = render(
    [forecast(), forecast({ occurrence_month: "2025-01", delayed_from: "2025-01" })],
    [suggestion(MONTH, 1), suggestion("2025-01", 2)],
  );

  it("labels the delayed-in row with where it came from", () => {
    expect(rowFor(html, "2025-01")).to.include("Delayed from");
    expect(rowFor(html, null)).to.not.include("Delayed from");
  });

  it("carries the occurrence on the delayed-in row's match controls and checkbox", () => {
    const row = rowFor(html, "2025-01");
    expect(row).to.match(/class="forecast-checkbox"[^>]*data-occurrence-month="2025-01"/);
    expect(row).to.match(/data-action="open-match-modal"[^>]*data-occurrence-month="2025-01"/);
  });

  it("each row confirms its own occurrence's suggestion", () => {
    expect(rowFor(html, "2025-01")).to.match(
      /data-action="confirm-inline-match"[\s\S]*?data-transaction-id="2"[\s\S]*?data-occurrence-month="2025-01"/,
    );
    const own = rowFor(html, null);
    expect(own).to.match(/data-action="confirm-inline-match"[\s\S]*?data-transaction-id="1"/);
  });

});

describe("NeedsReviewSection - delay and cancel per occurrence (#1006)", () => {
  const html = render([forecast(), forecast({ occurrence_month: "2025-01", delayed_from: "2025-01" })]);
  const delayed = rowFor(html, "2025-01");
  const own = rowFor(html, null);

  it("offers delay and cancel on the delayed-in row, naming its occurrence", () => {
    expect(delayed).to.match(/data-action="show-delay-options"[^>]*data-occurrence-month="2025-01"/);
    expect(delayed).to.match(/data-action="show-cancel-options"[^>]*data-occurrence-month="2025-01"/);
    expect(delayed).to.not.include("Already delayed here");
  });

  it("names the month on the delay button; the controller builds the form on first use (#592)", () => {
    expect(delayed).to.match(/data-action="show-delay-options"[^>]*data-month="2025-02"/);
    expect(delayed).to.not.include("delay-edit");
    expect(own).to.not.match(/data-action="show-delay-options"[^>]*data-occurrence-month/);
  });
});
