const { expect } = require("chai");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-11";

const forecast = (overrides = {}) => ({
  forecast_id: 7,
  category: "Rent",
  forecasted_amount: -1500,
  frequency: "monthly",
  notes: "Rent",
  is_matched: false,
  ...overrides,
});

function render(forecasts, pastCharges) {
  return generateNeedsReviewSection(forecasts, [], MONTH, [], undefined, { pastCharges });
}

function pastChargesRow(html) {
  return html.match(/<details class="past-charges"[\s\S]*?<\/details>/)?.[0] ?? "";
}

describe("Needs Review: an unmatched plan item's past charges (#1554, #1704)", () => {
  it("lists past charges in a closed expander under the plan item's state line, full width", () => {
    const pastCharges = new Map([
      [7, [
        { date: "2026-10-01", description: "Oakwood <rent>", amount: -1500 },
        { date: "2026-09-01", description: "Oakwood rent", amount: -1450 },
      ]],
    ]);
    const html = render([forecast()], pastCharges);
    const row = pastChargesRow(html);

    expect(html).to.match(/data-testid="txn-row-state">[\s\S]*?<\/div>\s*<details class="past-charges"/);
    expect(row).to.match(/<details class="past-charges" data-testid="past-charges">\s*<summary>Past charges · 2<\/summary>/);
    expect(row).not.to.match(/<details class="past-charges"[^>]*\sopen/);
    expect(row.indexOf("Oct 1, 2026")).to.be.lessThan(row.indexOf("Sep 1, 2026"));
  });

  it("gives each charge its own date, description and amount cells", () => {
    const pastCharges = new Map([[7, [{ date: "2026-10-01", description: "Oakwood <rent>", amount: -1500 }]]]);
    const row = pastChargesRow(render([forecast()], pastCharges));

    expect(row).to.match(
      /<tr><td class="past-charge-date">Oct 1, 2026<\/td>\s*<td class="past-charge-desc">Oakwood &lt;rent&gt;<\/td>\s*<td class="past-charge-amount">\$1,500.00<\/td><\/tr>/,
    );
  });

  it("shows money in with a plus", () => {
    const pastCharges = new Map([[7, [{ date: "2026-10-15", description: "Payroll", amount: 2000 }]]]);
    expect(render([forecast({ forecasted_amount: 2000 })], pastCharges)).to.include('<td class="past-charge-amount">+$2,000.00</td>');
  });

  it("shows no expander for a plan item that was never paid", () => {
    expect(render([forecast()], new Map())).not.to.include("past-charges");
    expect(render([forecast()], undefined)).not.to.include("past-charges");
  });
});
