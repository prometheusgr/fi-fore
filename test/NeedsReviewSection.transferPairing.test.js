const { expect } = require("chai");
const {
  generateNeedsReviewSection,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");

describe("Needs Review: transfer suggestions and auto-pairs (#979)", () => {
  const suggestion = (n, unambiguous = true) => ({
    out: { transaction_id: n, date: "2026-03-01", account: "Checking", description: "TO <PAYPAL>", amount: -50 },
    into: { transaction_id: n + 100, date: "2026-03-02", account: "PayPal", description: "FROM BANK", amount: 50 },
    unambiguous,
  });
  const leg = (s, side) => ({ ...s[side], category: "Uncategorized", is_matched: false });
  const render = (suggestions, transfers = []) =>
    generateNeedsReviewSection([], suggestions.flatMap((s) => [leg(s, "out"), leg(s, "into")]), "2026-03", [], {
      forecasts: [],
      transactions: [],
      transfers,
      transferSuggestions: suggestions,
    });
  const transferGroup = (html) =>
    (html.match(/<section class="review-group[^"]*" data-testid="review-group-transfer"[\s\S]*?<\/section>/) || [""])[0];

  it("folds both legs into one row under Looks like a transfer, Mark as transfer leading and Not a transfer under Other (#2338)", () => {
    const html = transferGroup(render([suggestion(1)]));
    expect(html).to.include(">Looks like a transfer</h3>");
    expect(html.match(/data-testid="txn-row"/g)).to.have.length(1);
    expect(html).to.match(/class="btn btn-primary btn-sm" data-action="pair-transfer"[^>]*data-first-id="1"[^>]*data-second-id="101"/);
    expect(html).to.match(/role="menuitem" data-action="dismiss-transfer"[^>]*data-first-id="1"[^>]*data-second-id="101"/);
    expect(html).to.include("TO &lt;PAYPAL&gt;");
    expect(html).to.include("PayPal");
    expect(html).to.not.match(/onclick=/);
  });

  it("shows Pair all in the group header only when more than one suggestion is unambiguous", () => {
    expect(render([suggestion(1)])).to.not.include("transfer-pair-all");
    expect(render([suggestion(1), suggestion(2, false)])).to.not.include("transfer-pair-all");
    const header = (transferGroup(render([suggestion(1), suggestion(2)])).match(/<div class="review-group-header"[\s\S]*?<\/div>/) || [""])[0];
    expect(header).to.include('data-testid="transfer-pair-all"');
    expect(header).to.include("Pair all 2");
  });

  it("renders nothing without suggestions", () => {
    expect(render([])).to.not.include("review-group-transfer");
  });

  it("tags an auto-paired transfer in the Transfers group and keeps Unpair", () => {
    const leg = {
      transaction_id: 5,
      date: "2026-03-01",
      account: "Checking",
      description: "TO PAYPAL",
      amount: -50,
      other_account: "PayPal",
      auto_paired: true,
    };
    const manual = { ...leg, transaction_id: 6, auto_paired: false };
    const html = render([], [leg, manual]);
    expect(html.match(/data-testid="transfer-auto-tag"/g)).to.have.length(1);
    expect(html).to.match(/data-action="unmark-transfer"[^>]*data-transaction-id="5"/);
    expect(html).to.include("Unpair");
  });
});
