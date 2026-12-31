// A checked-in month shows as one: a strip in Check-in, a tick on its Trends column, a count on its Outlook year (#2630).

const { expect } = require("chai");
const { renderDaysView } = require("../dist/views/DaysView");
const { renderMonthsTable } = require("../dist/views/month/MonthsTable");
const { renderYearRows } = require("../dist/views/year/YearRows");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const text = (fragment) => fragment.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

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

function daysData(overrides = {}) {
  return {
    currentMonth: "2026-12",
    categories: [],
    accountTypes: ["cash", "credit", "investment"],
    reconciliation: reconciliation(),
    offAmount: [],
    tab: "review",
    today: "2026-12-12",
    monthRange: { earliest: "2025-06", latest: "2026-12" },
    ...overrides,
  };
}

function trendMonth(month, kind) {
  const flows = { moneyIn: 1000, spent: 800, saved: 200 };
  return { month, kind, actual: kind === "ahead" ? null : flows, plan: flows, split: { actual: null, plan: [] }, cashAtEnd: null };
}

function trends() {
  return {
    range: 6,
    thisMonth: "2026-12",
    months: [trendMonth("2026-10", "past"), trendMonth("2026-11", "past"), trendMonth("2026-12", "current"), trendMonth("2027-01", "ahead")],
    lines: [],
    drift: [],
    categories: [],
    readings: [],
    wants: null,
  };
}

function column(html, month) {
  return (html.match(new RegExp(`<th scope="col"[^>]*data-month="${month}"[\\s\\S]*?</th>`)) || [""])[0];
}

function yearData(checkIn) {
  const split = [];
  return {
    thisMonth: "2026-12",
    range: 5,
    openYear: 2026,
    rows: [
      { year: 2026, netWorth: 1000, grew: null, split },
      { year: 2027, netWorth: 2000, grew: 1000, split },
    ],
    openMonths: { year: 2026, thisMonth: "2026-12", months: [], total: { moneyIn: 0, spent: 0, saved: 0 }, plan: { moneyIn: 0, spent: 0, saved: 0 }, soFar: { moneyIn: 0, spent: 0, saved: 0 }, stillPlanned: { moneyIn: 0, spent: 0, saved: 0 }, split: [] },
    checkIn,
  };
}

function yearRow(html, year) {
  return (html.match(new RegExp(`<li class="year-row[^"]*"[^>]*data-year="${year}"[\\s\\S]*?</button>`)) || [""])[0];
}

describe("Check-in strip for a checked-in month (#2630)", function () {
  it("says the previous month is all checked in, under the period row, with a check-circle", function () {
    const html = renderDaysView(daysData({ checkedInMonth: "2026-11" }));
    const strip = (html.match(/<p class="checked-in-strip"[\s\S]*?<\/p>/) || [""])[0];
    expect(text(strip)).to.equal("November is all checked in. November in review ›");
    expect(strip).to.include("#row-icon-checkCircle");
    expect(html.indexOf(`class="checked-in-strip"`)).to.be.greaterThan(html.indexOf('data-testid="days-month-header"'));
    expect(strip, "links the month in review (#2631)").to.include('href="/api/month/review?month=2026-11"');
  });

  it("shows no strip while the previous month is still checking in", function () {
    expect(renderDaysView(daysData())).not.to.include(`class="checked-in-strip"`);
  });

  it("tints the strip with the accent tokens, not an alert colour", function () {
    const html = renderDaysView(daysData({ checkedInMonth: "2026-11" }));
    expect(html).to.match(/\.checked-in-strip\s*\{[^}]*var\(--accent-tint\)[^}]*var\(--accent-border\)/);
    expect(html).not.to.match(/class="checked-in-strip[^"]*alert/);
  });
});

describe("Trends tick on a checked-in month (#2630)", function () {
  const html = renderMonthsTable(trends(), ["2026-10"]);

  it("puts a check-circle before a checked-in month's label, read after the month as 'checked in'", function () {
    const october = column(html, "2026-10");
    expect(october).to.match(/<span class="month-col-name"><span class="checked-in-mark" aria-hidden="true">[\s\S]*#row-icon-checkCircle[\s\S]*<\/span>Oct<span class="sr-only">, checked in<\/span><\/span>/);
  });

  it("leaves a month still checking in, this month and planned months without a tick", function () {
    for (const month of ["2026-11", "2026-12", "2027-01"]) expect(column(html, month), month).not.to.include("checked-in-mark");
  });

  it("explains the tick in the legend, only when a month carries one", function () {
    expect(html).to.include("A tick: checked in.");
    expect(renderMonthsTable(trends(), [])).not.to.include("A tick: checked in.");
  });
});

describe("Outlook count of this year's checked-in months (#2630)", function () {
  it("says how many months are checked in and which is in progress on this year's row", function () {
    const html = renderYearRows(yearData({ checkedIn: 11, running: "2026-12" }), "2026-12-12");
    const count = (yearRow(html, 2026).match(/<span class="year-muted year-check-in"[^>]*>[^<]*<\/span>/) || [""])[0];
    expect(text(count)).to.equal("11 checked in · December in progress");
    expect(yearRow(html, 2027)).not.to.include("year-check-in");
  });

  it("names only the month in progress before any month is checked in", function () {
    const html = renderYearRows(yearData({ checkedIn: 0, running: "2026-01" }), "2026-01-12");
    expect(text((yearRow(html, 2026).match(/<span class="year-muted year-check-in"[^>]*>[^<]*<\/span>/) || [""])[0])).to.equal("January in progress");
  });
});

describe("Check-in lists unseen plan items as still coming while the month runs (#2630)", function () {
  const forecast = { forecast_id: 1, category: "Streaming", forecasted_amount: -22.99, frequency: "monthly", notes: "Netflix", is_matched: false };
  const render = (monthRunning) =>
    generateNeedsReviewSection([forecast], [], "2026-12", [], { forecasts: [], transactions: [] }, { monthRunning });

  it("titles the plan items group Still coming in the month that runs", function () {
    expect(render(true)).to.include(">Still coming</h3>");
    expect(render(true)).not.to.include("Plan items not seen yet");
  });

  it("keeps Plan items not seen yet when the month neither runs nor has ended", function () {
    expect(render(false)).to.include(">Plan items not seen yet</h3>");
  });
});

describe("Needs review lists an ended month's unseen plan items as missed (#2677)", function () {
  const { countNeedsReview } = require("../dist/views/reconciliation/sections/NeedsReviewSection");
  const forecast = { forecast_id: 1, category: "Streaming", forecasted_amount: -22.99, frequency: "monthly", notes: "Netflix", is_matched: false };
  const render = (extras) =>
    generateNeedsReviewSection([forecast], [], "2026-11", [], { forecasts: [], transactions: [] }, extras);

  it("titles the group Missed, the words the month in review uses", function () {
    const html = render({ monthEnded: true });
    expect(html).to.include(">Missed</h3>");
    expect(html).not.to.include("Plan items not seen yet").and.not.to.include("Still coming");
  });

  it("does not count them in the heading, and says nothing is left to review", function () {
    const html = text(render({ monthEnded: true }));
    expect(html).to.include("Nothing to review");
    expect(html).not.to.include("Needs Review (1 items)");
  });

  it("counts them while the month has not ended", function () {
    expect(text(render({}))).to.include("Needs Review (1 items)");
    expect(countNeedsReview([forecast], [], [], [], [], false)).to.equal(1);
  });

  it("leaves them out of the count for an ended month", function () {
    expect(countNeedsReview([forecast], [], [], [], [], true)).to.equal(0);
  });
});
