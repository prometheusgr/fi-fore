const { expect } = require("chai");
const { renderUnplannedRecurringLine } = require("../../dist/views/components/UnplannedRecurringLine");
const { findVoiceBreaches } = require("../../dist/utils/voiceGuard");

// #1469: one line, count and monthly total, the categories largest first, each linked to its transactions.

const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

const reading = {
  count: 6,
  monthly: 94.2,
  parts: [
    { category: "Software", count: 4, monthly: 70, categories: ["Software"] },
    { category: "Storage", count: 2, monthly: 24.2, categories: ["Storage"] },
  ],
};

describe("renderUnplannedRecurringLine (#1469)", () => {
  it("states the count, the monthly total in whole dollars and the parts", () => {
    expect(text(renderUnplannedRecurringLine(reading))).to.equal("6 recurring charges are unplanned, $94/month: Software 4, Storage 2.");
  });

  it("says it in the singular for one charge", () => {
    const one = { count: 1, monthly: 15.99, parts: [{ category: "Streaming", count: 1, monthly: 15.99, categories: ["Streaming"] }] };
    expect(text(renderUnplannedRecurringLine(one))).to.equal("1 recurring charge is unplanned, $16/month: Streaming 1.");
  });

  it("links each part to the transactions behind it", () => {
    const html = renderUnplannedRecurringLine(reading);
    const links = [...html.matchAll(/<a href="([^"]+)"[^>]*data-testid="unplanned-recurring-part"/g)].map((m) => m[1]);
    expect(links).to.deep.equal(["/api/transactions?recurring=Software", "/api/transactions?recurring=Storage"]);
  });

  it("links other to every category it folds in", () => {
    const other = { count: 5, monthly: 50, parts: [{ category: "other", count: 2, monthly: 11, categories: ["Fun & Games", "Pets"] }] };
    expect(renderUnplannedRecurringLine(other)).to.include('href="/api/transactions?recurring=Fun+%26+Games&amp;recurring=Pets"');
  });

  it("renders nothing without a reading", () => {
    expect(renderUnplannedRecurringLine(null)).to.equal("");
  });

  it("states facts only: no cancel, no prescription, no ranking of what to drop", () => {
    const copy = text(renderUnplannedRecurringLine(reading));
    expect(findVoiceBreaches(copy)).to.deep.equal([]);
    expect(copy).to.not.match(/cancel|drop|you could|save/i);
  });
});
