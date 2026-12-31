// The month in review's "What changed since" card, once a month is checked in again (#2633).

const { expect } = require("chai");
const { renderMonthReviewPage } = require("../dist/views/MonthReviewView");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");
const { pinTimezone } = require("./helpers/pinTimezone");

const flows = (moneyIn, spent) => ({ moneyIn, spent, saved: moneyIn - spent, savingsRate: null });

const CHANGES = {
  since: "2026-12-03 15:04:05",
  totals: [
    { total: "spent", change: 118 },
    { total: "saved", change: -118 },
  ],
  lines: [
    { list: "missed", name: "Car insurance", amount: 118, income: false, entered: false },
    { list: "missed", name: "Paycheck", amount: 3000, income: true, entered: false },
    { list: "missed", name: "Gym", amount: 45, income: false, entered: true },
    { list: "over", name: "Dining", amount: 130, income: false, entered: false },
    { list: "over", name: "Gifts", amount: 120, income: false, entered: true },
    { list: "under", name: "Groceries", amount: 110, income: false, entered: false },
    { list: "under", name: "Fuel", amount: 60, income: false, entered: true },
  ],
};

function review(fields = {}) {
  return {
    month: "2026-11",
    state: "checked-in",
    toCheckIn: 0,
    actual: flows(8000, 6120),
    plan: flows(8100, 6400),
    headline: { kind: "held", spent: 6120, planSpent: 6400, savingsRate: 23.5 },
    overCount: 0,
    unplanned: { count: 0, amount: 0 },
    typicalUnplanned: null,
    ratio: [],
    previous: { month: "2026-10", flows: null, unplanned: { count: 0, amount: 0 } },
    over: [],
    under: [],
    missed: [],
    yearEffect: null,
    balanceGaps: [],
    changes: CHANGES,
    ...fields,
  };
}

const page = (fields) => renderMonthReviewPage({ review: review(fields), today: "2026-12-14" });
const card = (html) => (/<section[^>]*data-testid="review-changes".*?<\/section>/s.exec(html) ?? [""])[0];

describe("Month in review: what changed since the last version (#2633)", function () {
  pinTimezone("UTC");

  it("names the day of the version it compares against, as the viewer's day", function () {
    expect(card(page())).to.match(/<h2[^>]*>What changed since <time datetime="2026-12-03T15:04:05.000Z" data-local-date="short">Dec 3<\/time><\/h2>/);
  });

  it("says which items arrived, came in or are now missed", function () {
    const html = card(page());
    expect(html).to.include("Car insurance arrived ($118.00), no longer missed");
    expect(html).to.include("Paycheck came in ($3,000.00), no longer missed");
    expect(html).to.include("Gym now missed ($45.00)");
  });

  it("says which categories went over or under plan, and which no longer are", function () {
    const html = card(page());
    expect(html).to.include("Dining no longer over plan (was $130 over)");
    expect(html).to.include("Gifts now over plan by $120");
    expect(html).to.include("Groceries no longer under plan (was $110 under)");
    expect(html).to.include("Fuel now under plan by $60");
  });

  it("says how the totals moved, with a sign", function () {
    const html = card(page());
    expect(html).to.match(/Spent <b>\+\$118<\/b>/);
    expect(html).to.match(/Saved <b>−\$118<\/b>/);
  });

  it("sits under the month's figures, before the ratio", function () {
    expect(page()).to.match(/data-testid="review-figure-spent".*data-testid="review-changes".*data-testid="review-previous"/s);
  });

  it("shows nothing with no changes: the first time, while checking in, or when nothing moved", function () {
    expect(page({ changes: null })).not.to.include('data-testid="review-changes"');
    expect(page({ changes: { since: CHANGES.since, totals: [], lines: [] } })).not.to.include('data-testid="review-changes"');
  });

  it("uses no inline handlers and no banned voice", function () {
    const html = page();
    expect(html).not.to.match(/\son(click|change)=/);
    expect(findVoiceBreaches(html)).to.deep.equal([]);
  });
});
