// The net worth chart (#2466): one line per series, plan solid, what-ifs dashed, Together dotted; reused by Year (#2485).

const { expect } = require("chai");
const { renderNetWorthChart, compactMoney, niceTicks } = require("../../dist/views/components/NetWorthChart");

const plan = { key: "plan", label: "Plan as it is", style: "solid", values: { 2026: 50000, 2031: 84000, 2036: 94000 } };
const car = { key: "12", label: "A car", style: "dashed", values: { 2026: 50000, 2031: 49000, 2036: 21000 } };
const both = { key: "together", label: "A car + A child", style: "dotted", values: { 2026: 50000, 2031: -27000, 2036: -151000 } };

describe("NetWorthChart (#2466)", () => {
  const html = renderNetWorthChart({ title: "Net worth, 2026 to 2036", fromYear: 2026, toYear: 2036, series: [plan, car, both] });

  it("draws one line per series, keyed so a page can show one at a time", () => {
    expect(html.match(/<polyline /g)).to.have.length(3);
    expect(html).to.include('data-series="plan"');
    expect(html).to.include('data-series="12"');
    expect(html).to.include('data-series="together"');
  });

  it("tells the series apart by pattern as well as color", () => {
    expect(html).to.include('data-line-style="solid"');
    expect(html).to.include('data-line-style="dashed"');
    expect(html).to.include('data-line-style="dotted"');
    expect(html).to.match(/stroke-dasharray="[^"]+"/);
  });

  it("names each series with its last year's figure, and says it all in words for a screen reader", () => {
    expect(html).to.include("Plan as it is");
    expect(html).to.include("$94,000 by 2036");
    expect(html).to.include("−$151,000 by 2036");
    expect(html).to.include('aria-label="Net worth, 2026 to 2036: Plan as it is $94,000 by 2036, A car $21,000 by 2036, A car + A child −$151,000 by 2036"');
  });

  it("marks $0 when the lines cross it", () => {
    expect(html).to.include('data-testid="net-worth-zero"');
    const above = renderNetWorthChart({ title: "Net worth", fromYear: 2026, toYear: 2036, series: [{ ...plan, values: { 2026: 50000, 2036: 94000 } }] });
    expect(above).to.include("$0");
  });

  it("labels every year, every other one only on a wide screen", () => {
    expect(html).to.include(">2026<");
    expect(html).to.include(">2036<");
    expect(html).to.match(/class="nw-chart-year is-minor"[^>]*>2027</);
  });

  it("thins year labels on a 20-year span so they do not overlap", () => {
    const wide = renderNetWorthChart({
      title: "Net worth, 2026 to 2046",
      fromYear: 2026, toYear: 2046,
      series: [{ key: "plan", label: "Plan", style: "solid", values: { 2026: 50000, 2046: 200000 } }],
    });
    expect(wide).to.match(/class="nw-chart-year"[^>]*>2026</);
    expect(wide).to.match(/class="nw-chart-year"[^>]*>2046</);
    expect(wide).to.match(/class="nw-chart-year"[^>]*>2031</);
    expect(wide).to.match(/class="nw-chart-year"[^>]*>2036</);
    expect(wide).to.match(/class="nw-chart-year"[^>]*>2041</);
    expect(wide).to.match(/class="nw-chart-year is-minor"[^>]*>2027</);
    expect(wide).to.match(/class="nw-chart-year is-minor"[^>]*>2032</);
    expect(wide).to.match(/class="nw-chart-year is-minor"[^>]*>2045</);
  });

  it("uses tokens, never hex colors", () => {
    expect(html).to.not.match(/#[0-9a-f]{3,6}\b/i);
  });

  describe("compactMoney and niceTicks", () => {
    it("rounds axis money to K and M", () => {
      expect(compactMoney(0)).to.equal("$0");
      expect(compactMoney(40000)).to.equal("$40K");
      expect(compactMoney(-80000)).to.equal("−$80K");
      expect(compactMoney(1250000)).to.equal("$1.25M");
    });

    it("spans the values and $0 in round steps", () => {
      const ticks = niceTicks(-151000, 94000);
      expect(ticks[0]).to.be.at.most(-151000);
      expect(ticks[ticks.length - 1]).to.be.at.least(94000);
      expect(ticks).to.include(0);
    });
  });
  describe("bands under the line (#2583)", () => {
    const bands = [
      { key: "account-0", label: "Checking", fill: "var(--series-2)", values: { 2026: 10000, 2027: 20000 } },
      { key: "owned", label: "Owned", fill: "var(--text-muted)", pattern: "hatch", values: { 2026: 30000, 2027: 30000 } },
      { key: "owed", label: "Owed", fill: "var(--border-strong)", values: { 2026: -15000, 2027: -12000 } },
    ];
    const line = { key: "plan", label: "Net worth", style: "solid", values: { 2026: 25000, 2027: 38000 } };
    const stacked = renderNetWorthChart({ title: "Net worth", fromYear: 2026, toYear: 2027, series: [line], bands, pickYear: 2027 });

    it("stacks what is held up from $0 and what is owed down from it, the line over them", () => {
      expect(stacked.match(/<polygon class="nw-chart-band"/g)).to.have.length(3);
      expect(stacked.match(/fill="url\(#nw-chart-hatch-net-worth\)"/g)).to.have.length(1);
      expect(stacked).to.match(/data-band="account-0"[^>]*points="0\.0,\d+\.\d [^"]*"/);
      expect(stacked.indexOf("<polygon")).to.be.lessThan(stacked.indexOf("<polyline"));
      expect(stacked).to.include('data-testid="net-worth-zero"');
    });

    it("spans the axis to the top of the stack, not only the line", () => {
      expect(stacked).to.match(/class="nw-chart-tick[^"]*"[^>]*>\$60K</);
    });

    it("names each band in the key with its last year, the hatched one drawn hatched", () => {
      expect(stacked).to.match(/data-series="account-0"[^]*?Checking[^]*?\$20,000 by 2027/);
      expect(stacked).to.match(/class="nw-chart-swatch"[^]*?<path /);
      expect(stacked).to.include("Owed</span> <span class=\"nw-chart-end\">−$12,000 by 2027");
    });

    it("puts a pointer target over each year, inside the plot, and marks the one picked", () => {
      expect(stacked.match(/data-action="pick-year"/g)).to.have.length(2);
      expect(stacked).to.match(/data-year="2026" data-x="0.00%" style="left: 0.00%; width: 50.00%"/);
      expect(stacked).to.match(/data-year="2027" data-x="100.00%" style="left: 50.00%; width: 50.00%"/);
      expect(stacked).to.match(/role="radiogroup"[^>]*>[^]*?role="radio"/);
      expect(stacked).to.match(/data-year="2027"[^>]*aria-checked="true" tabindex="0"/);
      expect(stacked).to.match(/data-testid="net-worth-marker"[^>]*data-year="2027"/);
    });

    it("keeps the year targets out of the picture a screen reader reads as one image", () => {
      const picture = stacked.match(/<div class="nw-chart-picture" role="img"[^]*?<\/svg>[^]*?<\/div>/)[0];
      expect(picture).to.not.include("pick-year");
    });

    it("draws no bands or year targets when none are asked for", () => {
      expect(html).to.not.include("<polygon");
      expect(html).to.not.include("pick-year");
    });

    it("uses tokens, never hex colors", () => {
      expect(stacked).to.not.match(/#[0-9a-f]{3,6}\b/i);
    });
  });
});
