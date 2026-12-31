const { expect } = require("chai");
const { MatchingService } = require("../dist/services/MatchingService");
const {
  buildTopSuggestionMap,
  MIN_SUGGESTION_CONFIDENCE,
} = require("../dist/services/suggestedMatches");

const forecast = (id, category, amount, notes) => ({
  forecast_id: id,
  category,
  forecasted_amount: amount,
  frequency: "monthly",
  notes,
  is_matched: false,
});
const transaction = (id, category, amount, description) => ({
  transaction_id: id,
  date: "2026-03-05",
  account: "Checking",
  description,
  amount,
  category,
  is_matched: false,
});

const buildReconciliation = () => {
  const forecasts = [
    forecast(1, "Rent", -2100, "Landlord"),
    forecast(2, "Pool", -165, "Blue Lagoon Pools"),
    forecast(3, "Tie", -40, "Streaming"),
    forecast(4, "Nothing", -7, "Unmatched thing"),
  ];
  const transactions = [
    transaction(10, "Rent", -2100, "Landlord rent"),
    transaction(11, "Pool", -165, "Blue Lagoon Pools Service"),
    transaction(12, "Pool", -160, "Pool store"),
    transaction(13, "Tie", -40, "Streaming A"),
    transaction(14, "Tie", -40, "Streaming B"),
    transaction(15, "Food", -3, "Coffee"),
  ];
  return {
    forecast_items: forecasts,
    transactions,
    unmatched_forecasts: forecasts,
    unmatched_transactions: transactions,
  };
};

describe("MatchingService.generateShownSuggestions", () => {
  const service = new MatchingService(null, null, null, {
    getAllDescendantCategoryNames: async () => [],
  });

  it("keeps only each forecast's top-confidence candidates, at or above the display floor", async () => {
    const shown = await service.generateShownSuggestions(buildReconciliation());
    const full = await service.generateMatchSuggestions(buildReconciliation());

    expect(shown.length).to.be.lessThan(full.length);
    const perForecast = new Map();
    for (const s of shown) {
      expect(s.confidence).to.be.at.least(MIN_SUGGESTION_CONFIDENCE);
      perForecast.set(s.forecast_item_id, (perForecast.get(s.forecast_item_id) ?? 0) + 1);
      const best = Math.max(
        ...full.filter((f) => f.forecast_item_id === s.forecast_item_id).map((f) => f.confidence),
      );
      expect(s.confidence).to.equal(best);
    }
    expect(perForecast.get(3)).to.equal(2);
  });

  it("renders the same Needs Review rows and bulk-accept flags as the full list", async () => {
    const shown = await service.generateShownSuggestions(buildReconciliation());
    const full = await service.generateMatchSuggestions(buildReconciliation());
    const tops = (list) => [...buildTopSuggestionMap(list).entries()];
    const withoutEvidence = ({ evidence: _evidence, ...s }) => s;

    expect(tops(shown.map(withoutEvidence))).to.deep.equal(tops(full));
    expect(shown.filter((s) => s.bulk_acceptable).map(withoutEvidence)).to.deep.equal(
      full.filter((s) => s.bulk_acceptable && shown.some((x) => x.forecast_item_id === s.forecast_item_id && x.transaction_id === s.transaction_id)),
    );
  });

  it("carries the scorer's evidence on each suggestion, so the row says why (#2383)", async () => {
    const shown = await service.generateShownSuggestions(buildReconciliation());
    const pool = shown.find((s) => s.forecast_item_id === 2);

    const words = ["blue", "lagoon", "pools"];
    expect(pool.evidence.amountGap).to.equal(0);
    expect(pool.evidence.name).to.deep.include({ charge: words, plan: words, scored: true });
    expect(pool.evidence.name.chargeRuns.map((r) => r.word)).to.deep.equal(words);
    expect(pool.evidence.name.planRuns.map((r) => r.word)).to.deep.equal(words);
  });

  it("leaves evidence off the full list, which no row renders", async () => {
    const full = await service.generateMatchSuggestions(buildReconciliation());
    expect(full.filter((s) => s.evidence)).to.have.length(0);
  });

  it("skips evidence for a caller that only counts rows", async () => {
    const shown = await service.generateShownSuggestions(buildReconciliation(), { withEvidence: false });
    expect(shown.length).to.be.above(0);
    expect(shown.filter((s) => s.evidence)).to.have.length(0);
  });
});
