// Days opens with the period row: steppers around the month chip that opens the picker, its relative words, then Days' tabs (#2335, K3 #2374).

const { expect } = require("chai");
const { renderDaysView } = require("../dist/views/DaysView");
const { renderMonthPickerList, renderLensMonthPickerList } = require("../dist/views/days/MonthHeader");

function reconciliation() {
  return {
    summary: { cross_month_matches: [] },
    unmatched_transactions: [],
    reviewed_forecasts: [],
    reviewed_transactions: [],
    unmatched_forecasts: [],
    forecast_items: [],
    transactions: [],
    transfer_transactions: [],
    matched_pairs: [],
  };
}

function data(overrides = {}) {
  return {
    currentMonth: "2026-12",
    categories: [],
    categoryData: new Map(),
    accountBalances: {
      cash: { actual: 0, forecast: 0 },
      credit: { actual: 0, forecast: 0 },
      investment: { actual: 0, forecast: 0 },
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
    today: "2026-12-12",
    monthRange: { earliest: "2025-06", latest: "2026-12" },
    ...overrides,
  };
}

function header(html) {
  const row = byTestId(html, "days-month-header");
  expect(row, "period row").to.not.equal(null);
  return row;
}

// The element with this test id, through its matching close tag.
function byTestId(html, testId) {
  const open = html.match(new RegExp(`<(\\w+)[^>]*data-testid="${testId}"[^>]*>`));
  if (!open) return null;
  const tag = new RegExp(`<(/?)${open[1]}[\\s>]`, "g");
  tag.lastIndex = open.index + open[0].length;
  for (let depth = 1, m; (m = tag.exec(html)); ) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(open.index, html.indexOf(">", m.index) + 1);
  }
  return null;
}

const text = (fragment) => fragment.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("Days period row (#2335, K3 #2374)", function () {
  it("replaces the month header card: one row, Days' tabs at its end, no h1 of its own", function () {
    const html = renderDaysView(data());
    const row = header(html);
    expect(html).not.to.include("month-header-card");
    expect(row).to.match(/^<div class="period-row"/);
    expect(row).to.include('aria-label="Check-in sections"');
    expect(row.indexOf('data-testid="days-month-relative"')).to.be.lessThan(row.indexOf('aria-label="Check-in sections"'));
    expect(html.match(/aria-label="Check-in sections"/g)).to.have.length(1);
    expect(row).not.to.match(/<h1[\s>]/);
    expect(html.match(/<h1[\s>]/g)).to.have.length(1);
  });

  it("drops the calendar tile and the progress line, saying the day in words", function () {
    const row = header(renderDaysView(data()));
    for (const gone of ["days-month-tile", "days-month-progress"]) expect(row, gone).not.to.include(gone);
    expect(text(byTestId(row, "days-month-relative"))).to.equal("This month · day 12 of 31");
    expect(byTestId(row, "days-month-relative")).to.include("is-current");
  });

  it("makes the month a chip that opens the picker", function () {
    const button = byTestId(header(renderDaysView(data())), "days-month-picker-open");
    expect(button).to.match(/^<button type="button" class="period-chip"/);
    expect(button).to.include('aria-haspopup="dialog"');
    expect(button).to.include('aria-controls="days-month-picker"');
    expect(button).to.match(/data-testid="days-month-label">December 2026</);
    expect(text(button)).to.include("choose a month");
  });

  it("says how far another month is from the household's month, in words", function () {
    const past = header(renderDaysView(data({ currentMonth: "2026-10" })));
    expect(past).to.match(/class="period-relative is-past"[^>]*>2 months ago</);
    const next = header(renderDaysView(data({ currentMonth: "2027-01", monthRange: null })));
    expect(next).to.match(/class="period-relative is-future"[^>]*>Next month</);
  });

  it("loads the picker for the shown month and keeps the tab", function () {
    const html = header(renderDaysView(data({ tab: "ratio" })));
    expect(html).to.include('hx-get="/days/month-picker?month=2026-12&amp;tab=ratio"');
    expect(html).to.include('hx-target="#days-month-picker-body"');
    const dialog = renderDaysView(data()).match(/<div id="days-month-picker"[^>]*>/)[0];
    expect(dialog).to.include('role="dialog"');
    expect(dialog).to.include('aria-modal="true"');
    expect(dialog).to.include('aria-labelledby="days-month-picker-title"');
  });

  it("steps with arrows that name their month and keep the tab", function () {
    const html = header(renderDaysView(data({ currentMonth: "2026-11", tab: "categories" })));
    const prev = byTestId(html, "days-month-prev");
    const next = byTestId(html, "days-month-next");
    expect(prev).to.match(/^<a href="\/days\?month=2026-10&amp;tab=categories"/);
    expect(text(prev)).to.equal("\u2039");
    expect(prev).to.include('aria-label="October, previous month"');
    expect(next).to.match(/^<a href="\/days\?month=2026-12&amp;tab=categories"/);
    expect(text(next)).to.equal("\u203a");
    expect(next).to.include('aria-label="December, next month"');
  });

  it("names the year when a step jumps to the data's edge, not the next month", function () {
    const next = byTestId(header(renderDaysView(data({ currentMonth: "2020-05" }))), "days-month-next");
    expect(next).to.match(/^<a href="\/days\?month=2025-06"/);
    expect(next).to.include('aria-label="June 2025, next month"');
  });

  it("keeps a step at the data's edge visible, disabled, with the reason next to it", function () {
    const html = header(renderDaysView(data()));
    const next = byTestId(html, "days-month-next");
    expect(next).to.include('aria-disabled="true"');
    expect(next).not.to.include("href=");
    expect(next).to.include('title="Latest data"');
    expect(text(byTestId(html, "days-month-disabled-reason"))).to.equal("Latest data");
  });

  it("offers the way back to this month only away from it", function () {
    expect(header(renderDaysView(data()))).not.to.include('data-testid="days-month-current"');
    const away = byTestId(header(renderDaysView(data({ currentMonth: "2026-09", tab: "review" }))), "days-month-current");
    expect(away).to.match(/^<a href="\/days\?tab=review"/);
    expect(text(away)).to.equal("Back to this month");
  });
});

describe("Days month picker list (#2335)", function () {
  const review = (month, unmatched) => ({
    month,
    unmatchedForecasts: [],
    unmatchedTransactions: Array.from({ length: unmatched }, (_, i) => ({ transaction_id: i + 1 })),
    matchSuggestions: [],
    transferSuggestions: [],
    offAmount: [],
  });

  const list = renderMonthPickerList([review("2026-12", 3), review("2026-11", 0), review("2026-09", 1)], {
    shownMonth: "2026-11",
    thisMonth: "2026-12",
    tab: "cash",
  });

  const options = () => list.match(/<a [^>]*data-testid="days-month-option"[\s\S]*?<\/a>/g);

  it("lists each month with its relative label and open review count, newest first", function () {
    expect(options().map(text)).to.deep.equal([
      "December 2026 This month 3 to review",
      "November 2026 Last month Nothing to review",
      "September 2026 3 months ago 1 to review",
    ]);
  });

  it("links each month, keeps the tab and marks the month shown", function () {
    const [december, november] = options();
    expect(december).to.match(/^<a href="\/days\?month=2026-12&amp;tab=cash"/);
    expect(november).to.include('aria-current="true"');
    expect(december).not.to.include("aria-current");
  });

  it("counts a suggested transfer's two legs once, as the heading does (#2355)", function () {
    const leg = (id, amount) => ({ transaction_id: id, date: "2026-12-08", account: "A", description: `T${id}`, amount });
    const transfer = { ...review("2026-12", 0), unmatchedTransactions: [leg(1, -50), leg(2, 50)] };
    transfer.transferSuggestions = [{ out: leg(1, -50), into: leg(2, 50), unambiguous: true }];
    const html = renderMonthPickerList([transfer], { shownMonth: "2026-12", thisMonth: "2026-12" });
    expect(text(html)).to.include("1 to review");
  });

  it("says so when no month holds transactions", function () {
    expect(text(renderMonthPickerList([], { shownMonth: "2026-12", thisMonth: "2026-12" }))).to.equal(
      "No month holds transactions yet.",
    );
  });

  describe("keeps a narrowed account type filter (#2354)", function () {
    const narrowed = { accountTypes: ["cash"] };

    it("carries the filter on both steps and Back to this month", function () {
      const html = header(renderDaysView(data({ ...narrowed, currentMonth: "2026-11", tab: "ratio" })));
      expect(byTestId(html, "days-month-prev")).to.match(/^<a href="\/days\?month=2026-10&amp;tab=ratio&amp;accountTypes=cash"/);
      expect(byTestId(html, "days-month-next")).to.match(/^<a href="\/days\?month=2026-12&amp;tab=ratio&amp;accountTypes=cash"/);
      expect(byTestId(html, "days-month-current")).to.match(/^<a href="\/days\?tab=ratio&amp;accountTypes=cash"/);
    });

    it("asks for the picker with the filter", function () {
      const html = header(renderDaysView(data(narrowed)));
      expect(html).to.include('hx-get="/days/month-picker?month=2026-12&amp;accountTypes=cash"');
    });

    it("adds nothing to the links when every default type is on", function () {
      const html = header(renderDaysView(data({ currentMonth: "2026-11" })));
      expect(byTestId(html, "days-month-prev")).not.to.include("accountTypes");
      expect(html).not.to.match(/hx-get="[^"]*accountTypes/);
    });

    it("lists bare months onto How it adds up, leaving the review counts to Days", function () {
      const html = renderLensMonthPickerList(["2026-12", "2026-10"], { shownMonth: "2026-12", thisMonth: "2026-12" });
      expect(html).to.include('href="/api/month/mix?month=2026-10"');
      expect(html).to.match(/data-month="2026-12" aria-current="true"/);
      expect(html).not.to.include("month-option-count");
      expect(renderLensMonthPickerList([], { shownMonth: "2026-12", thisMonth: "2026-12" })).to.include("No month holds transactions yet.");
    });

    it("swaps #main from a How it adds up picker's links like a step (#2389)", function () {
      const html = renderLensMonthPickerList(["2026-12", "2026-10"], { shownMonth: "2026-12", thisMonth: "2026-12" });
      const link = html.match(/<a [^>]*data-month="2026-10"[^>]*>/)[0];
      expect(link).to.include('hx-get="/api/month/mix?month=2026-10"');
      expect(link).to.include('hx-target="#main"');
      expect(link).to.include('hx-push-url="true"');
    });

    it("carries the filter on the picker's options", function () {
      const review = { month: "2026-10", unmatchedForecasts: [], unmatchedTransactions: [], matchSuggestions: [], transferSuggestions: [], offAmount: [] };
      const html = renderMonthPickerList([review], { shownMonth: "2026-12", thisMonth: "2026-12", tab: "review", accountTypes: ["cash", "credit"] });
      expect(html).to.include('<a href="/days?month=2026-10&amp;tab=review&amp;accountTypes=cash&amp;accountTypes=credit"');
    });
  });
});
