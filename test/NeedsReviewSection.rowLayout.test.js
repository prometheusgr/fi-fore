const { expect } = require("chai");
const {
  generateNeedsReviewSection,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");
const { formatShortDate } = require("../dist/utils/dateUtils");

describe("Needs Review transaction rows (#1019, #2046)", () => {
  const txn = {
    transaction_id: 7,
    date: "2026-11-03",
    description: "COFFEE",
    amount: -4.5,
    category: "Dining",
    account: "Amex <Blue>",
    account_type: "credit",
  };
  const html = generateNeedsReviewSection([], [txn], "2026-11", []);

  it("shows the escaped account and type on the facts line", () => {
    expect(html).to.match(/data-fact="account"><svg[^>]*>.*?<\/svg><span class="sr-only">Account: <\/span>Amex &lt;Blue&gt; · Credit<\/span>/);
  });

  it("names the charge its category pencil changes (#1410)", () => {
    expect(html).to.match(
      /data-testid="transaction-category-button" aria-label="Change category of COFFEE"/,
    );
  });

  it("omits the type when unknown", () => {
    const bare = generateNeedsReviewSection([], [{ ...txn, account_type: undefined }], "2026-11", []);
    expect(bare).to.include("</span>Amex &lt;Blue&gt;</span>");
  });

  it("shows a short date without year", () => {
    expect(html).to.match(/data-fact="date"><svg[^>]*>.*?<\/svg><span class="sr-only">Date: <\/span>Nov 3<\/span>/);
  });

  it("signs the amount in tabular figures on the primary line", () => {
    expect(html).to.match(/<span class="txn-row-amount[^"]*">-\$4\.50<\/span>/);
  });

  it("formatShortDate drops the year", () => {
    expect(formatShortDate("2026-11-03")).to.equal("Nov 3");
  });
});
