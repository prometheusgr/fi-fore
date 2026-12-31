const { expect } = require("chai");
const {
  generateNeedsReviewSection,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");
const {
  buildTopSuggestionMap,
  MIN_SUGGESTION_CONFIDENCE,
} = require("../dist/services/suggestedMatches");
const { occurrenceKey } = require("../dist/models/Reconciliation");

const suggestion = (confidence, id = 1) => ({
  forecast_item_id: id,
  transaction_id: 10 + id,
  confidence,
  reason: "amount only",
  forecast_category: "Savings",
  forecast_amount: -2100,
  transaction_date: "2026-03-05",
  transaction_description: "Rent",
  transaction_amount: -2100,
  amount_difference: 0,
});

const forecast = (id) => ({
  forecast_id: id,
  category: "Savings",
  forecasted_amount: -2100,
  frequency: "monthly",
  notes: `note-${id}`,
  is_matched: false,
});

const transaction = {
  transaction_id: 99,
  date: "2026-03-05",
  account: "Checking",
  description: "Coffee",
  amount: -4,
  category: "Food",
  is_matched: false,
};

const rows = (html, kind) =>
  html
    .split("<li ")
    .filter((r) => r.includes(`data-kind="${kind}"`))
    .map((r) => r.slice(0, r.indexOf("</li>")));
const primaries = (row) =>
  (row.replace(/<div class="delay-edit"[\s\S]*?<\/form>|<div class="delay-edit"[\s\S]*$/, "").match(/btn-primary/g) || []).length;

describe("Needs Review suggestion floor (#1021)", () => {
  it("names the floor as 50", () => {
    expect(MIN_SUGGESTION_CONFIDENCE).to.equal(50);
  });

  it("drops suggestions below the floor and keeps those at it", () => {
    const map = buildTopSuggestionMap([
      suggestion(MIN_SUGGESTION_CONFIDENCE - 1, 1),
      suggestion(MIN_SUGGESTION_CONFIDENCE, 2),
    ]);
    expect(map.has(occurrenceKey(1))).to.equal(false);
    expect(map.get(occurrenceKey(2)).confidence).to.equal(MIN_SUGGESTION_CONFIDENCE);
  });

  it("shows no top match for a 17% suggestion", () => {
    const html = generateNeedsReviewSection([forecast(1)], [], "2026-03", [suggestion(17)]);
    expect(html).to.not.include("17%");
    expect(html).to.include("No match yet");
  });

  it("offers no Create Forecast on a forecast row", () => {
    const html = generateNeedsReviewSection([forecast(1)], [], "2026-03", [suggestion(80)]);
    const row = rows(html, "plan")[0];
    expect(row).to.not.include("Create plan item");
    expect(row).to.not.include("create-forecast");
  });

  it("makes Confirm the only primary when a suggestion is shown", () => {
    const html = generateNeedsReviewSection([forecast(1)], [], "2026-03", [suggestion(80)]);
    const row = rows(html, "plan")[0];
    expect(primaries(row)).to.equal(1);
    expect(row).to.match(/class="[^"]*btn-primary[^"]*btn-confirm-inline|class="[^"]*btn-confirm-inline[^"]*btn-primary/);
  });

  it("makes Find Match the only primary when no suggestion is shown", () => {
    const html = generateNeedsReviewSection([forecast(1)], [], "2026-03", [suggestion(17)]);
    const row = rows(html, "plan")[0];
    expect(primaries(row)).to.equal(1);
    expect(row).to.match(/class="[^"]*btn-primary[^"]*btn-find-match|class="[^"]*btn-find-match[^"]*btn-primary/);
  });

  it("keeps one primary on a transaction row, with Create plan item under Other (#2338)", () => {
    const html = generateNeedsReviewSection([], [transaction], "2026-03", []);
    const row = rows(html, "bank")[0];
    expect(primaries(row)).to.equal(1);
    expect(row).to.match(/role="menuitem" data-action="create-forecast"/);
  });
});
