const { expect } = require("chai");
const { renderRatioColumns, ratioAxisTop, getRatioColumnsStyles } = require("../../dist/views/components/RatioColumns");

const bucket = (categoryName, actualPercentage, targetPercentage, pendingPercentage) => ({
  categoryName,
  targetPercentage,
  actualPercentage,
  ...(pendingPercentage === undefined ? {} : { pendingPercentage }),
});
// A lopsided month (#1774): Forecast 61/1/38, Actual 50/50/0 against 50/30/20.
const forecast = [bucket("Savings", 38, 20), bucket("Needs", 61, 50), bucket("Wants", 1, 30)];
const actual = [bucket("Needs", 50, 50), bucket("Wants", 50, 30), bucket("Savings", 0, 20)];
const november = { forecast, actual };

const height = (html, testId) => {
  const m = html.match(new RegExp(`data-testid="${testId}"[^>]*style="height: ([\\d.]+)%`));
  return m ? Number(m[1]) : null;
};
const targetAt = (html, key) => Number(html.match(new RegExp(`data-testid="ratio-target-${key}"[^>]*style="bottom: ([\\d.]+)%`))[1]);
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const between = (html, from, to) => html.slice(html.indexOf(from), to ? html.indexOf(to) : undefined);

describe("RatioColumns: Forecast and Actual columns against a target line (#1774)", () => {
  describe("legend (#2254)", () => {
    const legend = (html) => html.match(/<p class="ratio-cols-legend"[^>]*>[^]*?<\/p>/)[0];

    it("names Plan, Actual and Target in one aria-hidden line", () => {
      const html = legend(renderRatioColumns(november));

      expect(html).to.include('aria-hidden="true"');
      expect(text(html)).to.equal("Plan Actual Target");
      for (const swatch of ["ratio-swatch-forecast", "ratio-swatch-actual", "ratio-swatch-target"]) expect(html).to.include(swatch);
      expect(html).to.not.include("ratio-swatch-pending");
    });

    it("adds Still to come, hatched, only when the month blends plan", () => {
      const html = legend(renderRatioColumns({ ...november, blendsPlan: true }));

      expect(text(html)).to.equal("Plan Actual Still to come Target");
      expect(html).to.include("ratio-swatch-pending");
      expect(getRatioColumnsStyles()).to.match(/\.ratio-swatch-pending \{[^}]*repeating-linear-gradient/);
    });

    it("leaves Plan out when there is no plan to draw", () => {
      expect(text(legend(renderRatioColumns({ forecast: null, actual })))).to.equal("Actual Target");
    });
  });

  describe("ratioAxisTop", () => {
    it("rounds the largest share or target up to the next 10%", () => {
      expect(ratioAxisTop([61, 50, 20])).to.equal(70);
      expect(ratioAxisTop([70, 30])).to.equal(70);
      expect(ratioAxisTop([12.2])).to.equal(20);
    });

    it("never goes above 100% or below 10%", () => {
      expect(ratioAxisTop([100.4, 30])).to.equal(100);
      expect(ratioAxisTop([0, 0])).to.equal(10);
    });
  });

  it("draws one group per bucket, Needs first, each with a Forecast and an Actual column", () => {
    const html = renderRatioColumns(november);
    const order = ["needs", "wants", "savings"].map((key) => html.indexOf(`data-testid="ratio-group-${key}"`));

    expect(order.every((at) => at > -1)).to.equal(true);
    expect(order).to.deep.equal([...order].sort((a, b) => a - b));
    for (const key of ["needs", "wants", "savings"]) {
      const group = between(html, `data-testid="ratio-group-${key}"`);
      expect(group.indexOf(`ratio-column-${key}-forecast`)).to.be.lessThan(group.indexOf(`ratio-column-${key}-actual`));
    }
  });

  it("puts every column and target line on one scale", () => {
    const html = renderRatioColumns(november);

    expect(height(html, "ratio-column-needs-forecast")).to.be.closeTo((61 / 70) * 100, 0.01);
    expect(height(html, "ratio-column-wants-actual")).to.be.closeTo((50 / 70) * 100, 0.01);
    expect(height(html, "ratio-column-savings-actual")).to.equal(0);
    expect(targetAt(html, "needs")).to.be.closeTo((50 / 70) * 100, 0.01);
    expect(targetAt(html, "savings")).to.be.closeTo((20 / 70) * 100, 0.01);
  });

  it("marks round gridlines up to the axis top", () => {
    const html = renderRatioColumns(november);
    const ticks = [...html.matchAll(/class="ratio-cols-tick"[^>]*>(\d+)%</g)].map((m) => Number(m[1]));

    expect(ticks).to.deep.equal([0, 10, 20, 30, 40, 50, 60, 70]);
  });

  it("labels each column with its share, Actual stronger than Forecast", () => {
    const html = renderRatioColumns(november);
    const needs = between(html, 'data-testid="ratio-group-needs"', 'data-testid="ratio-group-wants"');

    expect(needs).to.match(/ratio-col-forecast[^]*?class="ratio-col-value is-forecast">61%</);
    expect(needs).to.match(/ratio-col-actual[^]*?class="ratio-col-value">50%</);
  });

  it("stacks Actual's plan still to come as a hatched segment on top of the solid spent part (#1785)", () => {
    const html = renderRatioColumns({ forecast, actual: [bucket("Needs", 50, 50, 20), bucket("Wants", 50, 30, 0), bucket("Savings", 0, 20, 0)] });
    const needs = between(html, 'data-testid="ratio-column-needs-actual"', 'data-testid="ratio-target-needs"');
    const css = getRatioColumnsStyles();

    expect(needs).to.include('data-spent="30" data-pending="20"');
    expect(needs).to.match(/class="ratio-col-pending" style="height: 40%"/);
    expect(between(html, 'data-testid="ratio-column-wants-actual"', 'data-testid="ratio-target-wants"')).not.to.include("ratio-col-pending");
    expect(css).to.match(/\.ratio-col-pending \{[^}]*background: var\(--ratio-hatch\), var\(--bucket-fill\)/);
    expect(css).not.to.match(/\.ratio-col-pending \{[^}]*color-mix/);
  });

  it("draws Forecast as tint with an outline, never hatched, so tint means plan only (#1785)", () => {
    const css = getRatioColumnsStyles();

    expect(css).to.match(/\.ratio-col-forecast \{[^}]*color-mix\(in srgb, var\(--bucket-fill\)[^}]*border: 1px solid var\(--bucket-fill\)/);
    expect(css).not.to.match(/\.ratio-col-forecast \{[^}]*ratio-hatch/);
  });

  it("draws Forecast slimmer than Actual, so width tells plan from measure (#1785)", () => {
    const css = getRatioColumnsStyles();
    const rem = (selector) => Number(css.match(new RegExp(`\\.${selector} \\{[^}]*width: ([\\d.]+)rem`))[1]);

    expect(rem("ratio-col-forecast")).to.be.lessThan(rem("ratio-col-actual") / 2);
  });

  it("keys Actual as solid spent under hatched still to come, Forecast as a slim tint (#1785)", () => {
    const css = getRatioColumnsStyles();

    expect(css).to.match(/\.ratio-swatch-pending \{[^}]*repeating-linear-gradient/);
    expect(css).to.match(/\.ratio-swatch-forecast \{[^}]*width: 8px/);
  });

  it("italicises only the Forecast value, so the app-wide .is-forecast fade never reaches a column or swatch", () => {
    const html = renderRatioColumns(november);

    expect(html).not.to.match(/class="ratio-col [^"]*is-forecast/);
    expect(html).to.match(/class="ratio-col-value is-forecast">61%</);
    expect(getRatioColumnsStyles()).not.to.match(/\.is-forecast/);
  });

  it("says each bucket's target and Actual's gap in points, muted, with a real minus", () => {
    const html = renderRatioColumns(november);
    const gap = (key) => text(html.match(new RegExp(`data-testid="ratio-gap-${key}"[^>]*>([^]*?)</p>`))[1]);

    expect(gap("needs")).to.equal("target 50% · actual ±0");
    expect(gap("wants")).to.equal("target 30% · actual +20");
    expect(gap("savings")).to.equal("target 20% · actual −20");
    expect(getRatioColumnsStyles()).to.match(/\.ratio-cols-gap \{[^}]*color: var\(--muted-color\)/);
    expect(html).not.to.match(/--danger|--good/);
  });

  it("titles each column with its gap, Savings passing its target as above, not over", () => {
    const html = renderRatioColumns(november);

    expect(html).to.include('title="Needs plan: 61%, target 50%, 11 over target"');
    expect(html).to.include('title="Wants plan: 1%, target 30%, 29 under target"');
    expect(html).to.include('title="Savings plan: 38%, target 20%, 18 above target"');
    expect(html).to.include('title="Needs actual: 50%, target 50%, on target"');
  });

  it("repeats every value and gap as text for screen readers, hiding the drawing", () => {
    const html = renderRatioColumns(november);
    const sr = text(html.match(/<ul class="sr-only"[^>]*>([^]*?)<\/ul>/)[1]);

    expect(html).to.match(/class="ratio-cols-grid" aria-hidden="true"/);
    expect(html).to.match(/class="ratio-cols-pair" aria-hidden="true"/);
    expect(html).to.match(/class="ratio-cols-gap" aria-hidden="true"/);
    expect(html).to.match(/class="ratio-cols-name" aria-hidden="true"/);
    expect(sr).to.include("Needs: plan 61%, actual 50%, target 50%, actual on target");
    expect(sr).to.include("Savings: plan 38%, actual 0%, target 20%, actual 20 under target");
  });

  it("says the actual month-end share is spent plus plan still to come in the accessible text", () => {
    const html = renderRatioColumns({ forecast, actual: [bucket("Needs", 50, 50, 20), bucket("Wants", 50, 30), bucket("Savings", 0, 20)] });
    const sr = text(html.match(/<ul class="sr-only"[^>]*>([^]*?)<\/ul>/)[1]);

    expect(sr).to.include("Needs: plan 61%, actual 50% (spent 30% + 20% still to come), target 50%");
  });

  it("leaves the Forecast slot empty when the month has no plan items", () => {
    const html = renderRatioColumns({ forecast: null, actual });

    expect(html).not.to.include("-forecast\"");
    expect(html).to.include('data-testid="ratio-column-needs-actual"');
    expect(html).to.include('class="ratio-col ratio-col-empty"');
  });

  it("draws Actual at 0% when nothing is spent yet", () => {
    const html = renderRatioColumns({ forecast, actual: null });

    expect(height(html, "ratio-column-needs-actual")).to.equal(0);
    expect(between(html, 'data-testid="ratio-column-needs-actual"', 'data-testid="ratio-target-needs"')).to.include(">0%<");
    expect(height(html, "ratio-column-needs-forecast")).to.be.closeTo((61 / 70) * 100, 0.01);
  });

  it("stars Savings and names the series whose share includes unassigned income", () => {
    const html = renderRatioColumns({ ...november, forecastUnassigned: 5000.25 });
    const savings = between(html, 'data-testid="ratio-group-savings"');

    expect(savings).to.match(/ratio-col-forecast[^]*?class="ratio-col-value is-forecast">38%\*</);
    expect(savings).to.match(/ratio-col-actual[^]*?class="ratio-col-value">0%</);
    expect(text(html.match(/data-testid="ratio-unassigned-forecast"[^>]*>([^]*?)<\/p>/)[1])).to.equal("*Plan includes $5,000.25 unassigned");
  });

  it("names Actual's spent part in its hover title when plan is still to come", () => {
    const html = renderRatioColumns({ forecast, actual: [bucket("Needs", 52, 50, 14), bucket("Wants", 50, 30), bucket("Savings", 0, 20)] });

    expect(html).to.include('title="Needs actual: 52% (spent 38% + 14% still to come), target 50%, 2 over target"');
  });

  it("spaces gridlines evenly up to the axis top: every 20% only when 20 divides a top above 50%", () => {
    const ticksFor = (savings) => [...renderRatioColumns({ forecast: null, actual: [bucket("Needs", 5, 50), bucket("Wants", 5, 30), bucket("Savings", savings, 20)] }).matchAll(/class="ratio-cols-tick"[^>]*>(\d+)%</g)].map((m) => Number(m[1]));

    expect(ticksFor(85)).to.deep.equal([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
    expect(ticksFor(95)).to.deep.equal([0, 20, 40, 60, 80, 100]);
    expect(ticksFor(35)).to.deep.equal([0, 10, 20, 30, 40, 50]);
  });

  it("gives each unassigned footnote its own id and says it in the accessible text", () => {
    const html = renderRatioColumns({ ...november, forecastUnassigned: 100, actualUnassigned: 50 });
    const sr = text(html.match(/<ul class="sr-only"[^>]*>([^]*?)<\/ul>/)[1]);

    expect(html).to.include('data-testid="ratio-unassigned-forecast"');
    expect(html).to.include('data-testid="ratio-unassigned-actual" aria-hidden="true"');
    expect(sr).to.include("Savings: plan 38% (includes $100.00 unassigned), actual 0% (includes $50.00 unassigned)");
  });

  it("reads no gap from spending that has not happened yet", () => {
    const html = renderRatioColumns({ forecast, actual: null });
    const sr = text(html.match(/<ul class="sr-only"[^>]*>([^]*?)<\/ul>/)[1]);

    expect(text(html.match(/data-testid="ratio-gap-needs"[^>]*>([^]*?)<\/p>/)[1])).to.equal("target 50% · no spending yet");
    expect(sr).to.include("Needs: plan 61%, no spending yet, target 50%");
    expect(sr).not.to.include("under target");
    expect(html).to.include('title="Needs actual: 0%, target 50%, no spending yet"');
  });

  it("says a past month had no spending, without a yet", () => {
    const html = renderRatioColumns({ forecast, actual: null, noSpendingLabel: "no spending" });

    expect(text(html.match(/data-testid="ratio-gap-needs"[^>]*>([^]*?)<\/p>/)[1])).to.equal("target 50% · no spending");
    expect(html).not.to.include("no spending yet");
  });

  it("draws a bucket only the forecast has, with its Forecast column, target line and no spending yet (#1775)", () => {
    const html = renderRatioColumns({ forecast: [...forecast, bucket("Travel", 10, 5)], actual });
    const sr = text(html.match(/<ul class="sr-only"[^>]*>([^]*?)<\/ul>/)[1]);

    expect(html).to.include('data-testid="ratio-group-travel"');
    expect(height(html, "ratio-column-travel-forecast")).to.be.closeTo((10 / 70) * 100, 0.01);
    expect(height(html, "ratio-column-travel-actual")).to.equal(0);
    expect(targetAt(html, "travel")).to.be.closeTo((5 / 70) * 100, 0.01);
    expect(text(html.match(/data-testid="ratio-gap-travel"[^>]*>([^]*?)<\/p>/)[1])).to.equal("target 5% · no spending yet");
    expect(sr).to.include("Travel: plan 10%, no spending yet, target 5%");
    expect(text(html.match(/data-testid="ratio-gap-needs"[^>]*>([^]*?)<\/p>/)[1])).to.equal("target 50% · actual ±0");
  });

  it("escapes bucket names", () => {
    const html = renderRatioColumns({ forecast: null, actual: [bucket("<b>Needs</b>", 50, 50)] });

    expect(html).not.to.include("<b>Needs</b>");
    expect(html).to.include("&lt;b&gt;Needs&lt;/b&gt;");
  });

  it("links each bucket name when given a drill-in, readable by keyboard and screen reader (#1815)", () => {
    const bucketLink = (key, label) => `<a href="/api/month/mix?bucket=${key}" data-testid="ratio-bucket-link-${key}">${label}</a>`;
    const html = renderRatioColumns({ ...november, bucketLink });
    const name = html.match(/<p class="ratio-cols-name">([^]*?)<\/p>/)[1];

    expect(name).to.match(/<a href="\/api\/month\/mix\?bucket=needs"[^>]*data-testid="ratio-bucket-link-needs"/);
    expect(text(name)).to.equal("Needs categories");
    expect(html).not.to.match(/class="ratio-cols-plot" aria-hidden/);
  });
});
