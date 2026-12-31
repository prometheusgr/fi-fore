/** #1308 (folded into #2477): a charge with no bucket links to its category's row on Categories, bucket picker open */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { renderTransactionsPageRow } = require("../dist/views/components/TransactionsPageRow");
const { renderBankRow } = require("../dist/views/components/TransactionRow");

const doc = (html) => new JSDOM(`<ul>${html}</ul>`).window.document;

const txn = (overrides = {}) => ({
  transaction_id: 11,
  date: "2026-11-05",
  account: "Checking",
  description: "Clay & Kiln",
  amount: -42.5,
  category: "Arts & Crafts",
  is_matched: false,
  reviewed: false,
  ...overrides,
});

const row = (overrides) => doc(renderTransactionsPageRow({ transaction: txn(overrides), labels: { labels: [], inherited: false, planLabels: [], ownSet: false } }));

describe("Transactions: a Skip Needs Review account's row (#2686)", () => {
  it("offers Find Match and Create plan item, but no Return to Needs Review, which would change nothing", () => {
    const html = renderTransactionsPageRow({
      transaction: txn(),
      status: { kind: "not-in-plan", reviewed: true, skipsReview: true },
      labels: { labels: [], inherited: false, planLabels: [], ownSet: false },
    });
    expect(html).to.include("Not in the plan");
    expect(html).to.not.include("Return to Needs Review");
    expect(html).to.include("Find Match");
    expect(html).to.include("Create plan item");
  });
});

describe("Transactions: No bucket links to the category's bucket (#1308)", () => {
  it("links No bucket to the category's row on Categories with its picker open", () => {
    const link = row().querySelector('[data-testid="txn-row-bucket-link"]');

    expect(link.textContent).to.equal("No bucket");
    expect(link.getAttribute("href")).to.equal("/api/categories?show=all&bucketFor=Arts%20%26%20Crafts");
    expect(link.getAttribute("hx-target")).to.equal("#main");
  });

  it("leaves a charge with a bucket, or with no category, without the link", () => {
    expect(row({ effective_rule_category_name: "Wants" }).querySelector('[data-testid="txn-row-bucket-link"]')).to.equal(null);
    expect(row({ category: "Uncategorized" }).querySelector('[data-testid="txn-row-bucket-link"]')).to.equal(null);
  });

  it("keeps the other lists' No bucket as words", () => {
    const html = renderBankRow(txn(), { surface: "reviewed", month: "2026-11" });
    expect(doc(html).querySelector('[data-testid="txn-row-bucket-link"]')).to.equal(null);
  });
});
