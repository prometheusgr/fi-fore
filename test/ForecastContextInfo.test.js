const { expect } = require("chai");
const {
  generateForecastContextInfo,
} = require("../dist/views/reconciliation/shared/ForecastContextInfo");

const cat = {
  category: "Dining & Out",
  forecast_count: 2,
  forecasts: [{ forecast_id: 1 }, { forecast_id: 2 }],
};

describe("generateForecastContextInfo", () => {
  it("links View/Edit to the plan items that apply in the month, for the category, in the same window", () => {
    const html = generateForecastContextInfo(cat, "2026-03");
    const tag = html.match(/<a [^>]*>View\/Edit/)[0];
    expect(tag).to.include('href="/api/forecasts?applies=2026-03&amp;category=Dining+%26+Out"');
    expect(tag).to.include('hx-get="/api/forecasts?applies=2026-03&amp;category=Dining+%26+Out"');
    expect(tag).to.include('hx-target="#main"');
    expect(tag).to.include('hx-push-url="true"');
    expect(tag).to.not.include("_blank");
  });

  it("links a line's what-if to What-if with it chosen, in the same window (#1278, #2466)", () => {
    const withWhatIf = { ...cat, forecasts: [{ forecast_id: 3, scenario_id: 7, scenario_name: "A car" }] };
    const html = generateForecastContextInfo(withWhatIf, "2026-03");
    const tag = html.match(/<a [^>]*>A car/)[0];
    expect(tag).to.include('href="/api/scenarios?compare=7"');
    expect(tag).to.include('hx-target="#main"');
    expect(tag).to.not.include("_blank");
    expect(html).to.include("What-if:");
    expect(html).to.not.include("Scenarios");
  });
});
