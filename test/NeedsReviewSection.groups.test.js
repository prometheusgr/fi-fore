const { expect } = require("chai");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const month = "2026-12";
const forecast = (id, extra = {}) => ({
  forecast_id: id, category: "Streaming", forecasted_amount: -22.99, frequency: "monthly", notes: "Netflix",
  is_matched: false, ...extra,
});
const txn = (id, extra = {}) => ({
  transaction_id: id, date: "2026-12-10", account: "Chase Sapphire", account_type: "credit", description: `T${id}`,
  amount: -22.99, category: "Streaming", is_matched: false, ...extra,
});
const suggestion = (forecastId, transactionId) => ({
  forecast_item_id: forecastId, transaction_id: transactionId, confidence: 95, reason: "match",
  forecast_category: "Streaming", forecast_amount: -22.99, transaction_date: "2026-12-10",
  transaction_description: `T${transactionId}`, transaction_amount: -22.99, amount_difference: 0,
});
const leg = (id, account, amount) => ({ transaction_id: id, date: "2026-12-08", account, description: `T${id}`, amount });
const transferPair = {
  out: leg(20, "Capital One Checking", -277.91), into: leg(21, "Chase Sapphire", 277.91), unambiguous: true,
};
const shell = {
  kind: "off-amount", label: "Fuel", amount: -96.12, difference: 36.12, forecastId: 7, planned: -60,
  category: "Gasoline/Fuel", date: "2026-12-06", description: "SHELL OIL 5741", account: "Chase Sapphire",
};

function render() {
  return generateNeedsReviewSection(
    [forecast(1), forecast(2, { notes: "Gym", category: "Health", forecasted_amount: -40 })],
    [txn(11, { description: "NETFLIX.COM" }), txn(20, { description: "CHASE CREDIT CRD", amount: -277.91 }),
      txn(21, { amount: 277.91 }), txn(31, { description: "COSTCO WHSE #0482", category: "Groceries" })],
    month,
    [suggestion(1, 11)],
    { forecasts: [], transactions: [], transferSuggestions: [transferPair] },
    { offAmount: [shell] },
  );
}

function groupHtml(html, key) {
  const match = html.match(new RegExp(`<section class="review-group[^"]*" data-testid="review-group-${key}"[\\s\\S]*?</section>`));
  return match ? match[0] : "";
}

function rowsIn(group) {
  return group.split('data-testid="txn-row"').slice(1);
}

describe("Needs Review grouped by what fi-fore thinks happened (#2338)", () => {
  const html = render();

  it("shows the four groups in a fixed order, then plan items not seen yet", () => {
    const order = [...html.matchAll(/<section[^>]*data-testid="review-group-([a-z-]+)"/g)].map((m) => m[1]);
    expect(order).to.deep.equal(["suggested", "transfer", "off-amount", "no-plan", "plan-items"]);
  });

  it("heads each group with an icon, its words and a count, never color alone", () => {
    const expected = {
      suggested: ["Match suggested", "1 transaction"],
      transfer: ["Looks like a transfer", "1 transaction"],
      "off-amount": ["Off its plan amount", "1 charge"],
      "no-plan": ["No plan item yet", "1 transaction"],
      "plan-items": ["Plan items not seen yet", "1 plan item"],
    };
    for (const [key, [title, count]] of Object.entries(expected)) {
      const header = (groupHtml(html, key).match(/<div class="review-group-header"[\s\S]*?<\/div>/) || [""])[0];
      expect(header, key).to.match(/<svg class="txn-row-svg"/);
      expect(header, key).to.include(`>${title}</h3>`);
      expect(header, key).to.include(`>${count}</span>`);
    }
  });

  it("counts each row once in the heading: the transfer's two legs are one decision", () => {
    expect(html).to.include("Needs Review (5 items)");
  });

  it("places every listed item in exactly one group", () => {
    const listed = [...html.matchAll(/<li class="txn-row[^"]*"[^>]*data-(transaction|forecast)-id="(\d+)"/g)].map(
      (m) => `${m[1]}:${m[2]}`,
    );
    expect(listed).to.have.members(["transaction:11", "transaction:20", "forecast:7", "transaction:31", "forecast:2"]);
  });

  it("gives each group's rows its own primary action and says why", () => {
    const primary = (key) => {
      const row = rowsIn(groupHtml(html, key))[0];
      return (row.match(/class="btn btn-primary btn-sm[^"]*"[^>]*>([\s\S]*?)<\/button>/) || [])[1];
    };
    expect(primary("suggested")).to.match(/Accept$/);
    expect(primary("transfer")).to.match(/Mark as transfer$/);
    expect(primary("off-amount")).to.match(/Update plan$/);
    expect(primary("no-plan")).to.match(/Find Match$/);
    expect(groupHtml(html, "suggested")).to.match(/data-action="confirm-inline-match"[^>]*data-forecast-id="1"[^>]*data-transaction-id="11"/);
    expect(groupHtml(html, "transfer")).to.match(/data-action="pair-transfer"[^>]*data-first-id="20"[^>]*data-second-id="21"/);
    expect(groupHtml(html, "suggested")).to.match(/class="match-name">Netflix<\/span>[\s\S]*?-\$22.99/);
    expect(groupHtml(html, "transfer")).to.include("Chase Sapphire");
    expect(groupHtml(html, "off-amount")).to.include('<span class="off-amount-plan">plan -$60.00</span><span class="off-amount-gap">$36.12 over</span>');
  });

  it("has exactly one primary button per row in every group", () => {
    for (const key of ["suggested", "transfer", "off-amount", "no-plan"]) {
      for (const row of rowsIn(groupHtml(html, key))) {
        expect((row.match(/btn-primary/g) || []).length, key).to.equal(1);
      }
    }
  });

  it("holds the remaining actions in an Other menu, closed", () => {
    const menu = (key) => (rowsIn(groupHtml(html, key))[0].match(/<span class="row-menu"[\s\S]*?<\/span><\/span>/) || [""])[0];
    expect(menu("no-plan")).to.match(/data-action="row-menu-toggle"[^>]*aria-expanded="false"/);
    expect(menu("no-plan")).to.match(/role="menu"[^>]*hidden/);
    const items = (key) => [...menu(key).matchAll(/role="menuitem"[^>]*>([^<]*(?:<svg[\s\S]*?<\/svg>)?[^<]*)</g)].map((m) => m[1].replace(/<svg[\s\S]*?<\/svg>/, "").trim());
    expect(items("no-plan")).to.deep.equal(["Create plan item", "Mark as transfer", "Ask about it", "Mark as reviewed"]);
    expect(items("suggested")).to.deep.equal(["Find Match", "Match plan to another charge", "Delay", "Cancel", "Create plan item", "Mark as transfer", "Ask about it", "Mark as reviewed"]);
    expect(items("transfer")).to.deep.equal(["Not a transfer", "Find Match", "Create plan item", "Ask about it", "Mark as reviewed"]);
    expect(menu("off-amount")).to.equal("");
  });

  it("puts an off-amount row's one other answer, Accept, beside Update plan (#2626)", () => {
    const row = rowsIn(groupHtml(html, "off-amount"))[0];
    expect(row).to.match(/class="btn btn-secondary btn-sm" data-action="mark-row-reviewed" data-testid="off-amount-accept"[^>]*>Accept \$96\.12<\/button>/);
  });

  it("lets a suggested row match its plan item to another charge, since the plan item has no row of its own", () => {
    const row = rowsIn(groupHtml(html, "suggested"))[0];
    expect(row).to.match(/role="menuitem"[^>]*data-action="open-match-modal" data-match-type="forecast" data-item-id="1"/);
  });

  it("lets a suggested row delay or cancel its folded plan item, inside the container the row forms open from (#2362)", () => {
    const row = rowsIn(groupHtml(html, "suggested"))[0];
    expect(row).to.match(/role="menuitem"[^>]*data-action="show-delay-options" data-forecast-id="1" data-month="2026-12"/);
    expect(row).to.match(/role="menuitem"[^>]*data-action="show-cancel-options" data-forecast-id="1" data-frequency="monthly"/);
    expect(row).to.match(/class="manual-match-display" id="match-display-f-1"/);
  });

  it("marks a suggested row Accept all would link, and only that one (#506)", () => {
    const strong = generateNeedsReviewSection(
      [forecast(1), forecast(2, { notes: "Gym", category: "Health", forecasted_amount: -40 })],
      [txn(11), txn(12, { category: "Health", amount: -40 })],
      month,
      [{ ...suggestion(1, 11), bulk_acceptable: true }, { ...suggestion(2, 12), forecast_category: "Health" }],
      { forecasts: [], transactions: [], transferSuggestions: [] },
    );
    const rows = rowsIn(groupHtml(strong, "suggested"));
    expect(rows).to.have.length(2);
    const badged = rows.filter((r) => r.includes('data-testid="suggested-badge"'));
    expect(badged).to.have.length(1);
    expect(badged[0]).to.include('data-suggested="true"');
  });

  it("keeps the shared row: checkbox gutter and pencils on transaction rows", () => {
    for (const key of ["suggested", "transfer", "no-plan"]) {
      const row = rowsIn(groupHtml(html, key))[0];
      expect(row, key).to.include('class="transaction-checkbox"');
      expect(row, key).to.include('data-testid="transaction-category-button"');
      expect(row, key).to.include('data-testid="transaction-bucket-button"');
    }
  });

  it("no longer groups by category and shows no emoji buttons", () => {
    expect(html).to.not.include("needs-review-category-header");
    expect(html).to.not.include("group-checkbox");
    expect(html).to.not.match(/🔗|📊/u);
  });

  it("leaves a slot in each group header for a group action", () => {
    expect(groupHtml(html, "suggested")).to.include('data-testid="review-group-actions"');
  });
});
