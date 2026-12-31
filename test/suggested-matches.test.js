const { expect } = require("chai");
const {
  BULK_ACCEPT_MIN_CONFIDENCE,
  bulkAcceptableSuggestions,
} = require("../dist/services/suggestedMatches");

const suggestion = (forecastId, transactionId, confidence, occurrenceMonth) => ({
  forecast_item_id: forecastId,
  occurrence_month: occurrenceMonth,
  transaction_id: transactionId,
  confidence,
  reason: "same category, very similar amount",
  forecast_category: "Streaming",
  forecast_amount: -15,
  transaction_date: "2026-03-05",
  transaction_description: "Netflix",
  transaction_amount: -15,
  amount_difference: 0,
});

const pairs = (list) => list.map((s) => [s.forecast_item_id, s.transaction_id]);

describe("Bulk-acceptable suggested matches (#506)", () => {
  it("names the bulk accept floor as 90, the three-star bucket", () => {
    expect(BULK_ACCEPT_MIN_CONFIDENCE).to.equal(90);
  });

  it("takes each row's top suggestion at or above the floor and leaves weaker ones to the row", () => {
    const accepted = bulkAcceptableSuggestions([
      suggestion(1, 11, BULK_ACCEPT_MIN_CONFIDENCE),
      suggestion(2, 12, BULK_ACCEPT_MIN_CONFIDENCE - 1),
    ]);
    expect(pairs(accepted)).to.deep.equal([[1, 11]]);
  });

  it("uses only the top suggestion of a row, never its runner-up", () => {
    const accepted = bulkAcceptableSuggestions([
      suggestion(1, 11, 100),
      suggestion(1, 12, 95),
    ]);
    expect(pairs(accepted)).to.deep.equal([[1, 11]]);
  });

  it("skips a row whose top two suggestions tie", () => {
    const accepted = bulkAcceptableSuggestions([
      suggestion(1, 11, 95),
      suggestion(1, 12, 95),
    ]);
    expect(accepted).to.deep.equal([]);
  });

  it("skips a transaction shown as the top match of two rows", () => {
    const accepted = bulkAcceptableSuggestions([
      suggestion(1, 11, 100),
      suggestion(2, 11, 60),
      suggestion(3, 13, 100),
    ]);
    expect(pairs(accepted)).to.deep.equal([[3, 13]]);
  });

  it("ignores a hidden suggestion when checking whether a transaction is shared", () => {
    const accepted = bulkAcceptableSuggestions([
      suggestion(1, 11, 100),
      suggestion(2, 11, 40),
    ]);
    expect(pairs(accepted)).to.deep.equal([[1, 11]]);
  });

  it("treats a delayed-in occurrence as its own row", () => {
    const accepted = bulkAcceptableSuggestions([
      suggestion(1, 11, 100),
      suggestion(1, 12, 100, "2026-02"),
    ]);
    expect(pairs(accepted)).to.deep.equal([
      [1, 11],
      [1, 12],
    ]);
  });
});
