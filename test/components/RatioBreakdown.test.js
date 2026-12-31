const { expect } = require("chai");
const { renderRatioBreakdown } = require("../../dist/views/components/RatioBreakdown");
const { findVoiceBreaches } = require("../../dist/utils/voiceGuard");

// #1815: a bucket drill-in is the breakdown focused on one bucket, with trend and recurring part per category.
const trend = (...amounts) => amounts.map((amount, i) => ({ month: `2026-0${i + 4}`, amount }));
const breakdown = {
  total: 4000,
  uncategorized: 0,
  focus: "wants",
  buckets: [
    { bucket: "Needs", amount: 1800, share: 45, parts: [{ category: "Rent", amount: 1800 }], rest: 0 },
    {
      bucket: "Wants",
      amount: 800,
      share: 20,
      parts: [
        { category: "Dining <out>", amount: 400, trend: trend(100, 200, 300, 250, 350, 400), recurring: 0 },
        { category: "Streaming", amount: 300, trend: trend(300, 300, 300, 300, 300, 300), recurring: 300 },
        { category: "Gym", amount: 60, trend: trend(0, 0, 60, 60, 60, 60), recurring: 40 },
      ],
      rest: 40,
    },
    { bucket: "Savings", amount: 1400, share: 35, parts: [], rest: 1400 },
  ],
};
const options = {
  open: true,
  categoryUrl: (category) => `/api/transactions?categoryLeaf=${encodeURIComponent(category)}`,
  drillInUrl: (bucket) => `/api/month/mix?month=2026-09&breakdown=actual${bucket ? `&bucket=${bucket}` : ""}#ratio-actual`,
};
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("renderRatioBreakdown bucket drill-in (#1815)", () => {
  it("shows only the focused bucket, its categories largest first, each linked to its transactions", () => {
    const html = renderRatioBreakdown(breakdown, options);

    expect(html).to.include('data-testid="ratio-drill-in"');
    expect(html).not.to.include(">Rent<");
    const names = [...html.matchAll(/data-testid="ratio-breakdown-category"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(names).to.deep.equal(["Dining &lt;out&gt;", "Streaming", "Gym"]);
    expect(html).to.include('href="/api/transactions?categoryLeaf=Streaming"');
  });

  it("gives each line its dollars and share of the bucket, and a named rest so the lines add up", () => {
    const html = renderRatioBreakdown(breakdown, options);
    const amounts = [...html.matchAll(/data-testid="ratio-drill-in-amount">([^<]*)</g)].map((m) => m[1]);

    expect(amounts).to.deep.equal(["$400.00 · 50%", "$300.00 · 38%", "$60.00 · 8%", "$40.00 · 5%"]);
    expect(text(html)).to.include("Other");
    expect(text(html)).to.include("Each share is out of the $800.00 in Wants.");
  });

  it("draws a six-month trend per category, its months and amounts as text for screen readers", () => {
    const html = renderRatioBreakdown(breakdown, options);
    const trends = html.match(/data-testid="ratio-drill-in-trend"/g);

    expect(trends).to.have.length(3);
    expect(html).to.match(/<svg[^>]*aria-hidden="true"[^>]*class="ratio-trend"/);
    expect(text(html)).to.include("Last 6 months: Apr 2026 $100.00, May 2026 $200.00");
  });

  it("says how much of each category is recurring", () => {
    const html = renderRatioBreakdown(breakdown, options);
    const recurring = [...html.matchAll(/data-testid="ratio-drill-in-recurring">([^<]*)</g)].map((m) => m[1]);

    expect(recurring).to.deep.equal(["one-off", "all recurring", "$40.00 recurring"]);
  });

  it("links back to every bucket", () => {
    const html = renderRatioBreakdown(breakdown, options);

    expect(html).to.match(/href="\/api\/month\/mix\?month=2026-09&amp;breakdown=actual#ratio-actual"[^>]*data-testid="ratio-drill-in-all"|data-testid="ratio-drill-in-all"[^>]*href="\/api\/month\/mix\?month=2026-09&amp;breakdown=actual#ratio-actual"/);
  });

  it("names no lever, ranks nothing and uses no red", () => {
    const html = renderRatioBreakdown(breakdown, options);

    expect(findVoiceBreaches(text(html))).to.deep.equal([]);
    expect(text(html)).not.to.match(/\b(top|largest|biggest|#1|rank)/i);
    expect(html).not.to.match(/danger|\bred\b|error-color/i);
  });

  it("links each bucket head to its drill-in when no bucket is focused", () => {
    const html = renderRatioBreakdown({ ...breakdown, focus: undefined }, options);

    expect(html).not.to.include('data-testid="ratio-drill-in"');
    expect(html).to.match(/data-testid="ratio-breakdown-drill-in-wants"/);
    expect(html).to.include("breakdown=actual&amp;bucket=wants#ratio-actual");
  });

  it("keeps the plain breakdown when the block has no drill-in", () => {
    const html = renderRatioBreakdown({ ...breakdown, focus: undefined }, { open: false, categoryUrl: options.categoryUrl });

    expect(html).not.to.include("ratio-breakdown-drill-in");
    expect(html).to.include(">Rent<");
  });
});

describe("renderRatioBreakdown typical spending with no plan (#2664)", () => {
  const typical = {
    total: 4000,
    uncategorized: 0,
    buckets: [
      { bucket: "Needs", amount: 1800, share: 45, parts: [{ category: "Rent", amount: 1800 }], rest: 0 },
      { bucket: "Wants", amount: 590, share: 15, parts: [{ category: "Dining", amount: 500 }, { category: "Coffee", amount: 90, typical: 90 }], rest: 0 },
    ],
  };
  const plain = { open: true, categoryUrl: options.categoryUrl };

  it("labels a category counted at its typical spending, with its monthly average", () => {
    const html = renderRatioBreakdown(typical, plain);
    const labels = [...html.matchAll(/data-testid="ratio-breakdown-typical">([^<]*)</g)].map((m) => m[1]);

    expect(labels).to.deep.equal(["typical, not planned · $90.00 a month"]);
  });

  it("labels it the same way in a bucket drill-in, in place of recurring", () => {
    const html = renderRatioBreakdown({ ...typical, focus: "wants" }, options);

    expect(text(html)).to.include("Coffee $90.00 · 15% typical, not planned · $90.00 a month");
    expect(text(html)).not.to.include("Coffee $90.00 · 15% one-off");
  });

  it("says how much still to come is plan and how much is typical spending", () => {
    const footnote = (spend) => text(renderRatioBreakdown(typical, { ...plain, ...spend }).match(/data-testid="ratio-breakdown-pending">[^<]*/)?.[0] ?? "");

    expect(footnote({ pendingSpend: 400, typicalSpend: 60 })).to.include("Includes $400.00 of plan and $60.00 of typical spending still to come");
    expect(footnote({ pendingSpend: 0, typicalSpend: 60 })).to.include("Includes $60.00 of typical spending still to come");
    expect(footnote({ pendingSpend: 400 })).to.include("Includes $400.00 of plan still to come");
  });

  it("names no lever", () => {
    expect(findVoiceBreaches(text(renderRatioBreakdown(typical, { ...plain, pendingSpend: 400, typicalSpend: 60 })))).to.deep.equal([]);
  });
});

// #2766: parent categories group their subcategories, as the Wants card does (#2697).
describe("renderRatioBreakdown parent groups (#2766)", () => {
  const auto = { category: "Automotive", amount: 250, children: [{ category: "Fuel", amount: 150 }, { category: "Parking", amount: 100 }] };
  const grouped = {
    total: 1000,
    uncategorized: 0,
    buckets: [{ bucket: "Needs", amount: 1000, share: 100, parts: [], groups: [{ category: "Rent", amount: 750 }, auto], rest: 0 }],
  };

  it("lists a parent with its rolled-up total and its children inside a closed details group", () => {
    const html = renderRatioBreakdown(grouped, options);

    expect(html).to.include('data-testid="ratio-breakdown-group"');
    expect(html).to.match(/<details class="ratio-breakdown-group"(?![^>]*open)/);
    expect(text(html)).to.include("Automotive $250.00");
    const children = [...html.matchAll(/data-testid="ratio-breakdown-child"/g)];
    expect(children).to.have.length(2);
    expect(html).to.include('href="/api/transactions?categoryLeaf=Parking"');
  });

  it("drill-in groups by parent with the summed share", () => {
    const html = renderRatioBreakdown({ ...grouped, focus: "needs" }, options);

    expect(html).to.include('data-testid="ratio-drill-in"');
    expect(html).to.include('data-testid="ratio-breakdown-group"');
    expect(text(html)).to.include("$250.00 · 25%");
    expect([...html.matchAll(/data-testid="ratio-breakdown-child"/g)]).to.have.length(2);
  });
});
