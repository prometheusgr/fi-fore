const { expect } = require("chai");
const {
  renderHomeView,
  renderHomeHeadline,
  renderHomeNeedsYou,
  renderHomeRatioCard,
  renderHomeCardError,
  renderHomeMonthsChartCard,
  getHomeRatioStyles,
  HOME_CARD_ERROR_TEXT,
} = require("../dist/views/HomeView");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");
const { ratioDollars, largestRatioGap } = require("../dist/services/ratioDollars");

const thisMonth = getCurrentMonth();
const pastMonth = addMonths(thisMonth, -1);
const futureMonth = addMonths(thisMonth, 1);

const ratios = {
  period: "x",
  periodLabel: "March",
  monthsIncluded: 1,
  averageIncome: 4000,
  unassignedAmount: 0,
  ratios: [
    { categoryName: "Needs", targetPercentage: 50, actualPercentage: 45, variance: -5, colorCode: "#2e7d32" },
    { categoryName: "Wants", targetPercentage: 30, actualPercentage: 5, variance: -25, colorCode: "#ef6c00" },
    { categoryName: "Savings", targetPercentage: 20, actualPercentage: 50, variance: 30, colorCode: "#1565c0" },
  ],
};

const forecastRatios = {
  ...ratios,
  periodLabel: "Forecast",
  ratios: ratios.ratios.map((r, i) => ({ ...r, actualPercentage: [55, 25, 20][i] })),
};

const cardDollars = (overrides) =>
  ratioDollars(overrides.forecast === undefined ? forecastRatios : overrides.forecast, overrides.current === undefined ? ratios : overrides.current);

const ratioCard = (overrides = {}) => ({
  month: thisMonth,
  hasForecast: true,
  ruleActive: true,
  forecast: forecastRatios,
  current: ratios,
  currentBlendsPlan: true,
  spent: 3240,
  planned: 4100,
  dollars: cardDollars(overrides),
  largestGap: largestRatioGap(cardDollars(overrides)),
  ...overrides,
});

const page = (overrides = {}) =>
  renderHomeView({ month: "2026-11", hasAccounts: true, setup: {}, ...overrides });

describe("HomeView (#1168)", () => {
  describe("renderHomeView", () => {
    it("is a navigation-wrapped page with Home active", () => {
      const html = page();

      expect(html).to.include('data-testid="page-container"');
      expect(html).to.match(/data-testid="nav-item-home"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-home"/);
    });

    it("opens with the period row: the month and its words, no steppers and no tabs (K3, #2374)", () => {
      const html = page({ today: "2026-11-13" });
      const row = html.slice(html.indexOf('class="period-row"'));

      expect(html.match(/class="period-row"/g)).to.have.length(1);
      expect(html.indexOf('class="period-row"')).to.be.lessThan(html.indexOf('class="home-cards"'));
      expect(row).to.match(/data-testid="home-period-label">November 2026</);
      expect(row).to.match(/data-testid="home-period-relative">This month · day 13 of 30</);
      expect(html).not.to.include("period-step");
      expect(html).not.to.include("period-row-tabs");
    });

    it("lazy-loads Months ahead in place of Where am I headed (#1289, #2381)", () => {
      const html = page();

      expect(html).to.match(/data-testid="home-months-chart"[\s\S]*<h3>Months ahead<\/h3>[\s\S]*hx-get="\/api\/home\/months-chart"/);
      expect(html).to.not.include("Monthly Financial Overview");
      expect(html).to.not.include("Where am I headed");
    });

    it("answers first: the headline, then Needs you, Ratio and Months ahead, in that order on every width (#2381)", () => {
      const html = page();
      const order = ["headline", "needs-you", "ratio", "months-chart"].map((card) => html.indexOf(`/api/home/${card}`));

      expect(order.every((at) => at > -1)).to.equal(true);
      expect(order).to.deep.equal([...order].sort((a, b) => a - b));
      expect(html).to.include('hx-get="/api/home/ratio?month=2026-11"');
    });

    it("drops Cash Status, Cushion, Your data and the next-step banner from Home (#2381)", () => {
      const html = page();

      for (const gone of ["cash-status", "cushion", "your-data", "next-step"]) expect(html).to.not.include(`/api/home/${gone}`);
      expect(html).to.not.include("Cash Status");
    });

    it("removes the Needs you slot when its answer is empty, so nothing shows when nothing needs you", () => {
      expect(page()).to.match(/data-testid="home-needs-you-slot"[^>]*hx-swap="outerHTML"/);
    });

    it("has no headline or Needs you without accounts", () => {
      const html = page({ hasAccounts: false });

      expect(html).to.not.include("/api/home/headline");
      expect(html).to.not.include("/api/home/needs-you");
    });

    it("titles the ratio card Ratio and names the month (#1290)", () => {
      expect(page()).to.match(/<h3>Ratio · November 2026<\/h3>/);
    });

    it("shows the getting-started panel and hides the cards when there are no accounts", () => {
      const html = page({ hasAccounts: false, setup: { setupProgress: { newestMonth: null, hasForecast: false } } });

      expect(html).to.include("getting-started-panel");
      expect(html).to.not.include('data-testid="home-headline-slot"');
      expect(html).to.not.include('data-testid="home-ratio"');
    });


    it("keeps a quiet next step under the panel with no accounts, so dismissing it never leaves Home blank", () => {
      const html = page({ hasAccounts: false, setup: { setupProgress: { newestMonth: null, hasForecast: false } } });

      expect(html).to.include('data-testid="empty-state"');
      expect(html).to.include("btn-secondary");
    });

    it("offers a next step when there are no accounts and the guide is dismissed", () => {
      const html = page({ hasAccounts: false, setup: {} });

      expect(html).to.include('data-testid="empty-state"');
      expect(html).to.not.include('data-testid="home-headline-slot"');
    });
  });

  describe("renderHomeHeadline (#2381)", () => {
    const cashStatus = {
      currentMonth: "2026-12",
      accountBalances: { cash: { actual: 17134.5, forecast: 0 }, credit: { actual: -931.91, forecast: 0 }, investment: { actual: 23718.46, forecast: 0 } },
      priorMonthCashBalance: 17002.81,
      cashChurnData: { totalInflows: 2850, totalOutflows: -2718.31, inflowCount: 1, outflowCount: 1 },
      cashForecastData: {
        incomeTotal: 5700, expenseTotal: -4139.52, incomeItemCount: 1, expenseItemCount: 1,
        projectionBasis: "remaining", projectionIncomeTotal: 2850, projectionExpenseTotal: -1429.52,
      },
      accountTypes: ["cash", "credit", "investment"],
      rows: { churn: [], plan: { income: [], expense: [], projectionIncome: [{ kind: "item", label: "Pay", detail: null, date: "2026-12-31", amount: 2850, planned: null }], projectionExpense: [] } },
    };
    const headline = (overrides = {}) => ({ kind: "on-plan", month: "2026-12", monthEnd: 18554.98, planGap: -8.31, overBy: 0, cushionMonths: 4.8, ...overrides });
    const render = (overrides, lastCheckInAt = null) => renderHomeHeadline(headline(overrides), cashStatus, "2026-12-13", lastCheckInAt);

    it("ends the muted detail line with how long since the last check-in, rewritten to the viewer's day (J1.5, #2393)", () => {
      const html = render({}, "2026-12-07 09:00:00");

      expect(html).to.match(/data-testid="home-headline-detail"[^>]*>Ends at [^<]* · cash covers 4\.8 months of Needs <span class="home-last-checkin" data-testid="home-last-checkin">· Last check-in <time datetime="2026-12-07T09:00:00\.000Z" data-local-age>2026-12-07<\/time><\/span><\/p>/);
    });

    it("says no check-in yet when there has never been one, and still on a line with no plan gap or cushion", () => {
      expect(render()).to.match(/data-testid="home-last-checkin">· No check-in yet</);
      expect(render({ planGap: null, cushionMonths: null }, "2026-12-07 09:00:00")).to.match(/Ends at \$18,554\.98 <span class="home-last-checkin" data-testid="home-last-checkin">/);
    });

    it("says the month is on plan, then the month end against the plan and the cushion in one muted line", () => {
      const html = render();

      expect(html).to.match(/data-testid="home-headline-text"[^>]*>December is on plan</);
      expect(html).to.match(/data-testid="home-headline-detail"[^>]*>Ends at \$18,554\.98, \$8\.31 under plan · cash covers 4\.8 months of Needs /);
      expect(html).to.include('data-verdict="on-plan"');
    });

    it("names the one thing that isn't on plan", () => {
      expect(render({ kind: "over-plan", overBy: 360.48 })).to.match(/home-headline-text"[^>]*>December&#39;s money out is \$360\.48 over plan</);
      expect(render({ kind: "below-zero", monthEnd: -40 })).to.match(/home-headline-text"[^>]*>December ends below zero</);
      expect(render({ kind: "below-zero", monthEnd: 2800 }), "below zero now, back above by month end").to.match(/home-headline-text"[^>]*>Cash is below zero now</);
      expect(render({ kind: "cushion-short", cushionMonths: 0.6 })).to.match(/home-headline-text"[^>]*>Cash covers 0\.6 months of Needs</);
      expect(render({ kind: "no-plan", planGap: null, cushionMonths: null })).to.match(/home-headline-text"[^>]*>December has no plan yet</);
    });

    it("leaves out what it can't say: no plan gap, no cushion", () => {
      expect(render({ planGap: null, cushionMonths: null })).to.match(/home-headline-detail"[^>]*>Ends at \$18,554\.98 </);
      expect(render({ planGap: 0 })).to.include("Ends at $18,554.98, on plan");
      expect(render({ kind: "cushion-short", cushionMonths: 0.6 }), "the sentence already says it").to.match(/home-headline-detail"[^>]*>Ends at \$18,554\.98, \$8\.31 under plan </);
    });

    it("never says it with color alone: each verdict has its own icon and words", () => {
      expect(render()).to.match(/class="home-headline-icon home-headline-icon-good"/);
      expect(render({ kind: "over-plan", overBy: 1 })).to.match(/class="home-headline-icon home-headline-icon-danger"/);
      expect(render({ kind: "cushion-short", cushionMonths: 0.5 })).to.match(/class="home-headline-icon home-headline-icon-attention"/);
    });

    it("draws Days' three Cash tiles without their Still to come lists, each opening Days › Cash", () => {
      const html = render();
      const tiles = html.match(/<a [^>]*class="cash-tile [^"]*"[^>]*>/g);

      expect(tiles).to.have.length(3);
      for (const tile of tiles) expect(tile).to.include('href="/days?tab=cash"').and.include('hx-get="/days?tab=cash"');
      expect(html).to.not.include("cash-tile-to-come");
      expect(html).to.not.include("Still to come");
      expect(html).to.not.include("<button");
      expect(html).to.match(/data-testid="cash-tile-in"[\s\S]*Money in so far[\s\S]*\+\$2,850\.00[\s\S]*of \+\$5,700\.00 planned · \+\$2,850\.00 to come/);
      expect(html).to.match(/data-testid="cash-tile-cash"[\s\S]*Cash now[\s\S]*\$17,134\.50[\s\S]*Month ends at \$18,554\.98, \$8\.31 under plan/);
    });

    it("leaves Credit and Investment off Home", () => {
      const html = render();

      expect(html).to.not.include("Investment");
      expect(html).to.not.include("cash-tiles-also");
    });

    it("opens Days from the headline", () => {
      expect(render()).to.match(/href="\/days"[^>]*data-testid="home-headline-days-link"[^>]*>Open Check-in ›</);
    });
  });

  describe("renderHomeNeedsYou (#2381)", () => {
    const attention = (reason, word, actionLabel = "Import") => ({ reason, tone: "attention", word, actionLabel, actionUrl: "/api/import" });
    const account = (overrides) => ({ kind: "account", accountId: 2, name: "Rainy Day Savings", attention: attention("old", "Not updated in 6 days"), source: "csv", bankName: "Ally Bank", action: "import-csv", ...overrides });

    it("is nothing at all when nothing needs you", () => {
      expect(renderHomeNeedsYou([], "2026-12")).to.equal("");
    });

    it("names the year of a review month from another year", () => {
      const html = renderHomeNeedsYou([{ kind: "review", month: "2025-12", count: 9 }, { kind: "review", month: "2026-11", count: 2 }], "2026-12");

      expect(html).to.include("9 to review in December 2025").and.include("2 to review in November<");
    });

    it("lists the review count with its source line and one Review button into Days › Needs review", () => {
      const html = renderHomeNeedsYou([{ kind: "review", month: "2026-12", count: 7 }], "2026-12");

      expect(html).to.match(/<h3[^>]*>Needs you<\/h3>/);
      expect(html).to.match(/data-testid="home-needs-you-row"[\s\S]*7 to review in December[\s\S]*Check-in › Needs review/);
      expect(html).to.match(/href="\/days\?month=2026-12&(amp;)?tab=review"[^>]*class="btn btn-secondary btn-sm"[^>]*>Review</);
      expect(html.match(/class="btn /g)).to.have.length(1);
    });

    it("words a stale CSV account with its bank, and Import CSV picks the account", () => {
      const html = renderHomeNeedsYou([account()], "2026-12");

      expect(html.replace(/<[^>]+>/g, "")).to.include("Rainy Day Savings: not updated in 6 days");
      expect(html).to.include("CSV from Ally Bank");
      expect(html).to.match(/href="\/api\/import\?option=csv&(amp;)?select=2"[^>]*>Import CSV</);
      expect(html).to.include('aria-label="Import CSV Rainy Day Savings: not updated in 6 days"');
    });

    it("gives each account action its own button", () => {
      expect(renderHomeNeedsYou([account({ source: "bank-site", action: "bank-site" })], "2026-12")).to.match(/href="\/api\/import\?option=download&(amp;)?account=2"[^>]*>Open bank site</).and.include("Ally Bank website");
      expect(renderHomeNeedsYou([account({ source: "sync", action: "sync" })], "2026-12")).to.match(/>Sync with SimpleFIN</).and.include("SimpleFIN · Ally Bank");
      expect(renderHomeNeedsYou([account({ action: "reconnect", attention: attention("reauth", "Needs a new SimpleFIN sign-in", "Reconnect") })], "2026-12")).to.match(/href="\/api\/live-connections"[^>]*>Reconnect SimpleFIN</);
      expect(renderHomeNeedsYou([account({ bankName: null, attention: attention("never", "Never imported") })], "2026-12").replace(/<[^>]+>/g, "")).to.include("CSV import").and.include("Rainy Day Savings: never imported");
    });

    it("offers Sync only once the request guard opens (#2441), and Home's links name the desktop Import window page (#2396)", () => {
      const sync = account({ source: "sync", action: "sync", bankName: "Ally Bank" });
      const waiting = renderHomeNeedsYou([sync], "2026-12", 21);
      expect(waiting).to.match(/<button[^>]*data-testid="home-needs-you-action" disabled[^>]*>SimpleFIN sync in 21h</);
      expect(waiting).to.not.match(/<a [^>]*home-needs-you-action/);
      expect(waiting).to.include("SimpleFIN · Ally Bank · held so SimpleFIN doesn&#39;t disable the token");
      expect(renderHomeNeedsYou([sync], "2026-12", 0)).to.match(/<a [^>]*data-import-window-url="\/api\/import\?standalone=true"[^>]*>Sync with SimpleFIN</);
      expect(renderHomeNeedsYou([account()], "2026-12", 21)).to.match(/data-import-window-url="\/api\/import\?standalone=true&(amp;)?option=csv&(amp;)?select=2"[^>]*>Import CSV</);
    });

    it("links an account's name to its own page (#2470)", () => {
      expect(renderHomeNeedsYou([account()], "2026-12")).to.match(/<a href="\/api\/accounts\/2" hx-get="\/api\/accounts\/2"[^>]*data-testid="home-needs-you-account"[^>]*>Rainy Day Savings<\/a>: not updated in 6 days/);
    });

    it("names transactions for accounts you don't have, with Link them on Accounts (#1724)", () => {
      const html = renderHomeNeedsYou([{ kind: "link-accounts", transactionCount: 3, accountCount: 1, hasAccounts: true }], "2026-12");

      expect(html).to.include("3 transactions name an account you don&#39;t have yet");
      expect(html).to.match(/href="\/api\/accounts"[^>]*>Link them</);
    });

    it("escapes account and bank names", () => {
      const html = renderHomeNeedsYou([account({ name: "<b>x</b>", bankName: "<i>y</i>" })], "2026-12");

      expect(html).to.not.include("<b>x</b>");
      expect(html).to.not.include("<i>y</i>");
    });
  });

  describe("renderHomeRatioCard (#1290)", () => {
    it("opens on the view switch with no key above it (#2254)", () => {
      const html = renderHomeRatioCard(ratioCard());

      expect(html).to.not.include("home-ratio-key");
      expect(html).to.not.include("home-ratio-series");
      expect(html).to.not.include("home-ratio-basis");
      expect(html.indexOf('<div class="home-ratio"')).to.be.lessThan(html.indexOf('data-testid="ratio-view-switch"'));
      expect(html.slice(html.indexOf('<div class="home-ratio"'), html.indexOf('data-testid="ratio-view-switch"'))).to.not.include("<li");
    });

    it("shows the four views as underline tabs, Targets first, (#2201, #2381)", () => {
      const html = renderHomeRatioCard(ratioCard());
      const tab = (view) => html.match(new RegExp(`<button[^>]*data-testid="ratio-view-${view}"[^>]*>`))[0];

      expect(html).to.match(/data-testid="ratio-view-switch"[^>]*role="tablist"|role="tablist"[^>]*data-testid="ratio-view-switch"/);
      expect(tab("targets")).to.include('role="tab"').and.include('aria-selected="true"').and.include("lens-tab");
      expect(tab("gap")).to.include('aria-selected="false"').and.include('tabindex="-1"');
      expect(html).to.not.include("segmented");
      expect(html).to.not.include("aria-pressed");
      expect(html).to.match(/role="tabpanel"[^>]*data-testid="ratio-panel-targets"/);
      for (const view of ["targets", "scorecard", "gap", "columns"]) expect(html).to.include(`data-testid="ratio-panel-${view}"`);
      expect(html.indexOf('data-testid="ratio-panel-columns"')).to.be.lessThan(html.indexOf('data-testid="ratio-columns"'));
      expect(html).to.include('data-testid="ratio-target-amount-needs"');
      expect(html).to.include('data-testid="ratio-scorecard"');
      expect(html).to.include('data-testid="ratio-gap"');
    });

    it("opens on the household's saved view (#2201)", () => {
      const html = renderHomeRatioCard(ratioCard(), "scorecard");

      expect(html).to.include('data-ratio-view="scorecard"');
      expect(html).to.match(/data-testid="ratio-panel-targets"[^>]*hidden/);
      expect(html).to.not.match(/data-testid="ratio-panel-scorecard"[^>]*hidden/);
    });

    it("links each bucket to its drill-in in every view (#2201)", () => {
      const html = renderHomeRatioCard(ratioCard());

      expect(html.match(/data-testid="ratio-bucket-link-wants"/g)).to.have.length(4);
    });

    it("offers no views without a reading (#2201)", () => {
      expect(renderHomeRatioCard(ratioCard({ ruleActive: false }))).to.not.include("ratio-view-switch");
      expect(renderHomeRatioCard(ratioCard({ current: null, forecast: null }))).to.not.include("ratio-view-switch");
    });

    it("styles every view (#2201)", () => {
      const styles = getHomeRatioStyles();

      for (const rule of [".ratio-targets-row", ".ratio-score", ".ratio-gap-row", ".ratio-view-switch", ".lens-tab"]) expect(styles).to.include(rule);
    });

    it("colors the card's links --accent-hover, which reads on the card (#2381)", () => {
      expect(getHomeRatioStyles()).to.match(/\.home-card a[^{]*\{[^}]*color: var\(--accent-hover\)/);
    });

    it("offers Save as image in the card's menu, off its face, and nothing to save with no spending (#1898, #2381)", () => {
      const html = renderHomeRatioCard(ratioCard());
      const menu = html.slice(html.indexOf('data-testid="ratio-menu"'));

      expect(html).to.match(/<div class="ratio-menu" data-overflow-menu[^>]*data-testid="ratio-menu"/);
      expect(menu).to.match(/<button[^>]*aria-label="More for the ratio"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/);
      expect(menu).to.match(/data-action="open-ratio-image"[^>]*>Save as image</);
      expect(html).to.not.include("btn btn-secondary btn-sm ratio-image-open");
      expect(html.indexOf('data-testid="ratio-menu"')).to.be.lessThan(html.indexOf('data-testid="ratio-panel-targets"'));
      expect(renderHomeRatioCard(ratioCard({ current: null }))).to.not.include("open-ratio-image");
      expect(getHomeRatioStyles()).to.include(".ratio-image-preview");
    });

    it("draws a Forecast and an Actual column per bucket against its target line, with no frames or hatching (#1774)", () => {
      const html = renderHomeRatioCard(ratioCard());

      for (const key of ["needs", "wants", "savings"]) {
        expect(html).to.include(`data-testid="ratio-column-${key}-forecast"`);
        expect(html).to.include(`data-testid="ratio-column-${key}-actual"`);
        expect(html).to.include(`data-testid="ratio-target-${key}"`);
      }
      for (const gone of ["ratio-bar-frame", "ratio-bar-pending", "ratio-bar-guide", "ratio-bar-tick", "is-framed"]) {
        expect(html, gone).not.to.include(gone);
      }
    });

    it("gives each bucket its target and Actual's gap in points (#1774)", () => {
      const html = renderHomeRatioCard(ratioCard());
      const gap = (key) => html.match(new RegExp(`data-testid="ratio-gap-${key}"[^>]*>([^<]*)<`))[1];

      expect(gap("needs")).to.equal("target 50% · actual −5");
      expect(gap("wants")).to.equal("target 30% · actual −25");
      expect(gap("savings")).to.equal("target 20% · actual +30");
    });

    it("stacks Actual's plan still to come on its spent part (#1774)", () => {
      const blended = { ...ratios, ratios: ratios.ratios.map((r, i) => ({ ...r, pendingPercentage: [10, 0, 50][i] })) };
      const html = renderHomeRatioCard(ratioCard({ current: blended }));

      expect(html).to.include('data-testid="ratio-column-needs-actual"');
      expect(html).to.include("ratio-col-pending");
      expect(html).to.include("actual 45% (spent 35% + 10% still to come)");
    });

    it("calls the plan Plan everywhere on the card, never Forecast (#2201)", () => {
      const html = renderHomeRatioCard(ratioCard({ forecast: { ...forecastRatios, unassignedAmount: 80 } }));

      expect(html.replace(/<[^>]+>/g, "")).to.not.match(/forecast/i);
      expect(html).to.match(/title="Needs plan: /);
      expect(html).to.include("*Plan includes $80.00 unassigned");
      expect(html).to.match(/<li>Needs: plan \d+%/);
    });

    it("keeps the Savings star and names the series whose share includes unassigned income", () => {
      const html = renderHomeRatioCard(ratioCard({ current: { ...ratios, unassignedAmount: 120 } }));

      expect(html).to.match(/data-testid="ratio-column-savings-actual"[^]*?class="ratio-col-value">50%\*</);
      expect(html).to.include("*Actual includes $120.00 unassigned");
    });

    it("drops the stacked rows and the side-by-side container query from the card styles", () => {
      const css = getHomeRatioStyles();
      expect(css).not.to.include("@container");
      expect(css).not.to.include("home-ratio-rows");
      expect(css).not.to.include(".home-ratio-row ");
    });

    const footer = (html) => html.slice(html.indexOf('data-testid="home-ratio-spent"'));

    it("ends on one Breakdown and one Budget Rules link beside the spent line (#2254)", () => {
      const html = renderHomeRatioCard(ratioCard());

      expect(footer(html)).to.match(new RegExp(`href="/api/month/mix[?]month=${thisMonth}&amp;breakdown=current#ratio-current"[^>]*data-testid="home-ratio-current-link"[^>]*>Breakdown ›`));
      expect(footer(html)).to.match(/href="\/budget-rules\/config"[^>]*data-testid="home-ratio-target-link"[^>]*>Budget Rules ›/);
      expect(html.match(/Breakdown ›/g)).to.have.length(1);
      expect(html.match(/Budget Rules ›/g)).to.have.length(1);
      expect(html).to.not.include("home-ratio-forecast-link");
      expect(footer(html)).to.include('hx-swap="innerHTML show:#ratio-current:top"');
    });

    it("links Breakdown to the Actual block when nothing is left to come", () => {
      const html = renderHomeRatioCard(ratioCard({ currentBlendsPlan: false }));

      expect(footer(html)).to.include("breakdown=actual#ratio-actual");
    });

    it("links Breakdown to the Plan block when there is no spending (#2254)", () => {
      const html = renderHomeRatioCard(ratioCard({ current: null, spent: 0 }));

      expect(footer(html)).to.match(new RegExp(`breakdown=forecast#ratio-forecast"[^>]*data-testid="home-ratio-forecast-link"`));
      expect(html).to.not.include("home-ratio-current-link");
      expect(html).to.match(/data-testid="ratio-column-needs-actual"[^>]*style="height: 0%"/);
      expect(html).to.include('data-testid="ratio-column-needs-forecast"');
    });

    it("links each bucket name to its drill-in on Months › Mix (#1815)", () => {
      const html = renderHomeRatioCard(ratioCard());
      const link = html.match(/<a [^>]*data-testid="ratio-bucket-link-wants"[^>]*>/)[0];

      expect(link).to.include(`href="/api/month/mix?month=${thisMonth}&amp;breakdown=current&amp;bucket=wants#ratio-current"`);
      expect(link).to.include('hx-swap="innerHTML show:#ratio-current:top"');
      expect(renderHomeRatioCard(ratioCard({ currentBlendsPlan: false }))).to.include("breakdown=actual&amp;bucket=needs#ratio-actual");
    });

    it("leaves bucket names plain when nothing is spent yet (#1815)", () => {
      expect(renderHomeRatioCard(ratioCard({ current: null, spent: 0 }))).not.to.include("ratio-bucket-link-");
    });

    it("says spent of planned", () => {
      expect(renderHomeRatioCard(ratioCard())).to.match(/Spent \$3,240\.00 of[\s\S]*\$4,100\.00[\s\S]*planned/);
    });

    it("asks for a plan when there is no forecast", () => {
      const html = renderHomeRatioCard(ratioCard({ hasForecast: false }));

      expect(html).to.include("Add your plan to see where you&#39;re headed");
      expect(html).to.match(/data-testid="empty-state-action"|href="\/api\/forecast"/);
      expect(html).to.not.include("ratio-columns");
    });

    it("says the plan items are in no bucket on one line, linking to where to assign them, Categories (#1380, #2254, #2477)", () => {
      const html = renderHomeRatioCard(ratioCard({ forecast: null, planItemsOutsideBuckets: true }));
      const note = html.match(/<span class="home-note">Plan items are not in a bucket\.[^]*?<\/span>\s*<\/span>|<span class="home-note">Plan items are not in a bucket\.[^]*?<\/a><\/span>/)[0];

      expect(html).to.not.include("No plan items");
      expect(note).to.include('href="/api/categories"');
      expect(note).to.include('data-testid="home-ratio-forecast-bucket-link"');
      expect(note).to.not.include("<li");
    });

    it("says it too when the month has no spending either (#1380)", () => {
      const html = renderHomeRatioCard(ratioCard({ forecast: null, current: null, planItemsOutsideBuckets: true }));

      expect(html).to.not.include("No spending or plan items");
      expect(html).to.include("not in a bucket");
    });

    it("breaks down the Actual block when the month has no plan items (#1365)", () => {
      const html = renderHomeRatioCard(ratioCard({ forecast: null, currentBlendsPlan: false }));

      expect(footer(html)).to.include("breakdown=actual");
      expect(html).to.include('data-testid="ratio-column-needs-actual"');
    });

    it("links to Months › Mix when the month has neither spending nor plan items", () => {
      const html = renderHomeRatioCard(ratioCard({ forecast: null, current: null }));

      expect(html).to.include("No spending or plan items yet this month.");
      expect(html).to.include(`href="/api/month/mix?month=${thisMonth}"`);
      expect(html).to.include('data-testid="home-ratio-mix-link"');
    });

    describe("empty copy follows the month shown (#1376)", () => {
      const label = (month) => new Date(`${month}-15T12:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "long" });

      it("reads true for a past month", () => {
        const none = renderHomeRatioCard(ratioCard({ month: pastMonth, forecast: null, current: null }));
        expect(none).to.include(`No spending or plan items in ${label(pastMonth)}.`);
        expect(none).to.not.match(/yet|this month/);
        const cur = renderHomeRatioCard(ratioCard({ month: pastMonth, current: null }));
        expect(cur).to.include("target 50% · no spending<");
      });

      it("reads true for a future month", () => {
        const none = renderHomeRatioCard(ratioCard({ month: futureMonth, forecast: null, current: null }));
        expect(none).to.include(`No spending or plan items in ${label(futureMonth)} yet.`);
        expect(none).to.not.include("this month");
      });
    });

    it("points to Budget Rules when no rule is active", () => {
      const html = renderHomeRatioCard(ratioCard({ ruleActive: false, forecast: null, current: null }));

      expect(html).to.include("No 50/30/20 rule is active.");
      expect(html).to.include('href="/budget-rules/config"');
    });
  });

  describe("renderHomeMonthsChartCard (#1289, #1858)", () => {
    const flows = [
      { month: "2026-10", when: "past", incomeActual: 5200, incomePlan: 0, spendingActual: 2400, spendingPlan: 0, net: 2800 },
      { month: "2026-11", when: "now", incomeActual: 3000, incomePlan: 2000, spendingActual: 2000, spendingPlan: 800, net: 2200 },
      { month: "2026-12", when: "plan", incomeActual: 0, incomePlan: 5000, spendingActual: 0, spendingPlan: 2300, net: 2700 },
      { month: "2027-01", when: "plan", incomeActual: 0, incomePlan: 5000, spendingActual: 0, spendingPlan: 2300, net: 2700 },
    ];
    const canvas = (html) => html.match(/<canvas[^>]*data-testid="home-flows-chart"[^>]*>/)[0];
    const attr = (tag, name) => JSON.parse(tag.match(new RegExp(`data-${name}="([^"]*)"`))[1].replace(/&quot;/g, '"'));

    it("draws income, spending and net per month, with no balance and not Months' canvas", () => {
      const html = renderHomeMonthsChartCard(flows);
      const tag = canvas(html);

      expect(attr(tag, "income-actual")).to.deep.equal([5200, 3000, 0, 0]);
      expect(attr(tag, "income-plan")).to.deep.equal([0, 2000, 5000, 5000]);
      expect(attr(tag, "spending-actual")).to.deep.equal([2400, 2000, 0, 0]);
      expect(attr(tag, "spending-plan")).to.deep.equal([0, 800, 2300, 2300]);
      expect(attr(tag, "net")).to.deep.equal([2800, 2200, 2700, 2700]);
      expect(html).to.not.include('id="dashboardChart"');
      expect(html).to.not.match(/balance/i);
    });

    it("labels months short, this month Now, and the year where it turns", () => {
      const tag = canvas(renderHomeMonthsChartCard(flows));

      expect(attr(tag, "labels")).to.deep.equal(["Oct", "Now", "Dec", "Jan ’27"]);
      expect(attr(tag, "titles")).to.deep.equal(["Oct 2026", "Nov 2026 so far + plan", "Dec 2026 plan", "Jan 2027 plan"]);
      expect(tag).to.include('data-now-index="1"');
    });

    it("names every month's values in the chart's label", () => {
      const label = canvas(renderHomeMonthsChartCard(flows)).match(/aria-label="([^"]*)"/)[1];

      expect(label).to.include("Oct 2026: income $5,200, spending $2,400, net $2,800");
      expect(label).to.include("Nov 2026 so far + plan: income $5,000, spending $2,800, net $2,200");
    });

    it("keys the series in one line instead of the chart's legend", () => {
      const html = renderHomeMonthsChartCard(flows);

      expect(html).to.match(/data-testid="home-flows-key"[\s\S]*Income[\s\S]*Spending[\s\S]*Net[\s\S]*plan/);
      expect(html).to.not.include("Current Month Highlight");
    });

    it("links to Month", () => {
      expect(renderHomeMonthsChartCard(flows)).to.match(/href="\/api\/month"[^>]*data-testid="home-months-chart-link"/);
    });
  });

  describe("renderHomeCardError", () => {
    it("tells the user to reload", () => {
      expect(HOME_CARD_ERROR_TEXT).to.equal("Couldn't load this. Reload to try again.");
      expect(renderHomeCardError()).to.include("Couldn&#39;t load this. Reload to try again.");
    });
  });
});
