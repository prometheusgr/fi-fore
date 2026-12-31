const { expect } = require("chai");
const {
  generateNeedsReviewSection,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const FREQUENCIES = ["monthly", "quarterly", "yearly", "once"];

function realisticMonth() {
  const forecasts = Array.from({ length: 80 }, (_, i) => ({
    forecast_id: 1000 + i,
    category: `Category ${i % 30} > Item ${i}`,
    forecasted_amount: -(20 + i * 3.5),
    frequency: FREQUENCIES[i % 4],
    notes: i % 2 ? "Monthly subscription paid by card and reviewed" : "",
    delayed_from: i % 10 === 0 ? "2026-10" : undefined,
    effective_rule_category_name: ["Needs", "Wants", "Savings"][i % 3],
    account_type: "credit",
  }));
  const transactions = Array.from({ length: 300 }, (_, i) => ({
    transaction_id: 5000 + i,
    date: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
    description: `CARD PURCHASE ${i} MERCHANT NAME STREET CITY STATE`,
    amount: -(3 + i * 1.7),
    category: `Category ${i % 30}`,
    category_path: `Parent ${i % 5} > Category ${i % 30}`,
    account: "Everyday Checking",
    account_type: "cash",
  }));
  const suggestions = forecasts.slice(0, 40).map((f, i) => ({
    forecast_item_id: f.forecast_id,
    occurrence_month: f.delayed_from,
    transaction_id: 5000 + i,
    confidence: 60 + (i % 40),
    reason: "Same category and similar amount",
    forecast_category: f.category,
    forecast_amount: f.forecasted_amount,
    transaction_date: transactions[i].date,
    transaction_description: transactions[i].description,
    transaction_amount: transactions[i].amount,
    amount_difference: 1.25,
    evidence: { name: { charge: ["merchant"], plan: ["subscription"], chargeRuns: [], planRuns: [], scored: true }, amountGap: 1.25, accountType: { plan: "credit", charge: "cash" } },
  }));
  return { forecasts, transactions, suggestions };
}

describe("Needs Review markup size on a realistic month (#592)", () => {
  const { forecasts, transactions, suggestions } = realisticMonth();
  const html = generateNeedsReviewSection(forecasts, transactions, "2026-11", suggestions);
  const rows = forecasts.length + transactions.length;

  // 2700 before the shared row (#2046) added the account, the bucket chip and its pencil, and screen-reader labels; 3200 until #2340 inlined four icons (3900); #2352 shares them through one page sprite, 3490 measured; #2362 adds Delay and Cancel to each suggested row, 3589 measured, 3650 keeps ~60 bytes of headroom; #2383 lines each suggested charge over its plan item with evidence chips and screen-reader field names (owner decision; side classes, field-name spans and chip icons already moved to CSS), 3654 measured with plan account types and evidence in the fixture after #2394's 44px menu targets, so 3700 kept ~45 bytes of headroom; #2557 heads No plan item yet's categories (owner, 16 December 2026), one header per 10 charges in this fixture, chevron drawn by CSS, 3805 measured, so 3850 kept ~45; #2689 adds Ask about it to each charge's Other menu (owner, 23 December 2026), the item's attributes cut to its action, 3949 measured, so 4000 keeps ~50.
  it("stays under 4000 bytes per unmatched row (was ~3900 with icons inlined)", () => {
    const perRow = Buffer.byteLength(html) / rows;
    expect(perRow).to.be.below(4000, `got ${Math.round(perRow)} bytes/row`);
  });

  it("renders no hidden delay form per forecast row", () => {
    expect(html.match(/class="delay-edit"/g) || []).to.have.length(0);
  });
});
