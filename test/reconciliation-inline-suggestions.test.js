/**
 * Unit tests for inline match suggestion helpers in NeedsReviewSection
 *
 * Tests:
 * - buildTopSuggestionMap: builds a Map<occurrence key, bestSuggestion>
 * - sortForecastsByConfidence: sorts forecasts by top suggestion confidence descending
 * - generateNeedsReviewSection: renders inline suggestion HTML with Top Match column
 */

const { expect } = require("chai");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");
const { sortForecastsByConfidence } = require("../dist/services/needsReviewGroups");
const { buildTopSuggestionMap } = require("../dist/services/suggestedMatches");
const { occurrenceKey } = require("../dist/models/Reconciliation");

describe("Inline Match Suggestions", () => {
  // ============================================
  // buildTopSuggestionMap
  // ============================================

  describe("buildTopSuggestionMap", () => {
    it("should return empty map for empty suggestions", () => {
      const map = buildTopSuggestionMap([]);
      expect(map.size).to.equal(0);
    });

    it("should map each forecast_item_id to its first (best) suggestion", () => {
      const suggestions = [
        { forecast_item_id: 1, transaction_id: 10, confidence: 90, reason: "same category", forecast_category: "Food", forecast_amount: -50, transaction_date: "2026-01-15", transaction_description: "Grocery Store", transaction_amount: -48, amount_difference: 2 },
        { forecast_item_id: 1, transaction_id: 11, confidence: 60, reason: "similar amount", forecast_category: "Food", forecast_amount: -50, transaction_date: "2026-01-20", transaction_description: "Restaurant", transaction_amount: -45, amount_difference: 5 },
        { forecast_item_id: 2, transaction_id: 12, confidence: 75, reason: "same category", forecast_category: "Utilities", forecast_amount: -100, transaction_date: "2026-01-10", transaction_description: "Electric Co", transaction_amount: -95, amount_difference: 5 },
      ];

      const map = buildTopSuggestionMap(suggestions);

      expect(map.size).to.equal(2);
      // Forecast 1 should get the 90% suggestion (first one), not the 60%
      expect(map.get(occurrenceKey(1)).confidence).to.equal(90);
      expect(map.get(occurrenceKey(1)).transaction_id).to.equal(10);
      // Forecast 2 should get its only suggestion
      expect(map.get(occurrenceKey(2)).confidence).to.equal(75);
      expect(map.get(occurrenceKey(2)).transaction_id).to.equal(12);
    });

    it("should handle single suggestion per forecast", () => {
      const suggestions = [
        { forecast_item_id: 5, transaction_id: 50, confidence: 55, reason: "similar", forecast_category: "Cat", forecast_amount: -30, transaction_date: "2026-01-01", transaction_description: "Desc", transaction_amount: -28, amount_difference: 2 },
      ];

      const map = buildTopSuggestionMap(suggestions);
      expect(map.size).to.equal(1);
      expect(map.get(occurrenceKey(5)).confidence).to.equal(55);
    });
  });

  // ============================================
  // sortForecastsByConfidence
  // ============================================

  describe("sortForecastsByConfidence", () => {
    const makeForecast = (id) => ({
      forecast_id: id,
      category: "Cat" + id,
      forecasted_amount: -100,
      frequency: "monthly",
      is_matched: false,
    });

    it("should sort forecasts by confidence descending", () => {
      const forecasts = [makeForecast(1), makeForecast(2), makeForecast(3)];

      const suggestionMap = new Map();
      suggestionMap.set(occurrenceKey(1), { confidence: 60 });
      suggestionMap.set(occurrenceKey(2), { confidence: 90 });
      suggestionMap.set(occurrenceKey(3), { confidence: 75 });

      const sorted = sortForecastsByConfidence(forecasts, suggestionMap);

      expect(sorted[0].forecast_id).to.equal(2); // 90%
      expect(sorted[1].forecast_id).to.equal(3); // 75%
      expect(sorted[2].forecast_id).to.equal(1); // 60%
    });

    it("should put forecasts without suggestions at the bottom", () => {
      const forecasts = [makeForecast(1), makeForecast(2), makeForecast(3)];

      const suggestionMap = new Map();
      // Only forecast 2 has a suggestion
      suggestionMap.set(occurrenceKey(2), { confidence: 80 });

      const sorted = sortForecastsByConfidence(forecasts, suggestionMap);

      expect(sorted[0].forecast_id).to.equal(2); // 80% - only one with suggestion
      // Forecasts 1 and 3 have no suggestion (confidence -1), order between them is stable
      const noSuggestionIds = [sorted[1].forecast_id, sorted[2].forecast_id];
      expect(noSuggestionIds).to.include(1);
      expect(noSuggestionIds).to.include(3);
    });

    it("should not mutate the original array", () => {
      const forecasts = [makeForecast(3), makeForecast(1), makeForecast(2)];
      const originalOrder = forecasts.map((f) => f.forecast_id);

      const suggestionMap = new Map();
      suggestionMap.set(occurrenceKey(1), { confidence: 90 });

      sortForecastsByConfidence(forecasts, suggestionMap);

      // Original array should be unchanged
      expect(forecasts.map((f) => f.forecast_id)).to.deep.equal(originalOrder);
    });

    it("should handle empty forecasts array", () => {
      const sorted = sortForecastsByConfidence([], new Map());
      expect(sorted).to.deep.equal([]);
    });

    it("should handle all forecasts having same confidence", () => {
      const forecasts = [makeForecast(1), makeForecast(2), makeForecast(3)];

      const suggestionMap = new Map();
      suggestionMap.set(occurrenceKey(1), { confidence: 80 });
      suggestionMap.set(occurrenceKey(2), { confidence: 80 });
      suggestionMap.set(occurrenceKey(3), { confidence: 80 });

      const sorted = sortForecastsByConfidence(forecasts, suggestionMap);
      expect(sorted).to.have.length(3);
    });
  });

  // ============================================
  // generateNeedsReviewSection - HTML output
  // ============================================

  describe("generateNeedsReviewSection", () => {
    const makeUnmatchedForecast = (id, category, amount) => ({
      forecast_id: id,
      category,
      forecasted_amount: amount,
      frequency: "monthly",
      notes: "Note for " + category,
      is_matched: false,
    });

    it("should list plan lines on the shared row, with no table header (#2046)", () => {
      const forecasts = [makeUnmatchedForecast(1, "Food", -50)];
      const transactions = [];

      const html = generateNeedsReviewSection(forecasts, transactions, "2026-01");

      expect(html).to.include('data-testid="unmatched-forecast-rows"');
      expect(html).not.to.include("<thead>");
    });

    it("should render inline suggestion with Confirm button when suggestions provided", () => {
      const forecasts = [makeUnmatchedForecast(1, "Food", -50)];
      const transactions = [];
      const suggestions = [
        {
          forecast_item_id: 1,
          transaction_id: 10,
          confidence: 85,
          reason: "same category, similar amount",
          forecast_category: "Food",
          forecast_amount: -50,
          transaction_date: "2026-01-15",
          transaction_description: "Grocery Store Purchase",
          transaction_amount: -48,
          amount_difference: 2,
        },
      ];

      const html = generateNeedsReviewSection(forecasts, transactions, "2026-01", suggestions);

      expect(html).to.include("Grocery Store Purchase");
      expect(html).to.include("btn-confirm-inline");
      expect(html).to.include('data-action="confirm-inline-match"');
      expect(html).to.include("85%");
      expect(html).to.include("confidence-medium"); // 70-89 = medium
    });

    it("should show high confidence badge for 90%+ matches", () => {
      const forecasts = [makeUnmatchedForecast(1, "Food", -50)];
      const suggestions = [
        {
          forecast_item_id: 1,
          transaction_id: 10,
          confidence: 95,
          reason: "same category, very similar amount",
          forecast_category: "Food",
          forecast_amount: -50,
          transaction_date: "2026-01-15",
          transaction_description: "Grocery",
          transaction_amount: -50,
          amount_difference: 0,
        },
      ];

      const html = generateNeedsReviewSection(forecasts, [], "2026-01", suggestions);

      expect(html).to.include("confidence-high");
      expect(html).to.include("95%");
    });

    it("should say 'No match yet' when no suggestion exists for a forecast", () => {
      const forecasts = [makeUnmatchedForecast(1, "Food", -50)];

      const html = generateNeedsReviewSection(forecasts, [], "2026-01", []);

      expect(html).to.include('<span data-testid="txn-row-match">No match yet</span>');
    });

    it("should sort forecasts by confidence in rendered output", () => {
      const forecasts = [
        makeUnmatchedForecast(1, "Low Match", -50),
        makeUnmatchedForecast(2, "High Match", -100),
        makeUnmatchedForecast(3, "No Match", -30),
      ];
      const suggestions = [
        {
          forecast_item_id: 2,
          transaction_id: 20,
          confidence: 92,
          reason: "exact",
          forecast_category: "High Match",
          forecast_amount: -100,
          transaction_date: "2026-01-15",
          transaction_description: "High Txn",
          transaction_amount: -100,
          amount_difference: 0,
        },
        {
          forecast_item_id: 1,
          transaction_id: 10,
          confidence: 55,
          reason: "weak",
          forecast_category: "Low Match",
          forecast_amount: -50,
          transaction_date: "2026-01-15",
          transaction_description: "Low Txn",
          transaction_amount: -40,
          amount_difference: 10,
        },
      ];

      const html = generateNeedsReviewSection(forecasts, [], "2026-01", suggestions);

      // "High Match" (92%) should appear before "Low Match" (55%)
      // "No Match" (no suggestion) should appear last
      const highPos = html.indexOf("High Match");
      const lowPos = html.indexOf("Low Match");
      const noPos = html.indexOf("No Match");

      expect(highPos).to.be.lessThan(lowPos);
      expect(lowPos).to.be.lessThan(noPos);
    });

    it("should still offer Find Match, under Other, alongside inline suggestion", () => {
      const forecasts = [makeUnmatchedForecast(1, "Food", -50)];
      const suggestions = [
        {
          forecast_item_id: 1,
          transaction_id: 10,
          confidence: 80,
          reason: "good match",
          forecast_category: "Food",
          forecast_amount: -50,
          transaction_date: "2026-01-15",
          transaction_description: "Store",
          transaction_amount: -48,
          amount_difference: 2,
        },
      ];

      const html = generateNeedsReviewSection(forecasts, [], "2026-01", suggestions);

      // Confirm leads; the match dialog stays one menu item away (#2356)
      expect(html).to.include("btn-confirm-inline");
      expect(html).to.match(/role="menuitem"[^>]*data-action="open-match-modal"[^>]*data-match-type="forecast"/);
    });

    it("should render all reconciled message when no unmatched items", () => {
      const html = generateNeedsReviewSection([], [], "2026-01", []);

      expect(html).to.include("All plan items reconciled");
      expect(html).not.to.include("Top Match");
    });

    it("names a long suggested transaction in full on the shared row", () => {
      const forecasts = [makeUnmatchedForecast(1, "Food", -50)];
      const longDesc = "This is a very long transaction description that should be truncated";
      const suggestions = [
        {
          forecast_item_id: 1,
          transaction_id: 10,
          confidence: 80,
          reason: "match",
          forecast_category: "Food",
          forecast_amount: -50,
          transaction_date: "2026-01-15",
          transaction_description: longDesc,
          transaction_amount: -48,
          amount_difference: 2,
        },
      ];

      const html = generateNeedsReviewSection(forecasts, [], "2026-01", suggestions);

      // Truncation went with the shared row (#2046); the old "..." check only ever matched the match modal's "Loading...".
      expect(html).to.include(`Top match: Jan 15 · ${longDesc}`);
    });
  });
});
