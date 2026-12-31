const { expect } = require("chai");
const {
  MONTH_URL,
  monthMixUrl,
  monthPlanUrl,
  renderMonthMixBar,
} = require("../../dist/views/components/MonthLensBar");

describe("MonthLensBar", () => {
  it("styles the month picker it opens on How it adds up and Year's range (#2374, #2485)", () => {
    const { getMonthLensBarStyles } = require("../../dist/views/components/MonthLensBar");
    expect(getMonthLensBarStyles()).to.match(/\.month-picker-list\s*\{/).and.to.match(/\.month-option\s*\{/);
  });

  describe("How it adds up: one month's 50/30/20 (#2432)", () => {
    const today = "2026-12-13";

    it("puts the stepper, the month and its relative words in one row, a link to Month's trends at its end, no lens tabs", () => {
      const html = renderMonthMixBar("2026-12", { today });
      const order = ['data-testid="period-prev"', 'data-testid="period-label"', 'data-testid="period-next"', 'data-testid="period-relative"', 'data-testid="month-trends-link"'].map((n) => html.indexOf(n));
      expect(order.every((i) => i >= 0), String(order)).to.equal(true);
      expect(order).to.deep.equal([...order].sort((a, b) => a - b));
      expect(html).to.match(/data-testid="period-relative">This month · day 13 of 31</);
      expect(html).to.include('hx-get="/api/month"');
      expect(html).not.to.include("lens-tabs");
      expect(html).not.to.include("month-review-link");
    });

    it("steps to the neighbouring months, across a year", () => {
      const html = renderMonthMixBar("2026-12");
      expect(html).to.match(/href="\/api\/month\/mix\?month=2026-11"[^>]*data-testid="period-prev"/);
      expect(html).to.match(/href="\/api\/month\/mix\?month=2027-01"[^>]*data-testid="period-next"/);
      expect(html).to.match(/data-testid="period-label"[^>]*>December 2026</);
    });

    it("opens the month picker from the chip onto the same page", () => {
      const html = renderMonthMixBar("2026-12");
      expect(html).to.match(/<button type="button" class="period-chip"[^>]*data-testid="period-picker-open"[^>]*hx-get="\/days\/month-picker\?month=2026-12&amp;lens=mix"/);
      expect(html).to.include('id="days-month-picker"');
      expect(html).to.include('data-controller="month-header"');
    });
  });

  it("builds Month's URLs: the trends, one month's mix and the plan items that apply in a month", () => {
    expect(MONTH_URL).to.equal("/api/month");
    expect(monthMixUrl("2026-01")).to.equal("/api/month/mix?month=2026-01");
    expect(monthPlanUrl("2026-01")).to.equal("/api/forecasts?applies=2026-01");
    expect(monthPlanUrl("2026-01", "Dining Out")).to.equal("/api/forecasts?applies=2026-01&category=Dining+Out");
  });
});
