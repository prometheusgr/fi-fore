const { expect } = require("chai");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-11";

const forecast = (overrides = {}) => ({
  forecast_id: 7,
  category: "Other Income",
  forecasted_amount: 12000.92,
  frequency: "monthly",
  notes: "Northwind <Insurance>",
  is_matched: false,
  ...overrides,
});

function forecastRow(item) {
  const html = generateNeedsReviewSection([item], [], MONTH, []);
  return html.match(/<li class="txn-row[\s\S]*?<\/li>/)[0];
}

describe("Needs Review: a forecast row looks like the Forecast page (#1704)", () => {
  it("names the row by its notes with the category muted under it", () => {
    const row = forecastRow(forecast());
    expect(row).to.match(/Northwind &lt;Insurance&gt;<\/span><small class="row-category">Other Income<\/small>/);
    expect(row).not.to.include("forecast-notes-cell");
  });

  it("names a row without notes by its category alone", () => {
    const row = forecastRow(forecast({ notes: "" }));
    expect(row).to.include("Other Income");
    expect(row).not.to.include("row-category");
  });

  it("shows the amount in the forecast style", () => {
    expect(forecastRow(forecast())).to.match(/class="txn-row-amount is-forecast[^"]*"/);
  });

  it("names the frequency in words on the facts line, not an icon", () => {
    const row = forecastRow(forecast({ frequency: "quarterly" }));
    expect(row).to.match(/data-fact="frequency"><span class="sr-only">Frequency: <\/span>quarterly<\/span>/);
    expect(row).not.to.include("frequency-icon");
  });

  it("is a list, not a table with column headers (#2046)", () => {
    const html = generateNeedsReviewSection([forecast()], [], MONTH, []);
    expect(html).not.to.include("<thead>");
    expect(html).to.include('data-testid="unmatched-forecast-rows"');
  });
});
