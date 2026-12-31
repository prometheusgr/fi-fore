const { expect } = require("chai");
const {
  generateNeedsReviewSection,
  isEmptyMonth,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const month = "2026-11";
const reconciliation = (overrides = {}) => ({
  forecast_items: [],
  transactions: [],
  transfer_transactions: [],
  ...overrides,
});

describe("Needs Review on a month with nothing in it (#794)", () => {
  it("does not congratulate a month with no forecasts and no transactions", () => {
    const html = generateNeedsReviewSection([], [], month, [], undefined, { monthIsEmpty: true });

    expect(html).to.not.include("All plan items reconciled");
    expect(html).to.not.include("Great job");
    expect(html).to.include('id="needs-review-section"');
  });

  it("shows a one-line empty state with a way to add plan items", () => {
    const html = generateNeedsReviewSection([], [], month, [], undefined, { monthIsEmpty: true });

    expect(html).to.include('data-testid="empty-state"');
    expect(html).to.include("Nothing to reconcile yet");
    expect(html).to.include('href="/api/forecasts?applies=2026-11"');
  });

  it("keeps the out-of-band swap target when re-rendered", () => {
    const html = generateNeedsReviewSection([], [], month, [], undefined, {
      monthIsEmpty: true,
      outOfBand: true,
    });

    expect(html).to.include('hx-swap-oob="true"');
  });

  it("still shows the success state once forecasts are all matched", () => {
    const html = generateNeedsReviewSection([], [], month, [], undefined, { monthIsEmpty: false });

    expect(html).to.include("All plan items reconciled");
  });
});

describe("isEmptyMonth", () => {
  it("is empty only without forecasts, transactions and transfers", () => {
    expect(isEmptyMonth(reconciliation())).to.equal(true);
    expect(isEmptyMonth(reconciliation({ forecast_items: [{}] }))).to.equal(false);
    expect(isEmptyMonth(reconciliation({ transactions: [{}] }))).to.equal(false);
    expect(isEmptyMonth(reconciliation({ transfer_transactions: [{}] }))).to.equal(false);
  });
});
