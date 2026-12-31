const { expect } = require("chai");

let DaysView;
try {
  DaysView = require("../dist/views/DaysView");
} catch {
  DaysView = require("../src/views/DaysView");
}

const { renderDaysView } = DaysView;

describe("DaysView - Month Navigation", function () {
  /**
   * Test fixture: Creates minimal mock data for days view
   */
  function createMockDaysViewData(currentMonth = "2025-01") {
    return {
      currentMonth,
      categories: [],
      budgetBreakdown: null,
      categoryData: new Map(),
      accountBalances: {
        cash: { actual: 1000, forecast: 1100 },
        credit: { actual: -500, forecast: -450 },
        investment: { actual: 5000, forecast: 5200 },
      },
      accountTypes: ["cash", "credit", "investment"],
      reconciliation: {
        summary: {
          matched_pairs: 0,
          matched_transactions: 0,
          matched_forecasts: 0,
          unmatched_transactions: 0,
          unmatched_forecasts: 0,
          match_rate: 0,
          total_matched_amount: 0,
          total_forecast_amount: 0,
          accuracy_rate: 0,
          total_actual_income: 0,
          total_forecasted_income: 0,
          income_variance: 0,
          income_variance_percent: 0,
          total_actual_expenses: 0,
          total_forecasted_expenses: 0,
          expenses_variance: 0,
          expenses_variance_percent: 0,
          net_actual: 0,
          net_forecasted: 0,
          net_variance: 0,
          net_variance_percent: 0,
        },
        unmatched_transactions: [],
        reviewed_forecasts: [],
        reviewed_transactions: [],
        unmatched_forecasts: [],
        forecast_items: [],
        transactions: [],
        transfer_transactions: [],
        matched_pairs: [],
        category_forecast_aggregations: [],
      },
      categoryReconciliation: [],
      ruleCategories: [],

      priorMonthCashBalance: null,
      cashChurnData: { totalInflows: 0, totalOutflows: 0, inflowCount: 0, outflowCount: 0 },
      cashForecastData: { incomeTotal: 0, expenseTotal: 0, incomeItemCount: 0, expenseItemCount: 0 },
      offAmount: [],
      checkIn: {
        lastReconciledAt: null,
        lastImportedAt: null,
        newCount: 0,
        matchedCount: 0,
        attentionCount: 0,
        reviewedCount: 0,
        firstAttentionMonth: null,
      },
    };
  }

  describe("Import lives in the sidebar (#2253)", function () {
    it("has no sub-nav above the month header; Days stays the active item", function () {
      const html = renderDaysView(createMockDaysViewData("2025-01"));
      expect(html).not.to.include("secondary-nav");
      expect(html).to.match(/data-testid="nav-item-days"[^>]*aria-current="page"/);
      expect(html).to.include('data-testid="nav-item-import"');
    });
  });

  describe("Unplanned recurring reading beside the check-in (#1469)", function () {
    const slot = 'hx-get="/api/forecasts/recurring/unplanned"';

    it("loads the reading at the top of Needs review on this month (#2336)", function () {
      const html = renderDaysView({ ...createMockDaysViewData("2026-12"), today: "2026-12-06", tab: "review" });
      expect(html).to.include(slot);
      expect(html.indexOf(slot)).to.be.greaterThan(html.indexOf('aria-label="Check-in sections"'));
      expect(html.indexOf(slot)).to.be.lessThan(html.indexOf('id="needs-review-section"'));
    });

    it("leaves it off another month, since it reads the history as of today", function () {
      const html = renderDaysView({ ...createMockDaysViewData("2026-10"), today: "2026-12-06", tab: "review" });
      expect(html).not.to.include(slot);
    });
  });

  describe("One list to work from (#1428)", function () {
    it("has no To look at section and lists off-amount charges in Needs Review", function () {
      const data = {
        ...createMockDaysViewData("2025-01"),
        offAmount: [{ kind: "off-amount", label: "Electric", amount: -148, difference: 38, forecastId: 7 }],
      };
      const html = renderDaysView(data);
      expect(html).not.to.include('data-testid="attention-list"');
      expect(html).not.to.include("To look at");
      const needsReview = html.slice(html.indexOf('<div id="needs-review">'));
      expect(needsReview).to.include('data-testid="review-group-off-amount"');
      expect(needsReview).to.include("Needs Review (1 items)");
    });
  });

  describe("Month header above the tabs (#786, #2336, #2335)", function () {
    const jumpBar = (html) => {
      const start = html.indexOf('data-testid="days-month-header"');
      return html.slice(start, html.indexOf('aria-label="Check-in sections"', start));
    };

    it("renders prev, label and next in the month header above the tabs", function () {
      const bar = jumpBar(renderDaysView(createMockDaysViewData("2025-01")));

      expect(bar).to.include('data-testid="days-month-prev"');
      expect(bar).to.include('data-testid="days-month-label"');
      expect(bar).to.include('data-testid="days-month-next"');
      expect(bar).to.match(/data-testid="days-month-label">January 2025</);
    });

    it("links to the adjacent months with plain anchors", function () {
      const bar = jumpBar(renderDaysView(createMockDaysViewData("2025-01")));

      expect(bar).to.match(/<a href="\/days\?month=2024-12" class="period-step"/);
      expect(bar).to.match(/<a href="\/days\?month=2025-02" class="period-step"/);
      expect(bar).to.not.include('hx-target="body"');
    });

    it("rolls over year boundaries", function () {
      expect(
        jumpBar(renderDaysView(createMockDaysViewData("2024-12"))),
      ).to.include('href="/days?month=2025-01"');
    });

    it("titles the page once and drops the old nav", function () {
      const html = renderDaysView(createMockDaysViewData("2025-01"));

      expect(html.match(/<h1[ >]/g)).to.have.length(1);
      expect(html).to.match(/<h1 class="app-bar-page"[^>]*>Check-in<\/h1>/);
      expect(html).to.not.include("Days Dashboard");
      expect(html).to.not.include("fi-fore :");
      expect(html).to.not.include("month-nav-btn");
      expect(html).to.not.include("month-navigation");
      expect(html).to.not.include("current-month-label");
    });

    it("shows the Current link when viewing a past month", function () {
      const bar = jumpBar(renderDaysView(createMockDaysViewData("2024-06")));

      expect(bar).to.match(/<a href="\/days"[^>]*data-testid="days-month-current"/);
    });

    it("hides the Current link on the current month", function () {
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const bar = jumpBar(renderDaysView(createMockDaysViewData(currentMonth)));

      expect(bar).to.not.include("days-month-current");
    });
  });

  describe("Month stepper stops at months with transactions (#1293)", function () {
    const range = { earliest: "2025-01", latest: "2025-03" };
    const render = (month, monthRange = range) =>
      renderDaysView({ ...createMockDaysViewData(month), monthRange });
    const prev = (html) => html.match(/<a[^>]*data-testid="days-month-prev"[^>]*>/)[0];
    const next = (html) => html.match(/<a[^>]*data-testid="days-month-next"[^>]*>/)[0];

    it("disables Previous at the earliest month and says why", function () {
      const html = render("2025-01");

      expect(prev(html)).to.include('aria-disabled="true"');
      expect(prev(html)).to.not.include("href=");
      expect(next(html)).to.include('href="/days?month=2025-02"');
      expect(html).to.match(/data-testid="days-month-disabled-reason"[^>]*>[^<]*Oldest data/);
    });

    it("disables Next at the latest month and says why", function () {
      const html = render("2025-03");

      expect(next(html)).to.include('aria-disabled="true"');
      expect(next(html)).to.not.include("href=");
      expect(prev(html)).to.include('href="/days?month=2025-02"');
      expect(html).to.match(/data-testid="days-month-disabled-reason"[^>]*>[^<]*Latest data/);
    });

    it("enables both in the middle and shows no reason", function () {
      const html = render("2025-02");

      expect(prev(html)).to.include('href="/days?month=2025-01"');
      expect(next(html)).to.include('href="/days?month=2025-03"');
      expect(html).to.not.include("days-month-disabled-reason");
    });

    it("steps back to the latest month from a later empty month", function () {
      const html = render("2025-07");

      expect(prev(html)).to.include('href="/days?month=2025-03"');
      expect(next(html)).to.include('aria-disabled="true"');
    });

    it("steps forward to the earliest month from an earlier empty month", function () {
      const html = render("2024-09");

      expect(next(html)).to.include('href="/days?month=2025-01"');
      expect(prev(html)).to.include('aria-disabled="true"');
    });

    it("leaves both steppers live when there are no transactions at all", function () {
      const html = render("2025-02", null);

      expect(prev(html)).to.include('href="/days?month=2025-01"');
      expect(next(html)).to.include('href="/days?month=2025-03"');
    });
  });

  describe("no check-in strip (#2341)", function () {
    it("leaves sync and import to the sidebar's sync box", function () {
      const html = renderDaysView(createMockDaysViewData("2025-01"));
      expect(html).to.not.include("checkin-strip");
      expect(html).to.not.include("checkin-controller.js");
      expect(html).to.not.include('data-testid="new-count"');
    });
  });

  describe("Ratio card (#1291)", () => {
    it("lazy-loads the Home Ratio card for the selected month, past or future", () => {
      for (const month of ["2024-06", "2025-01", "2030-12"]) {
        const html = renderDaysView({ ...createMockDaysViewData(month), tab: "ratio" });
        expect(html).to.include('data-testid="days-ratio-card"');
        expect(html).to.include(`hx-get="/api/home/ratio?month=${month}"`);
      }
    });

    it("heads the card with the month on the Ratio tab", () => {
      const html = renderDaysView({ ...createMockDaysViewData("2024-06"), tab: "ratio" });
      expect(html).to.include("Ratio · June 2024");
    });
  });
});
