const { expect } = require("chai");
const {
  generateNeedsReviewSection,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");

describe("Needs Review: mark as transfer (#806)", () => {
  const txn = {
    transaction_id: 42,
    date: "2026-03-15",
    description: "CARD PAYMENT",
    amount: -400,
    category: "Uncategorized",
    account: "Checking",
  };
  const leg = {
    transaction_id: 43,
    date: "2026-03-16",
    account: "Checking",
    description: "VISA <PAYMENT>",
    amount: -250,
    other_account: "Visa",
  };

  it("offers Mark as transfer on an unmatched transaction row, with no inline handler", () => {
    const html = generateNeedsReviewSection([], [txn], "2026-03", []);
    expect(html).to.match(/data-action="mark-as-transfer"[^>]*data-transaction-id="42"/);
    expect(html).to.include('data-testid="mark-as-transfer"');
    expect(html).to.include("Mark as transfer");
    expect(html).to.not.match(/onclick=/);
  });

  it("lists a transfer leg with the Transfer badge, its other account and Unmark", () => {
    const html = generateNeedsReviewSection([], [txn], "2026-03", [], {
      forecasts: [],
      transactions: [],
      transfers: [leg],
    });
    expect(html).to.include('data-testid="transfer-items"');
    expect(html).to.include('data-testid="transfer-badge"');
    expect(html).to.include("Visa");
    expect(html).to.match(/data-action="unmark-transfer"[^>]*data-transaction-id="43"/);
    expect(html).to.include("VISA &lt;PAYMENT&gt;");
  });

  it("still lists transfers when nothing else needs review", () => {
    const html = generateNeedsReviewSection([], [], "2026-03", [], {
      forecasts: [],
      transactions: [],
      transfers: [leg],
    });
    expect(html).to.include('data-testid="transfer-items"');
  });

  it("renders nothing extra without transfers", () => {
    const html = generateNeedsReviewSection([], [txn], "2026-03", []);
    expect(html).to.not.include("transfer-items");
  });
});
