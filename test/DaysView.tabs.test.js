const { expect } = require("chai");
const { renderDaysView } = require("../dist/views/DaysView");
const { defaultDaysTab, parseDaysTab } = require("../dist/models/DaysTab");

function reconciliation(unmatched = []) {
  return {
    summary: { cross_month_matches: [] },
    unmatched_transactions: unmatched,
    reviewed_forecasts: [],
    reviewed_transactions: [],
    unmatched_forecasts: [],
    forecast_items: [],
    transactions: unmatched,
    transfer_transactions: [],
    matched_pairs: [],
  };
}

function data(overrides = {}) {
  return {
    currentMonth: "2025-01",
    categories: [],
    categoryData: new Map(),
    accountBalances: {
      cash: { actual: 1000, forecast: 1100 },
      credit: { actual: -500, forecast: -450 },
      investment: { actual: 5000, forecast: 5200 },
    },
    accountTypes: ["cash", "credit", "investment"],
    reconciliation: reconciliation(),
    categoryReconciliation: [],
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
    today: "2025-01-15",
    ...overrides,
  };
}

const offAmount = [{ kind: "off-amount", label: "Electric", amount: -148, difference: 38, forecastId: 7 }];

function tabBar(html) {
  const start = html.indexOf('aria-label="Check-in sections"');
  return html.slice(start, html.indexOf("</nav>", start));
}

function tabLink(html, tab) {
  return html.match(new RegExp(`<a [^>]*data-testid="days-tab-${tab}"[^>]*>`))[0];
}

describe("Days tabs replace Jump to (#2336)", function () {
  describe("defaultDaysTab", function () {
    it("opens on Needs review while it has items", function () {
      expect(defaultDaysTab(3)).to.equal("review");
    });

    it("opens on Cash when nothing needs review", function () {
      expect(defaultDaysTab(0)).to.equal("cash");
    });
  });

  describe("parseDaysTab", function () {
    it("accepts the four tabs and nothing else", function () {
      for (const tab of ["cash", "review", "ratio", "categories"]) expect(parseDaysTab(tab)).to.equal(tab);
      expect(parseDaysTab("bogus")).to.equal(undefined);
      expect(parseDaysTab(undefined)).to.equal(undefined);
      expect(parseDaysTab(["review"])).to.equal(undefined);
    });
  });

  describe("the tab bar", function () {
    it("lists Cash, Needs review, Ratio and Categories in order, each with an aria-hidden line icon", function () {
      const bar = tabBar(renderDaysView(data()));
      const order = ["cash", "review", "ratio", "categories"].map((t) => bar.indexOf(`data-testid="days-tab-${t}"`));
      expect(order.every((i) => i > -1)).to.equal(true);
      expect([...order].sort((a, b) => a - b)).to.deep.equal(order);
      expect(bar.match(/<svg[^>]*aria-hidden="true"/g)).to.have.length(4);
      expect(bar).to.include("Needs review");
    });

    it("reuses the lens bar's underline tabs and marks the active one with aria-current", function () {
      const html = renderDaysView(data({ tab: "ratio" }));
      expect(html).to.match(/<nav class="lens-tabs[^"]*"[^>]*aria-label="Check-in sections"/);
      expect(tabLink(html, "ratio")).to.include('aria-current="page"');
      expect(tabLink(html, "ratio")).to.match(/class="lens-tab[^"]*active/);
      expect(tabLink(html, "cash")).to.not.include("aria-current");
    });

    it("switches by htmx into #main and pushes the URL that names month and tab", function () {
      const link = tabLink(renderDaysView(data()), "review");
      expect(link).to.include('href="/days?month=2025-01&amp;tab=review"');
      expect(link).to.include('hx-get="/days?month=2025-01&amp;tab=review"');
      expect(link).to.include('hx-target="#main"');
      expect(link).to.include('hx-push-url="true"');
    });

    it("keeps a narrowed account type filter in the tab links", function () {
      const link = tabLink(renderDaysView(data({ accountTypes: ["cash"] })), "categories");
      expect(link).to.include('href="/days?month=2025-01&amp;tab=categories&amp;accountTypes=cash"');
    });

    it("shows the Needs review count in a pill, and no pill at zero", function () {
      expect(tabBar(renderDaysView(data({ offAmount })))).to.match(/data-testid="days-tab-review-count"[^>]*>1</);
      expect(tabBar(renderDaysView(data()))).to.not.include("days-tab-review-count");
    });
  });

  describe("one section at a time", function () {
    const sections = {
      cash: 'data-testid="cash-position-section"',
      review: 'id="needs-review-section"',
      ratio: 'data-testid="days-ratio-card"',
      categories: 'data-testid="category-view"',
    };

    for (const tab of Object.keys(sections)) {
      it(`renders only the ${tab} section on tab=${tab}`, function () {
        const html = renderDaysView(data({ tab, offAmount }));
        for (const [other, marker] of Object.entries(sections)) {
          expect(html.includes(marker), `${other} on ${tab}`).to.equal(other === tab);
        }
      });
    }

    it("opens on Needs review when it has items and no tab is asked for", function () {
      const html = renderDaysView(data({ offAmount }));
      expect(tabLink(html, "review")).to.include('aria-current="page"');
      expect(html).to.include(sections.review);
    });

    it("opens on Cash when nothing needs review", function () {
      const html = renderDaysView(data());
      expect(tabLink(html, "cash")).to.include('aria-current="page"');
      expect(html).to.include(sections.cash);
    });

    it("names the active tab on the container so reloads keep it", function () {
      expect(renderDaysView(data({ tab: "categories" }))).to.include('data-days-tab="categories"');
    });
  });

  describe("other parts of the page", function () {
    it("puts the account type filter on Cash, Needs review and Categories, not Ratio", function () {
      for (const tab of ["cash", "review", "categories"]) {
        expect(renderDaysView(data({ tab }))).to.include('id="filter-section"');
      }
      expect(renderDaysView(data({ tab: "ratio" }))).to.not.include('id="filter-section"');
    });

    it("puts the rule offer slot on Needs review and Categories, where categories change", function () {
      const slot = 'id="rule-offer-slot"';
      expect(renderDaysView(data({ tab: "review" }))).to.include(slot);
      expect(renderDaysView(data({ tab: "categories" }))).to.include(slot);
      expect(renderDaysView(data({ tab: "cash" }))).to.not.include(slot);
    });

    it("keeps the unplanned recurring reading with Needs review in the current month", function () {
      const slot = 'hx-get="/api/forecasts/recurring/unplanned"';
      expect(renderDaysView(data({ tab: "review" }))).to.include(slot);
      expect(renderDaysView(data({ tab: "cash" }))).to.not.include(slot);
    });

    it("keeps the tab when stepping months", function () {
      const html = renderDaysView(data({ tab: "ratio" }));
      expect(html).to.match(/<a href="\/days\?month=2024-12&amp;tab=ratio"[^>]*data-testid="days-month-prev"/);
      expect(html).to.match(/<a href="\/days\?month=2025-02&amp;tab=ratio"[^>]*data-testid="days-month-next"/);
    });

    it("has no Jump to nav or its styles", function () {
      const html = renderDaysView(data());
      expect(html).to.not.include('class="jump-to-nav"');
      expect(html).to.not.include("jump-to-chips");
      expect(html).to.not.include("jump-to-label");
      expect(html).to.not.include("Jump to");
    });
  });

  describe("Find Match", function () {
    for (const tab of ["review", "categories"]) {
      it(`renders the match modal once on the ${tab} tab, whose rows open it`, function () {
        const html = renderDaysView(data({ tab }));
        expect(html.match(/ id="match-modal"/g)).to.have.length(1);
      });
    }
  });

  describe("Needs review count pill", function () {
    const { renderReviewCountPill } = require("../dist/views/days/DaysTabs");
    it("counts a suggested transfer's two legs once, as the section heading does (#2338)", function () {
      const txn = (id, amount, account) => ({
        transaction_id: id, date: "2025-01-08", account, description: `T${id}`, amount, category: "Transfer",
      });
      const legs = [txn(1, -50, "Checking"), txn(2, 50, "PayPal")];
      const leg = ({ transaction_id, date, account, description, amount }) => ({ transaction_id, date, account, description, amount });
      const html = renderDaysView(
        data({
          tab: "review",
          reconciliation: { ...reconciliation(legs), transfer_suggestions: [{ out: leg(legs[0]), into: leg(legs[1]), unambiguous: true }] },
        }),
      );
      expect(tabBar(html)).to.match(/data-testid="days-tab-review-count"[^>]*>1</);
      expect(html).to.include("Needs Review (1 items)");
    });


    it("reads one item, or many items, to a screen reader", function () {
      expect(renderReviewCountPill(1)).to.include('1<span class="sr-only"> item</span>');
      expect(renderReviewCountPill(3)).to.include('3<span class="sr-only"> items</span>');
    });

    it("shows the count the page carries, so a tab that didn't load Needs review still counts it (#2349)", function () {
      const html = renderDaysView(data({ tab: "ratio", reviewCount: 4 }));
      expect(tabBar(html)).to.match(/data-testid="days-tab-review-count"[^>]*>4</);
    });

    it("opens on Needs review by the page's count when no tab is asked for (#2349)", function () {
      expect(renderDaysView(data({ reviewCount: 2 }))).to.include('data-testid="days-panel-review"');
    });
  });

  describe("a tab rendered without its data (#2349)", function () {
    it("Cash refuses to render zeros it was never given", function () {
      expect(() => renderDaysView(data({ tab: "cash", accountBalances: undefined }))).to.throw(/cash position/);
    });

    it("Categories refuses to render an empty list it was never given", function () {
      expect(() => renderDaysView(data({ tab: "categories", categoryReconciliation: undefined }))).to.throw(/rows/);
    });
  });
});
