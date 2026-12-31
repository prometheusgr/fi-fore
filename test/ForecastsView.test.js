// Plan items, decisions first (#2462): the period month, the answer card, the bar, Show chips and groups of the shared compact row.

const { expect } = require("chai");
const { renderForecastsView } = require("../dist/views/ForecastsView");

const categories = [
  { id: 1, name: "Groceries", parent_id: null, path: "Groceries", depth: 0 },
  { id: 2, name: "Taxes", parent_id: null, path: "Taxes", depth: 0 },
];
const groceries = { id: 11, category: "Groceries", amount: -620, frequency: "monthly", target_month: "2026-09", account_type: "credit", forecast_type: "category" };
const taxes = { id: 14, category: "Taxes", amount: -2400, frequency: "yearly", target_month: "2027-02", account_type: "cash" };
const power = { id: 6, category: "Utilities", title: "City Power", amount: -160, frequency: "monthly", target_month: "2026-09", account_type: "cash" };
const offPlan = { item: groceries, status: { kind: "off-plan", drift: { direction: "over", gap: 87, average: 707, monthsRunning: 3 }, newAmount: -707 }, monthly: -620, bucket: "Needs" };
const suggested = { item: power, status: { kind: "suggested", transactionId: 70, description: "City Power & Water", amount: -168.31 }, monthly: -160, bucket: "Needs" };
const notDue = { item: taxes, status: { kind: "not-due", next: "2027-02" }, monthly: -200, bucket: "Needs" };
const gym = { key: "1|out|gym", label: "Gym Club", category: "Health", accountId: 1, accountName: "Checking", accountType: "cash", frequency: "monthly", amount: -45, startMonth: "2026-09", evidence: [{ id: 1, date: "2026-10-02", amount: -45 }, { id: 2, date: "2026-11-02", amount: -45 }, { id: 3, date: "2026-12-02", amount: -45 }], matched: false };
const answer = {
  offPlan: 1,
  suggested: 1,
  moneyIn: 5700,
  plannedOut: 3967.99,
  leftOver: 1732.01,
  yearlyBills: 3580,
  split: {
    moneyIn: 5700,
    buckets: [
      { bucket: "Needs", amount: 3051.33, share: 53.5, line: 50 },
      { bucket: "Wants", amount: 314.99, share: 5.5, line: 30 },
      { bucket: "Savings", amount: 900, share: 15.8, line: 20 },
    ],
    noPlanLine: 1434,
    noPlanShare: 25.2,
  },
};

function render(overrides = {}) {
  const lines = overrides.lines ?? [offPlan, suggested, notDue];
  return renderForecastsView({
    month: "2026-12",
    today: "2026-12-14",
    grouping: "state",
    includeWhatIf: false,
    filters: {},
    lines,
    groups: [
      { key: "decide", lines: [offPlan, suggested], monthly: -780 },
      { key: "not-due", lines: [notDue], monthly: -200 },
    ],
    history: [gym],
    counts: { "off-plan": 1, suggested: 1, "not-seen": 0, matched: 0, "not-due": 1, history: 1 },
    answer,
    planCount: 3,
    categories,
    scenarios: [],
    ...overrides,
  });
}

const visibleText = (html) => html.replace(/<script[^]*?<\/script>|<style[^]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("ForecastsView: Plan items, decisions first (#2462)", () => {
  it("is a full page titled Plan items with Plan items active in the navigation", () => {
    const html = render();
    expect(html).to.include("<title>Plan items - fi-fore</title>");
    expect(html).to.match(/data-testid="nav-item-forecasts"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-forecasts"/);
  });

  it("puts the period month on the period row, its steps and picker staying on Plan items", () => {
    const html = render({ filters: { category: "Taxes" } });
    expect(html).to.include('data-testid="plan-period-label">December 2026<');
    expect(html).to.include('href="/api/forecasts?month=2026-11&amp;category=Taxes"');
    expect(html).to.include('href="/api/forecasts?month=2027-01&amp;category=Taxes"');
    expect(html).to.include("/days/month-picker?month=2026-12&amp;lens=plan");
    expect(html).to.not.include("Applies in");
  });

  it("answers first: the decisions, the 50/30/20 split and the month's figures", () => {
    const text = visibleText(render());
    expect(text).to.include("2 plan lines need a decision");
    expect(text).to.match(/Needs 54%.*Wants 6%.*Savings 16%/);
    expect(text).to.include("No plan line 25%");
    expect(text).to.include("Money in $5,700");
    expect(text).to.include("Planned out $3,968");
    expect(text).to.include("$1,732 no plan line");
    expect(text).to.include("$3,580 a year");
  });

  it("gives the answer card an id that Add and Dismiss refresh out of band", () => {
    expect(render()).to.match(/<section id="plan-answer" class="card plan-answer"/);
  });

  it("says nothing needs a decision when nothing does", () => {
    expect(visibleText(render({ answer: { ...answer, offPlan: 0, suggested: 0 } }))).to.include("Nothing needs a decision");
  });

  it("has one bar: Search, Filters, Group, + Add plan item as the one primary, and ⋯", () => {
    const html = render();
    const bar = html.slice(html.indexOf('data-testid="plan-bar"'), html.indexOf('data-testid="plan-filter-panel"'));
    expect(bar).to.include('type="search"');
    expect(bar).to.include('data-action="toggle-filters"');
    expect(bar).to.match(/data-group="state"[^>]*aria-pressed="true"[^>]*>State/);
    expect(bar).to.include('data-group="bucket"');
    expect(bar).to.include('data-group="frequency"');
    expect(bar.match(/btn-primary/g)).to.have.length(1);
    expect(bar).to.match(/btn-primary[^>]*data-action="add-forecast"[^>]*>\+ Add plan item/);
    expect(bar).to.include('href="/api/forecasts/import"');
    expect(bar).to.include('href="/api/forecasts/goals"');
    expect(bar).to.include('href="/api/export/workbook?year=2026"');
  });

  it("keeps the bar's results target off its ⋯ links, which open whole pages", () => {
    expect(render()).to.match(/<form id="plan-filter-form"[^>]*hx-disinherit="\*"/);
  });

  it("files account, frequency, category and Include what-if under Filters", () => {
    const html = render();
    const panel = html.slice(html.indexOf('data-testid="plan-filter-panel"'));
    expect(panel).to.include('name="accountType"');
    expect(panel).to.include('name="frequency"');
    expect(panel).to.include('name="category"');
    expect(panel).to.match(/name="whatif"[^>]*value="1"/);
  });

  it("shows a removable chip per active filter", () => {
    const html = render({ filters: { accountType: "credit", q: "gro" } });
    expect(html).to.include('data-testid="plan-filter-chips"');
    expect(html).to.include("Account credit");
    expect(html).to.include("Search “gro”");
  });

  it("counts what-if lines in All when Include what-if lists them", () => {
    const move = { item: { id: 50, category: "Rent", notes: "New flat", amount: -250, frequency: "monthly", target_month: "2026-12", scenario_id: 5 }, status: { kind: "what-if", scenarioId: 5, scenarioName: "Move" }, monthly: -250 };
    const html = render({ includeWhatIf: true, lines: [offPlan, suggested, notDue, move] });
    expect(html).to.match(/data-show=""[^>]*>All <span class="segment-count">5</);
  });

  it("offers Show chips with counts, All pressed by default", () => {
    const html = render();
    expect(html).to.match(/data-show=""[^>]*aria-pressed="true"[^>]*>All <span class="segment-count">4</);
    expect(html).to.match(/data-show="off-plan"[^>]*>Off plan <span class="segment-count">1</);
    expect(html).to.match(/data-show="suggested"[^>]*>Match suggested <span class="segment-count">1</);
    expect(html).to.match(/data-show="not-due"[^>]*>Not due <span class="segment-count">1</);
    expect(html).to.match(/data-show="history"[^>]*>From your history <span class="segment-count">1</);
  });

  it("leads with the decisions, open, and folds what needs nothing into one line", () => {
    const html = render();
    const decide = html.indexOf('data-group-key="decide"');
    const notDueAt = html.indexOf('data-group-key="not-due"');
    expect(decide).to.be.greaterThan(-1);
    expect(notDueAt).to.be.greaterThan(decide);
    expect(html).to.match(/<details class="plan-group"[^>]*data-group-key="decide" open/);
    expect(html).to.match(/<details class="plan-group"[^>]*data-group-key="not-due">/);
    expect(visibleText(html)).to.include("Needs a decision first 2");
    expect(visibleText(html)).to.match(/Not due in December 1 · Taxes/);
  });

  it("lists From your history with Add in place", () => {
    const html = render();
    expect(html).to.include('data-group-key="history"');
    expect(html).to.include("Not in the plan · seen 3 times");
    expect(html).to.include('hx-post="/api/forecasts/recurring/accept"');
  });

  it("shows each bucket's monthly total when grouped by bucket", () => {
    const html = render({ grouping: "bucket", groups: [{ key: "Needs", lines: [offPlan, notDue], monthly: -820 }] });
    expect(visibleText(html)).to.include("Needs 2 · $820 a month");
  });

  it("keeps the reload address and the assign link's attributes on the page", () => {
    const html = render({ assign: { amount: 300, month: "2026-12", category: "Savings" } });
    expect(html).to.match(/id="forecastContent"[^>]*data-reload-url="\/api\/forecasts\?month=2026-12"/);
    expect(html).to.include('data-assign-amount="300"');
    expect(html).to.include('data-assign-category="Savings"');
  });

  it("lands Add and Dismiss back on this page, filters kept", () => {
    const html = render({ filters: { frequency: "monthly" }, show: "history" });
    expect(html).to.include("&quot;return&quot;:&quot;/api/forecasts?month=2026-12&amp;frequency=monthly&amp;show=history&quot;");
  });

  it("carries what Add and Dismiss did, for the controller's Undo", () => {
    const html = render({ outcome: { added: [31], dismissed: { key: "k", label: "Gym Club" } } });
    expect(html).to.include('data-undo-added="[31]"');
    expect(html).to.include('data-undo-dismissed-key="k"');
  });

  it("invites the first plan item when there are none", () => {
    const html = render({ lines: [], groups: [], history: [], planCount: 0, counts: { "off-plan": 0, suggested: 0, "not-seen": 0, matched: 0, "not-due": 0, history: 0 } });
    expect(visibleText(html)).to.include("No plan items yet");
    expect(html).to.match(/data-testid="empty-state"[\s\S]*class="btn btn-secondary" data-testid="empty-state-action"[\s\S]*>Import from a spreadsheet<\/a>/);
  });

  it("names what filtered everything out, with Clear filters", () => {
    const html = render({ lines: [], groups: [], history: [], filters: { category: "Taxes" } });
    expect(visibleText(html)).to.include("No plan items match Category Taxes.");
  });

  it("is gone: intro lines, the header buttons, When and What cards, Starts and Ends, the year strip", () => {
    const html = render();
    expect(html).to.not.include("forecasts-intro");
    expect(html).to.not.include("Recurring in your history");
    expect(html).to.not.include("<legend>When</legend>");
    expect(html).to.not.include("month-strip");
    expect(html).to.not.include("<table");
    expect(html).to.not.include("onclick");
  });

  it("carries the one Change from dialog: a new amount and what the months before keep (#2463)", () => {
    const html = render();
    expect(html.match(/id="plan-change-from-modal"/g)).to.have.length(1);
    expect(html).to.match(/id="plan-change-from-modal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="plan-change-from-title"/);
    expect(html).to.match(/<label for="plan-change-from-amount">New amount<\/label>\s*<input type="number"[^>]*id="plan-change-from-amount"[^>]*name="amount"[^>]*required/);
    expect(html).to.include('data-testid="plan-change-from-hint"');
    expect(html).to.match(/form="plan-change-from-form"[^>]*data-testid="plan-change-from-submit"/);
  });

  it("runs on the plan items controller", () => {
    const html = render();
    expect(html).to.include('data-controller="plan-items"');
    expect(html).to.include('<script src="/forecast-controller.js"></script>');
  });
});

describe("ForecastsView bulk selection (#2728)", () => {
  it("puts a named checkbox on every plan line but not on a history row", () => {
    const html = render();
    expect(html).to.include('aria-label="Select Groceries"');
    expect(html).to.include('aria-label="Select City Power"');
    expect(html).to.include('aria-label="Select Taxes"');
    expect(html.match(/data-action="txn-select-row"/g)).to.have.length(3);
  });

  it("holds a closed bulk bar for forecast items with the label field and both actions", () => {
    const html = render();
    expect(html).to.match(/data-controller="bulk-label"[^>]*data-kind="forecast"/);
    expect(html).to.match(/data-testid="txn-bulk-bar"[^>]*hidden/);
    expect(html).to.include('data-action="txn-bulk-add"');
    expect(html).to.include('data-action="txn-bulk-remove"');
    expect(html).to.include('data-testid="txn-bulk-label"');
    expect(html).to.include('<script src="/bulk-label-controller.js"></script>');
  });

  it("never offers Select all matching: the plan page is not paged", () => {
    expect(render()).to.match(/data-testid="txn-bulk"[^>]*data-total="3"[^>]*data-page-count="3"/);
  });

  it("shows no bar when there are no plan lines", () => {
    const html = render({ lines: [], groups: [], planCount: 0, history: [] });
    expect(html).to.not.include('data-testid="txn-bulk"');
  });
});
