const { expect } = require("chai");
const { renderMonthMixView } = require("../dist/views/MonthMixView");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");

const summary = (label, needs) => ({
  period: "2026-10_2026-10",
  periodLabel: label,
  ratios: [
    { categoryName: "Needs", targetPercentage: 50, actualPercentage: needs, variance: needs - 50, colorCode: "#dc3545" },
    { categoryName: "Wants", targetPercentage: 30, actualPercentage: 30, variance: 0, colorCode: "#ffc107" },
    { categoryName: "Savings", targetPercentage: 20, actualPercentage: 70 - needs, variance: 50 - needs, colorCode: "#28a745" },
  ],
  averageIncome: 4000,
  monthsIncluded: 1,
});

describe("MonthMixView", () => {
  it("shows the month's period row, with a way back to Month's trends and no Room to spend (#2432)", () => {
    const room = [{ name: "Needs", colorCode: "#dc3545", target: 2000, spent: 100, left: 1900 }];
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan: summary("Plan", 40), room });
    expect(html).to.match(/data-testid="month-trends-link"[^>]*>Trends ›</);
    expect(html).not.to.include('class="lens-tabs"');
    expect(html).not.to.include('data-testid="mix-room"');
    expect(html).to.include('data-testid="period-label"');
  });

  it("has one H1, the page title (#1018)", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan: null, room: [] });
    expect(html.match(/<h1[ >]/g)).to.have.length(1);
  });

  it("points to Budget Rules when no 50/30/20 rule is active", () => {
    const html = renderMonthMixView({ month: "2026-10", actual: null, plan: null, room: [], roomFromPlan: false, ruleActive: false });
    expect(html).to.include("No 50/30/20 rule is active.");
    expect(html).to.include('href="/budget-rules/config"');
  });

  it("explains the missing plan ratio when only actuals exist", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan: null, room: [] });
    expect(html).to.include("The plan ratio appears once you add plan items.");
  });

  it("offers Add plan items beside the missing plan ratio", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan: null, room: [] });
    const block = html.slice(html.indexOf('data-testid="mix-no-plan"'));
    expect(block).to.include("The plan ratio appears once you add plan items.");
    expect(block).to.include('href="/api/forecasts?applies=2026-10"');
    expect(block).to.include("Add plan items");
  });

  it("asks for an import when there is neither actual nor plan", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: null, plan: null, room: [], roomFromPlan: false });
    expect(html).to.include("Import transactions to see your 50/30/20.");
    expect(html).to.match(/data-testid="empty-state-action"[\s\S]*?>Import</);
    expect(html).to.match(/href="\/api\/import"/);
    expect(html).not.to.include("Add plan items or import");
  });

  it("shows actual and plan ratios, the plan marked as forecast", () => {
    const html = renderMonthMixView({ ruleActive: true,
      month: "2026-10",
      actual: summary("Actual", 50),
      plan: summary("Plan", 40),
      room: [],
    });
    expect(html).to.include('data-testid="mix-actual"');
    expect(html).to.match(/data-testid="mix-plan"[^>]*class="[^"]*is-forecast|class="[^"]*is-forecast[^"]*"[^>]*data-testid="mix-plan"/);
    expect(html).to.include("color: var(--danger)");
    expect(html).not.to.include("The plan ratio appears once you add plan items.");
  });

  const blendedSummary = (label) => ({
    ...summary(label, 45),
    ratios: summary(label, 45).ratios.map((ratio, i) => ({ ...ratio, pendingPercentage: [10, 0, 25][i] })),
  });

  it("shows the current month as one blended Current block before the plan, with no separate actual block (#1544)", () => {
    const html = renderMonthMixView({ ruleActive: true,
      month: "2026-10",
      actual: summary("Actual", 50),
      forecast: { summary: blendedSummary("Current"), pendingSpend: 100 },
      plan: summary("Plan", 40),
      room: [],
    });
    const at = (id) => html.indexOf(`data-testid="${id}"`);
    expect(at("mix-actual")).to.equal(-1);
    expect(at("mix-forecast")).to.equal(-1);
    expect(at("mix-current")).to.be.greaterThan(-1);
    expect(at("mix-plan")).to.be.greaterThan(at("mix-current"));
    expect(html).to.match(/id="ratio-current"[^>]*data-testid="mix-current"/);
  });

  it("draws the Current block with the shared blended bar: hatched still to come, Now and Month end (#1544)", () => {
    const html = renderMonthMixView({ ruleActive: true,
      month: "2026-10",
      actual: summary("Actual", 50),
      forecast: { summary: blendedSummary("Current"), pendingSpend: 100 },
      plan: summary("Plan", 40),
      room: [],
    });
    const current = html.slice(html.indexOf('data-testid="mix-current"'), html.indexOf('data-testid="mix-plan"'));
    expect(current).to.include('data-testid="ratio-measured"');
    expect(current).to.include("ratio-bar-pending");
    expect(current).to.include("Needs 35% → 45%");
    expect(current).to.include('data-testid="ratio-blend-key"');
    expect(current).not.to.include("forecast-block");
  });

  it("keeps the actual block when there is no forecast", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), forecast: null, plan: null, room: [] });
    expect(html).to.include('data-testid="mix-actual"');
    expect(html).not.to.include('data-testid="mix-current"');
  });

  it("keeps the assumed-bucket review under the Current block (#758, #1544)", () => {
    const actual = { ...summary("Actual", 50), ratios: summary("Actual", 50).ratios.map((r) => ({ ...r, assumedAmount: r.categoryName === "Wants" ? 120 : 0 })), actualAmounts: { wants: 1200 } };
    const html = renderMonthMixView({ ruleActive: true,
      month: "2026-10",
      actual,
      assumed: [{ bucket: "Wants", amount: 120 }],
      forecast: { summary: blendedSummary("Current"), pendingSpend: 100 },
      plan: summary("Plan", 40),
      room: [],
    });
    const current = html.slice(html.indexOf('data-testid="mix-current"'), html.indexOf('data-testid="mix-plan"'));
    expect(current).to.include('data-testid="mix-assumed-line"');
  });

  it("never puts a stored color into a style unless it is a hex color", () => {
    const evil = "red;background-image:url(https://x.example/p)";
    const plan = summary("Plan", 40);
    plan.ratios[0].colorCode = evil;
    const html = renderMonthMixView({
      ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan, roomFromPlan: true,
      room: [{ name: "Needs", colorCode: evil, target: 1, spent: 0, left: 1 }],
    });
    expect(html).not.to.include("x.example");
  });

  it("lists what drives a block's flagged gap under its bar (#1140)", () => {
    const actual = { ...summary("Actual", 50), contributors: { bucket: "Needs", items: [{ category: "Rent", amount: 2100 }] } };
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual, plan: summary("Plan", 40), room: [] });
    const actualBlock = html.slice(html.indexOf('data-testid="mix-actual"'), html.indexOf('data-testid="mix-plan"'));
    expect(actualBlock).to.match(/data-testid="ratio-contributors"[\s\S]*Rent[\s\S]*\$2,100\.00/);
    expect(html.slice(html.indexOf('data-testid="mix-plan"'))).not.to.include("ratio-contributors");
  });

  it("footnotes the unassigned income counted in Savings on each bar (#1139)", () => {
    const plan = { ...summary("Plan", 40), unassignedAmount: 1500 };
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan, room: [] });
    const actualBlock = html.slice(html.indexOf('data-testid="mix-actual"'), html.indexOf('data-testid="mix-plan"'));
    expect(actualBlock).not.to.include("unassigned");
    expect(html.slice(html.indexOf('data-testid="mix-plan"'))).to.include("*includes $1,500.00 unassigned");
  });

  it("links a plan block's unassigned footnote to a prefilled Savings forecast for the month (#1142)", () => {
    const plan = { ...summary("Plan", 40), unassignedAmount: 1500 };
    const actual = { ...summary("Actual", 50), unassignedAmount: 900 };
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual, plan, room: [] });
    const actualBlock = html.slice(html.indexOf('data-testid="mix-actual"'), html.indexOf('data-testid="mix-plan"'));
    expect(actualBlock).not.to.include("ratio-assign");
    expect(html.slice(html.indexOf('data-testid="mix-plan"'))).to.include('href="/api/forecasts?applies=2026-10&amp;assign=1500"');
  });

  it("names each bucket with share and target beside every bar, in body-font figures", () => {
    const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan: summary("Plan", 40), room: [
      { name: "Needs", colorCode: "#dc3545", target: 2000, spent: 100, left: 1900 },
    ] });
    const actual = html.slice(html.indexOf('data-testid="mix-actual"'), html.indexOf('data-testid="mix-plan"'));
    expect(actual).to.include("Needs 50% · target 50%");
    expect(actual).to.include("Savings 20% · target 20%");
    expect(html).not.to.match(/inline-percentage/);
    expect(html).not.to.match(/<td class="amount/);
  });

  describe("ratio breakdown (#1290)", () => {
    const breakdown = {
      total: 4000,
      buckets: [
        { bucket: "Needs", colorCode: "#dc3545", amount: 2000, share: 50, parts: [{ category: "Rent & <Co>", amount: 1500 }, { category: "Groceries", amount: 500 }], rest: 0 },
        { bucket: "Wants", colorCode: "#ffc107", amount: 1200, share: 30, parts: [{ category: "Dining", amount: 1000 }], rest: 200 },
        { bucket: "Savings", colorCode: "#28a745", amount: 800, share: 20, parts: [], rest: 800 },
      ],
    };
    const withBreakdown = (label, needs) => ({ ...summary(label, needs), breakdown });
    const render = (openBreakdown, blended = true) =>
      renderMonthMixView({
        ruleActive: true,
        month: "2026-10",
        actual: withBreakdown("Actual", 50),
        forecast: blended ? { summary: withBreakdown("Current", 50), pendingSpend: 300 } : null,
        plan: withBreakdown("Forecast", 50),
        room: [],
        openBreakdown,
      });
    const renderActual = (openBreakdown) => render(openBreakdown, false);
    const block = (html, testId) => {
      const start = html.indexOf(`data-testid="${testId}"`);
      const next = ["mix-actual", "mix-current", "mix-plan", "income-band"]
        .map((id) => html.indexOf(`data-testid="${id}"`, start + 10))
        .filter((at) => at > start);
      return html.slice(start, Math.min(...next, html.length));
    };

    it("anchors each block by the name Home's Ratio card links to", () => {
      const html = render();

      expect(renderActual()).to.match(/id="ratio-actual"[^>]*data-testid="mix-actual"/);
      expect(html).to.match(/id="ratio-current"[^>]*data-testid="mix-current"/);
      expect(html).to.match(/id="ratio-forecast"[^>]*data-testid="mix-plan"/);
    });

    it("gives every block a closed How it adds up breakdown", () => {
      for (const [html, id] of [[renderActual(), "mix-actual"], [render(), "mix-current"], [render(), "mix-plan"]]) {
        expect(block(html, id), id).to.match(/<details class="ratio-breakdown" data-testid="ratio-breakdown">\s*<summary>How it adds up<\/summary>/);
      }
    });

    it("opens the breakdown the link asked for", () => {
      const html = render("current");

      expect(block(html, "mix-current")).to.include('<details class="ratio-breakdown" data-testid="ratio-breakdown" open>');
      expect(block(html, "mix-plan")).to.not.include("ratio-breakdown\" open");
    });

    it("links each Actual and Current bucket to its drill-in, never the Forecast's (#1815)", () => {
      const html = render("current");

      expect(block(html, "mix-current")).to.include("breakdown=current&amp;bucket=needs#ratio-current");
      expect(block(html, "mix-plan")).to.not.include("ratio-breakdown-drill-in-");
      expect(block(renderActual(), "mix-actual")).to.include("breakdown=actual&amp;bucket=needs#ratio-actual");
    });

    it("shows each bucket's dollars and share of the total, and its categories adding up to it", () => {
      const actual = block(renderActual(), "mix-actual");

      expect(actual).to.include("Each share is the bucket&#39;s dollars out of $4,000.00.");
      expect(actual).to.match(/data-testid="ratio-breakdown-bucket"[\s\S]*Needs[\s\S]*\$2,000\.00[\s\S]*50%/);
      expect(actual).to.include("Rent &amp; &lt;Co&gt;");
      expect(actual).to.include("$1,500.00");
      expect(actual).to.include("$500.00");
    });

    it("links an actual category to its own transactions for the month, not its subcategories'", () => {
      const actual = block(renderActual(), "mix-actual");

      expect(actual).to.include('href="/api/transactions?categoryLeaf=Rent%20%26%20%3CCo%3E&amp;dateFrom=2026-10-01&amp;dateTo=2026-10-31"');
    });

    it("links a forecast category to the month's plan items for that category", () => {
      const plan = block(render(), "mix-plan");

      expect(plan).to.match(/href="\/api\/forecasts\?applies=2026-10&amp;category=Dining"[^>]*>Dining</);
      expect(plan).to.not.include("/api/transactions?category=");
    });

    it("names the rest: unspent income in Savings, Other elsewhere", () => {
      const actual = block(renderActual(), "mix-actual");

      expect(actual).to.match(/Income not spent[\s\S]*?\$800\.00/);
      expect(actual).to.match(/>Other<\/span>[\s\S]*?\$200\.00/);
    });

    it("calls another bucket's unexplained rest Other", () => {
      const other = { ...breakdown, buckets: [{ ...breakdown.buckets[0], rest: 0.01 }] };
      const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: { ...summary("Actual", 50), breakdown: other }, plan: null, room: [] });

      expect(html).to.match(/data-testid="ratio-breakdown-rest"><span>Other<\/span>/);
    });

    it("says how much of Current is plan still to come", () => {
      expect(block(render(), "mix-current")).to.include("Includes $300.00 of plan still to come");
    });

    it("names spending with no category on its own line, outside the buckets (#1404)", () => {
      const uncategorized = { ...breakdown, uncategorized: 187.69 };
      const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: { ...summary("Actual", 50), breakdown: uncategorized }, plan: null, room: [] });

      expect(html).to.match(/data-testid="ratio-breakdown-uncategorized">Uncategorized \$187\.69 · not in a bucket yet</);
    });

    it("has no Uncategorized line when everything has a category (#1404)", () => {
      expect(render()).to.not.include("ratio-breakdown-uncategorized");
    });

    it("has no breakdown for a summary without one", () => {
      const html = renderMonthMixView({ ruleActive: true, month: "2026-10", actual: summary("Actual", 50), plan: null, room: [] });
      expect(html).to.not.include('data-testid="ratio-breakdown"');
    });
  });

  describe('needs-first reading (#616)', () => {
    const needsFirst = {
      months: ['2026-07', '2026-08', '2026-09'],
      needsRatio: 62.8,
      benchmark: 50,
      needs: 3140,
      line: 2500,
      aboveLine: 640,
      incomeWhereOnLine: 6280,
      parts: [
        { category: 'Rent', amount: 6000, share: 67 },
        { category: 'Car <payment>', amount: 1500, share: 17 },
        { category: 'Childcare', amount: 1200, share: 13 },
      ],
    };
    const render = (reading) =>
      renderMonthMixView({ ruleActive: true, month: '2026-10', actual: summary('Actual', 50), plan: null, room: [], needsFirst: reading });
    const cardOf = (html) => html.slice(html.indexOf('data-testid="needs-first"'), html.indexOf('data-testid="mix-actual"'));
    const factsOf = (card) =>
      [...card.matchAll(/<div class="needs-first-fact"><dt>([^<]*)<\/dt><dd title="[^"]*">([^<]*)<\/dd><\/div>/g)].map((m) => [m[1], m[2]]);

    it('reads Needs before the 50/30/20 picture', () => {
      const html = render(needsFirst);
      expect(html.indexOf('data-testid="needs-first"')).to.be.greaterThan(-1);
      expect(html.indexOf('data-testid="needs-first"')).to.be.lessThan(html.indexOf('50/30/20 for'));
    });

    it('lists the gap as four facts, one per line, in a dl (#1814)', () => {
      const card = cardOf(render(needsFirst));
      expect(card).to.match(/<dl class="needs-first-figures"/);
      expect(factsOf(card)).to.deep.equal([
        ['Needs', '$3,140'],
        ['50% of income', '$2,500'],
        ['Above the line', '$640'],
        ['Income where Needs is 50%', '$6,280'],
      ]);
      expect(card).to.include('<dd title="$3,140.00">');
    });

    it('states no sentence restating the figures and names the window and the largest parts (#1814)', () => {
      const card = cardOf(render(needsFirst));
      expect(card).not.to.include('Needs were');
      expect(card).not.to.include('62.8%');
      expect(card).to.include('Average month, Jul 2026 to Sep 2026');
      expect(card).to.include('Rent 67%');
      expect(card).to.include('Car &lt;payment&gt; 17%');
    });

    it('keeps the shaming and prescriptive register out of the card', () => {
      const card = cardOf(render(needsFirst));
      expect(findVoiceBreaches(card.replace(/<[^>]+>/g, ' '))).to.deep.equal([]);
    });

    it('dismisses through a persisted preference', () => {
      const html = render(needsFirst);
      const button = html.match(/<button[^>]*data-testid="needs-first-dismiss"[^>]*>/)[0];
      expect(button).to.include('hx-post="/api/mix/needs-first/dismiss"');
    });

    it('shows nothing without a reading', () => {
      expect(render(null)).not.to.include('data-testid="needs-first"');
    });
  });

  describe("reading line", () => {
    const actualReading = {
      subject: "Needs",
      measure: 60,
      standard: 50,
      gap: 10,
      parts: [
        { category: "Rent", share: 80 },
        { category: "Water & power", share: 10 },
        { category: "other", share: 10 },
      ],
      horizon: { kind: "actual", month: "2026-10" },
      streak: 1,
    };
    const { readingPieces, renderWithinStandard } = require("../dist/services/readings");
    const lineOf = (reading) => ({ reading, horizon: reading.horizon, pieces: readingPieces(reading) });
    const base = { ruleActive: true, month: "2026-10", actual: summary("Actual", 60), plan: null, room: [] };

    it("prints the readings helper's sentence under the actual ratio, each named part a link to its transactions", () => {
      const html = renderMonthMixView({ ...base, reading: lineOf(actualReading) });
      const actual = html.slice(html.indexOf('data-testid="mix-actual"'));
      const line = actual.slice(actual.indexOf('data-testid="month-reading"'), actual.indexOf("</p>", actual.indexOf('data-testid="month-reading"')));
      const text = line.replace(/<[^>]+>/g, "").replace(/^[^>]*>/, "");
      expect(text).to.include("Needs are 60% of income, 10 points above the 50% standard: Rent 80%, Water &amp; power 10%, other 10%.");
      expect(line).to.include("/api/transactions?categoryLeaf=Rent&amp;dateFrom=2026-10-01");
      expect(line).to.include('hx-get="/api/transactions?categoryLeaf=Water%20%26%20power');
      expect(line.match(/data-testid="reading-part"/g)).to.have.length(2);
      expect(findVoiceBreaches(text)).to.deep.equal([]);
    });

    it("says every bucket is within the standard when no reading earns a line", () => {
      const html = renderMonthMixView({ ...base, reading: { reading: null, horizon: { kind: "actual", month: "2026-10" }, pieces: { before: renderWithinStandard({ kind: "actual", month: "2026-10" }, 3), parts: [], after: "" } } });
      expect(html).to.match(/data-testid="month-reading"[^>]*>All three buckets within the standard\.</);
    });

    it("sits in the plan block, linked to the plan's charges, on a forecast reading", () => {
      const horizon = { kind: "forecast", month: "2026-10" };
      const html = renderMonthMixView({ ...base, plan: summary("Plan", 60), reading: lineOf({ ...actualReading, horizon }) });
      const plan = html.slice(html.indexOf('data-testid="mix-plan"'));
      expect(plan).to.include('data-testid="month-reading"');
      expect(plan).to.include("In the plan for October 2026, Needs are 60% of income");
      expect(plan).to.include("/api/forecasts?applies=2026-10&amp;category=Rent");
      expect(html.slice(0, html.indexOf('data-testid="mix-plan"'))).not.to.include('data-testid="month-reading"');
    });

    it("shows nothing when the page has no reading", () => {
      expect(renderMonthMixView(base)).not.to.include("month-reading");
    });
  });
});
