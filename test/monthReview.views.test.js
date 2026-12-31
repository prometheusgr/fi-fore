// The month in review page, Home's Last month card, and the links into the review (#2631).

const { expect } = require("chai");
const { renderMonthReviewPage } = require("../dist/views/MonthReviewView");
const { renderLastMonthCard } = require("../dist/views/home/LastMonthCard");
const { renderCheckedInStrip, monthReviewUrl } = require("../dist/views/components/CheckedIn");
const { renderMonthsTable } = require("../dist/views/month/MonthsTable");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");

const flows = (moneyIn, spent) => ({ moneyIn, spent, saved: moneyIn - spent, savingsRate: moneyIn > 0 ? ((moneyIn - spent) / moneyIn) * 100 : null });

function review(fields = {}) {
  const actual = fields.actual === undefined ? flows(8000, 6120) : fields.actual;
  const plan = flows(8100, 6400);
  return {
    month: "2026-11",
    state: "checked-in",
    toCheckIn: 0,
    actual,
    plan,
    headline: { kind: "held", spent: 6120, planSpent: 6400, savingsRate: 23.5 },
    overCount: 2,
    unplanned: { count: 7, amount: 412 },
    typicalUnplanned: 380,
    ratio: [
      { bucket: "Needs", actual: 49.6, plan: 51.2, target: 50 },
      { bucket: "Wants", actual: 26.9, plan: 27.8, target: 30 },
      { bucket: "Savings", actual: 23.5, plan: 21, target: 20 },
    ],
    previous: { month: "2026-10", flows: flows(8000, 5900), unplanned: { count: 4, amount: 210 } },
    over: [
      { category: "Dining", bucket: "Wants", actual: 380, plan: 250, gap: 130, unplanned: false },
      { category: "Gifts", bucket: "Wants", actual: 120, plan: 0, gap: 120, unplanned: true },
    ],
    under: [{ category: "Groceries", bucket: "Needs", actual: 540, plan: 650, gap: 110, unplanned: false }],
    missed: [
      { name: "Gym", category: "Fitness", due: "2026-11-15", month: "2026-11", amount: 45, income: false },
      { name: "Netflix", category: "Streaming", due: null, month: "2026-11", amount: 15.49, income: false },
    ],
    yearEffect: { year: 2026, change: 280, yearSaved: 14200, yearPlanSaved: 13920 },
    balanceGaps: [{ accountName: "Checking", difference: 12, bankLower: true, balanceDate: "2026-11-30" }],
    ...fields,
  };
}

const page = (fields) => renderMonthReviewPage({ review: review(fields), today: "2026-12-14" });

describe("Month in review page (#2631)", function () {
  it("names the page under Trends and says the month is all checked in", function () {
    const html = page();
    expect(html).to.include('data-testid="page-name">Trends<span class="sr-only"> · November in review</span>');
    expect(html).to.match(/data-testid="review-state"[^>]*>.*November in review · all checked in/s);
  });

  it("leads with the month's headline sentence", function () {
    expect(page()).to.include("November held to plan: spent $6,120 of $6,400 planned, saved 24%.");
    const over = page({ headline: { kind: "over", spent: 6500, planSpent: 6400, savingsRate: 18.75 } });
    expect(over).to.include("November ran $100 over plan: spent $6,500 of $6,400 planned, saved 19%.");
  });

  it("shows money in, spent, saved and unplanned against plan, with signs and words, never colour alone", function () {
    const html = page({ actual: flows(8000, 6500) });
    expect(html).to.match(/data-testid="review-figure-moneyIn".*Money in.*\$8,000.*plan \$8,100.*▼<\/span> \$100 below plan/s);
    expect(html).to.match(/data-testid="review-figure-spent"[^>]*class="[^"]*is-over.*Spent.*\$6,500.*plan \$6,400.*▲<\/span> \$100 over plan/s);
    expect(html).to.match(/data-testid="review-figure-saved".*Saved.*\$1,500.*plan \$1,700.*▼<\/span> \$200 less than planned/s);
    expect(html).to.match(/data-testid="review-figure-unplanned".*Unplanned.*7 charges.*\$412.*typical \$380 a month/s);
    expect(page()).to.match(/data-testid="review-figure-spent"[^>]*class="[^"]*is-good.*▼<\/span> \$280 under plan/s);
  });

  it("sets the ratio against plan and target", function () {
    expect(page()).to.match(/data-testid="review-ratio".*Needs.*50%.*51%.*50%.*Wants.*27%.*28%.*30%/s);
  });

  it("compares spent, saved and unplanned with the month before", function () {
    expect(page()).to.match(/data-testid="review-previous".*Compared with October.*Spent.*\$5,900.*\$6,120.*▲<\/span><span class="sr-only">up<\/span> \$220.*Saved.*\$2,100.*\$1,880.*▼<\/span><span class="sr-only">down<\/span> \$220.*Unplanned.*4 charges.*7 charges/s);
  });

  it("lists what ran over, tagging the unplanned, what came in under, and the missed charges, each with a total", function () {
    const html = page();
    expect(html).to.match(/data-testid="review-over".*Dining.*\$380.*\$250.*▲<\/span> \$130 over.*Gifts.*unplanned.*▲<\/span> \$120 over.*Total.*▲<\/span> \$250 over/s);
    expect(html).to.match(/data-testid="review-under".*Groceries.*\$540.*\$650.*▼<\/span> \$110 under.*Total.*▼<\/span> \$110 under/s);
    expect(html).to.match(/data-testid="review-missed".*Gym.*Nov 15.*\$45\.00.*Netflix.*November.*\$15\.49.*Total.*2 missed.*\$60\.49/s);
  });

  it("lists money in that never came apart from the missed charges", function () {
    const html = page({ missed: [{ name: "Paycheck", category: "Salary", due: "2026-11-15", month: "2026-11", amount: 3000, income: true }] });
    expect(html).to.include("Every planned charge came.");
    expect(html).to.match(/data-testid="review-missed".*Money in that never came.*Paycheck.*\$3,000\.00/s);
  });

  it("reads the change in unplanned charges as up or down to a screen reader", function () {
    expect(page()).to.match(/data-testid="review-previous".*<span aria-hidden="true">▲<\/span><span class="sr-only">up<\/span> 3/s);
  });

  it("says what the month did to the year's saved", function () {
    expect(page()).to.include("November saved $280 more than planned, so 2026 counts $14,200 saved against $13,920 planned.");
  });

  it("warns, never blocks, when an account's balance at month end is off the bank's", function () {
    expect(page()).to.match(/class="alert alert-warning[^"]*" data-testid="review-balance-gap"[^>]*>.*Checking ends November \$12 off your bank(&#39;|')s balance on Nov 30\./s);
    expect(page({ balanceGaps: [] })).not.to.include("review-balance-gap");
  });

  it("says nothing missed, over or under in words when the lists are empty", function () {
    const html = page({ over: [], under: [], missed: [] });
    expect(html).to.include("Nothing ran $50 or more over plan.");
    expect(html).to.include("Nothing came in $50 or more under plan.");
    expect(html).to.include("Every planned charge came.");
  });

  it("still shows the month while it is back in review, saying it is being updated and linking Check-in", function () {
    const html = page({ state: "checking-in", toCheckIn: 3 });
    expect(html).to.match(/data-testid="review-state".*November in review · being updated · 3 new to check in/s);
    expect(html).to.match(/href="\/days\?month=2026-11&amp;tab=review"[^>]*>Check in November ›/);
    expect(html).to.include('data-testid="review-figure-spent"');
  });

  it("says a month still running has no review yet", function () {
    const html = renderMonthReviewPage({ review: review({ month: "2026-12", state: "running" }), today: "2026-12-14" });
    expect(html).to.include("December is still running. Its review comes once it has ended and is checked in.");
    expect(html).not.to.include('data-testid="review-figure-spent"');
  });

  it("uses no inline handlers and no banned voice", function () {
    const html = page({ headline: { kind: "over", spent: 6500, planSpent: 6400, savingsRate: 18 } });
    expect(html).not.to.match(/\son(click|change)=/);
    expect(findVoiceBreaches(html)).to.deep.equal([]);
  });
});

describe("Home › Last month card (#2631)", function () {
  const summary = (fields = {}) => {
    const full = review(fields);
    return { month: full.month, state: full.state, toCheckIn: full.toCheckIn, actual: full.actual, plan: full.plan, headline: full.headline, overCount: full.overCount };
  };

  it("says how last month went and opens its review", function () {
    const html = renderLastMonthCard(summary());
    expect(html).to.match(/data-testid="home-last-month".*November in review/s);
    expect(html).to.include("November held to plan: spent $6,120 of $6,400 planned, saved 24%.");
    expect(html).to.match(/In.*\$8,000.*Spent.*\$6,120.*Saved.*\$1,880/s);
    expect(html).to.include("2 lines over plan");
    expect(html).to.match(/href="\/api\/month\/review\?month=2026-11"[^>]*>November in review ›/);
  });

  it("says the review is being updated while the month is back in review", function () {
    const html = renderLastMonthCard(summary({ state: "checking-in", toCheckIn: 3 }));
    expect(html).to.include("being updated · 3 new to check in");
    expect(html).to.match(/href="\/days\?month=2026-11&amp;tab=review"/);
  });

  it("shows nothing for a month that is not ended or holds nothing", function () {
    expect(renderLastMonthCard(summary({ state: "empty" }))).to.equal("");
    expect(renderLastMonthCard(summary({ state: "running" }))).to.equal("");
  });
});

describe("Links into the month in review (#2631)", function () {
  it("addresses a month's review", function () {
    expect(monthReviewUrl("2026-11")).to.equal("/api/month/review?month=2026-11");
  });

  it("links Check-in's strip to the review", function () {
    expect(renderCheckedInStrip("2026-11")).to.match(/November is all checked in\..*href="\/api\/month\/review\?month=2026-11"[^>]*>November in review ›/s);
  });

  it("offers a checked-in Trends column's review and keeps its label's link to Check-in", function () {
    const month = (m, kind) => ({ month: m, kind, actual: kind === "ahead" ? null : flows(1, 1), plan: flows(1, 1), split: { actual: null, plan: [] }, cashAtEnd: null });
    const trends = { thisMonth: "2026-12", months: [month("2026-10", "past"), month("2026-11", "past"), month("2026-12", "current")], lines: [], categories: [] };
    const html = renderMonthsTable(trends, ["2026-11"]);
    expect(html).to.match(/data-month="2026-11">.*href="\/days\?month=2026-11".*href="\/api\/month\/review\?month=2026-11"[^>]*aria-label="November in review"[^>]*>Review ›</s);
    expect(html.match(/data-testid="month-review-link"/g)).to.have.length(1);
  });
});
