const { expect } = require("chai");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const month = "2026-11";
const electric = { kind: "off-amount", label: "Electric", amount: -148, difference: 38, forecastId: 7 };
const refund = { kind: "off-amount", label: "Pay", amount: 1700, difference: -300, forecastId: 8, delayedFrom: "2026-10" };

function render(offAmount, forecasts = [], transactions = []) {
  return generateNeedsReviewSection(forecasts, transactions, month, [], undefined, { offAmount });
}

function group(html) {
  const match = html.match(/<section class="review-group[^"]*" data-testid="review-group-off-amount"[\s\S]*?<\/section>/);
  return match ? match[0] : "";
}

describe("Needs Review off-amount group (#1428)", () => {
  it("lists matched charges off their plan amount in their own group (#2338)", () => {
    const html = group(render([electric]));
    expect(html).to.include(">Off its plan amount</h3>");
    expect(html).to.include(">1 charge</span>");
    expect(html).to.include("Electric");
    expect(html).to.include("$148.00");
    expect(html).to.match(
      /<span class="txn-row-amount off-amount-figures" data-testid="off-amount-figures"><span class="[^"]*">-\$148\.00<\/span><span class="off-amount-plan">plan -\$110\.00<\/span><span class="off-amount-gap">\$38\.00 over<\/span><\/span>/,
    );
    expect(html).not.to.include("txn-row-why");
  });

  it("names the plan item after the charge's description, and keeps the figures in the amount column", () => {
    const html = group(render([{ ...electric, description: "City Power" }]));
    expect(html).to.include('<span class="txn-row-why">Electric</span>');
    expect(html).to.include('<span class="off-amount-plan">plan -$110.00</span>');
  });

  it("counts off-amount charges in the heading", () => {
    expect(render([electric, refund])).to.include("Needs Review (2 items)");
  });

  it("is not all reconciled while an off-amount charge is open", () => {
    expect(render([electric])).not.to.include("All Forecasts Reconciled");
  });

  it("leads with Update plan and puts Accept, which reviews that month's plan occurrence, beside it with no Other menu (#2626)", () => {
    const html = group(render([electric, refund]));
    expect(html).to.match(
      /<button type="button" class="btn btn-primary btn-sm" data-action="update-plan" data-testid="off-amount-update" data-forecast-id="7" data-amount="-148" data-month="2026-11" aria-haspopup="dialog">Update plan<\/button>/,
    );
    expect(html).to.match(
      /<button type="button" class="btn btn-secondary btn-sm" data-action="mark-row-reviewed" data-testid="off-amount-accept" data-forecast-id="7" data-month="2026-11">Accept \$148\.00<\/button>/,
    );
    expect(html).not.to.include("row-menu");
    expect(html).not.to.include('role="menuitem"');
    expect(html).to.match(/data-testid="off-amount-accept" data-forecast-id="8"[^>]*data-occurrence-month="2026-10"/);
    expect(html).to.include('<span class="off-amount-plan">plan $2,000.00</span><span class="off-amount-gap">$300.00 under</span>');
    expect(html).to.include("$1,700.00");
  });

  it("shows no group when nothing is off-amount", () => {
    expect(group(render([]))).to.equal("");
    expect(group(generateNeedsReviewSection([], [], month))).to.equal("");
  });
});
