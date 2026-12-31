/**
 * #2201: the Ratio card's Targets, Scorecard and Gap views and the switcher between them.
 */
const { expect } = require("chai");
const { renderRatioTargets, TARGETS_SCALE_TOP } = require("../dist/views/components/RatioTargets");
const { renderRatioScorecard } = require("../dist/views/components/RatioScorecard");
const { renderRatioGap } = require("../dist/views/components/RatioGap");
const { renderRatioViewSwitch } = require("../dist/views/components/RatioViewSwitch");

const row = (bucket, target, targetPercentage, values) => ({
  bucket,
  targetPercentage,
  target,
  plan: null,
  planShare: null,
  planGap: null,
  actual: null,
  actualShare: null,
  spent: null,
  pending: null,
  gap: null,
  gapPoints: null,
  ...values,
});

const rows = [
  row("Needs", 3100, 50, { plan: 3350, planShare: 54, planGap: 250, actual: 3530, actualShare: 57, spent: 2480, pending: 1050, gap: 430, gapPoints: 7 }),
  row("Wants", 1860, 30, { plan: 1550, planShare: 25, planGap: -310, actual: 1730, actualShare: 28, spent: 1420, pending: 310, gap: -130, gapPoints: -2 }),
  row("Savings", 1240, 20, { plan: 1300, planShare: 21, planGap: 60, actual: 940, actualShare: 15, spent: 640, pending: 300, gap: -300, gapPoints: -5 }),
];

const slice = (html, testId) => {
  const start = html.indexOf(`data-testid="${testId}"`);
  expect(start, testId).to.be.greaterThan(-1);
  const open = html.lastIndexOf("<", start);
  const tag = html.slice(open + 1, html.indexOf(" ", open));
  const pattern = new RegExp(`<${tag}[\\s>]|</${tag}>`, "g");
  pattern.lastIndex = open + 1;
  let depth = 1;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    depth += match[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(open, match.index);
  }
  return html.slice(open);
};
const text = (html) => html.replace(/<[^>]+>/g, "");
const leftOf = (html) => Number(/left: ([\d.]+)%/.exec(html)[1]);

describe("Ratio views (#2201)", () => {
  describe("renderRatioTargets", () => {
    const input = { rows, blendsPlan: true, gap: { bucket: "Needs", gap: 430, planGap: 250, spendingGap: 180, savings: false } };

    it("draws one row per bucket with every target at the same place", () => {
      const html = renderRatioTargets(input);
      const lines = ["needs", "wants", "savings"].map((key) => leftOf(slice(html, `ratio-target-line-${key}`)));

      expect(new Set(lines).size).to.equal(1);
      expect(lines[0]).to.be.closeTo((100 / TARGETS_SCALE_TOP) * 100, 0.01);
    });

    it("labels each row with actual dollars, the gap in dollars and points, and share against target", () => {
      const html = renderRatioTargets(input);

      expect(slice(html, "ratio-target-amount-needs")).to.include("$3,530");
      expect(slice(html, "ratio-target-gap-needs")).to.include("$430 over · +7 pts");
      expect(slice(html, "ratio-target-gap-wants")).to.include("$130 under · −2 pts");
      expect(slice(html, "ratio-target-row-needs")).to.include("57% · target 50%");
    });

    it("keeps cents in each figure's tooltip (UX.md › Money)", () => {
      const cents = [row("Needs", 3100, 50, { actual: 3530.42, actualShare: 57, spent: 3530.42, pending: 0, gap: 430.42, gapPoints: 7 })];
      const html = renderRatioTargets({ rows: cents, blendsPlan: false, gap: null });

      expect(html).to.include('title="$3,530.42">$3,530</b>');
      expect(html).to.include('title="$430.42 over target"');
    });

    it("says savings passes its target as above, not over", () => {
      const over = [row("Savings", 1240, 20, { actual: 1500, actualShare: 24, spent: 1500, pending: 0, gap: 260, gapPoints: 4 })];

      expect(slice(renderRatioTargets({ rows: over, blendsPlan: false, gap: null }), "ratio-target-gap-savings")).to.include("$260 above · +4 pts");
    });

    it("hatches the plan still to come only when the card blends it", () => {
      expect(slice(renderRatioTargets(input), "ratio-target-row-needs")).to.include("ratio-target-pending");
      expect(renderRatioTargets({ ...input, blendsPlan: false })).to.not.include("ratio-target-pending");
    });

    it("marks the forecast with a tick, and leaves it out with no plan", () => {
      const needs = slice(renderRatioTargets(input), "ratio-target-row-needs");
      expect(leftOf(slice(needs, "ratio-target-forecast-needs"))).to.be.closeTo((3350 / 3100 / (TARGETS_SCALE_TOP / 100)) * 100, 0.01);

      const noPlan = rows.map((r) => ({ ...r, plan: null, planShare: null, planGap: null }));
      expect(renderRatioTargets({ rows: noPlan, blendsPlan: true, gap: null })).to.not.include("ratio-target-forecast-");
    });

    it("stops a bar past the scale at its edge", () => {
      const huge = [row("Needs", 1000, 50, { actual: 3000, actualShare: 90, spent: 3000, pending: 0, gap: 2000, gapPoints: 40 })];

      expect(slice(renderRatioTargets({ rows: huge, blendsPlan: false, gap: null }), "ratio-target-row-needs")).to.include("width: 100%");
    });

    it("says no spending yet for a bucket with only a forecast", () => {
      const planOnly = rows.map((r) => ({ ...r, actual: null, actualShare: null, spent: null, pending: null, gap: null, gapPoints: null }));
      const html = renderRatioTargets({ rows: planOnly, blendsPlan: false, gap: null, noSpendingLabel: "no spending yet" });

      expect(slice(html, "ratio-target-amount-needs")).to.include("no spending yet");
      expect(html).to.not.include('data-testid="ratio-target-gap-needs"');
    });

    it("names the largest gap and whether the forecast or the spending made it", () => {
      expect(text(slice(renderRatioTargets(input), "ratio-target-reading"))).to.include("Needs $430 over target at month end: the plan already put it $250 over.");

      const spending = { bucket: "Savings", gap: -300, planGap: 60, spendingGap: -360, savings: true };
      expect(text(slice(renderRatioTargets({ ...input, gap: spending }), "ratio-target-reading"))).to.include("Savings $300 under target at month end: $360 less than the plan.");
    });

    it("says more than the plan when actual passed it, for any bucket", () => {
      const savings = { bucket: "Savings", gap: 1900, planGap: -1240, spendingGap: 3140, savings: true };

      expect(text(slice(renderRatioTargets({ ...input, gap: savings }), "ratio-target-reading"))).to.include("Savings $1,900 above target at month end: $3,140 more than the plan.");
    });

    it("drops month end from the reading when nothing is left to come, and the cause with no forecast", () => {
      const noPlan = { bucket: "Needs", gap: 430, planGap: null, spendingGap: null, savings: false };

      expect(text(slice(renderRatioTargets({ ...input, blendsPlan: false, gap: noPlan }), "ratio-target-reading"))).to.include("Needs $430 over target.");
    });

    it("calls the plan Plan, never Forecast (#2201)", () => {
      const html = renderRatioTargets(input) + renderRatioScorecard({ rows, blendsPlan: true }) + renderRatioGap({ rows });

      expect(text(html)).to.not.match(/forecast/i);
      expect(renderRatioTargets(input)).to.include("</i>Plan</span>");
      expect(renderRatioGap({ rows })).to.include("</i>Plan</span>").and.include(", plan +$250");
    });

    it("has no reading when every bucket is on target", () => {
      expect(renderRatioTargets({ ...input, gap: null })).to.not.include("ratio-target-reading");
    });

    it("hides the drawing behind a list of every value", () => {
      const html = renderRatioTargets(input);

      expect(html).to.match(/class="ratio-targets-track"[^>]*aria-hidden="true"/);
      expect(html).to.include('<ul class="sr-only">');
      expect(html).to.include("<li>Needs: actual $3,530 ($2,480 spent + $1,050 still to come), plan $3,350, target $3,100, $430 over target</li>");
    });

    it("links a bucket name to its drill-in", () => {
      const html = renderRatioTargets({ ...input, bucketLink: (key, label) => `<a href="/drill/${key}">${label}</a>` });

      expect(slice(html, "ratio-target-row-wants")).to.include('<a href="/drill/wants">Wants');
    });

    it("never colours a gap red or green", () => {
      expect(renderRatioTargets(input)).to.not.match(/--(danger|success|error|warning)/);
    });
  });

  describe("renderRatioScorecard", () => {
    it("is a table of target, forecast and actual in dollars with the gap to target", () => {
      const needs = slice(renderRatioScorecard({ rows, blendsPlan: true }), "ratio-score-row-needs");

      expect(needs).to.include("$3,100").and.include("50%");
      expect(needs).to.include("$3,350").and.include("54%");
      expect(needs).to.include("$3,530").and.include("$2,480 spent + $1,050");
      expect(needs).to.include("+$430").and.include("+7 pts over");
    });

    it("heads its columns", () => {
      const html = renderRatioScorecard({ rows, blendsPlan: true });

      for (const head of ["Bucket", "Target", "Plan", "Actual", "vs target"]) expect(html).to.match(new RegExp(`<th scope="col"[^>]*>${head}</th>`));
    });

    it("keeps cents in each cell's tooltip", () => {
      const cents = [row("Needs", 3100, 50, { actual: 3530.42, actualShare: 57, spent: 3530.42, pending: 0, gap: 430.42, gapPoints: 7 })];

      expect(renderRatioScorecard({ rows: cents, blendsPlan: false })).to.include('title="$3,530.42"').and.include('title="+$430.42"');
    });

    it("says above for savings past its target", () => {
      const over = [row("Savings", 1240, 20, { actual: 1500, actualShare: 24, spent: 1500, pending: 0, gap: 260, gapPoints: 4 })];

      expect(slice(renderRatioScorecard({ rows: over, blendsPlan: false }), "ratio-score-row-savings")).to.include("+4 pts above");
    });

    it("drops the Plan column with no plan, and the spent split when nothing is to come", () => {
      const noPlan = rows.map((r) => ({ ...r, plan: null, planShare: null, planGap: null }));
      const html = renderRatioScorecard({ rows: noPlan, blendsPlan: false });

      expect(html).to.not.include(">Plan</th>");
      expect(html).to.not.include("spent +");
    });

    it("shows a dash for actual before any spending", () => {
      const planOnly = rows.map((r) => ({ ...r, actual: null, actualShare: null, spent: null, pending: null, gap: null, gapPoints: null }));

      expect(slice(renderRatioScorecard({ rows: planOnly, blendsPlan: false, noSpendingLabel: "no spending yet" }), "ratio-score-row-needs")).to.include("—").and.include("no spending yet");
    });
  });

  describe("renderRatioGap", () => {
    it("runs each bar from the target line by its dollars, signed", () => {
      const html = renderRatioGap({ rows });

      expect(slice(html, "ratio-gap-row-needs")).to.include("+$430");
      expect(slice(html, "ratio-gap-row-savings")).to.include("−$300");
    });

    it("draws over to the right of the centre and under to the left", () => {
      const html = renderRatioGap({ rows });
      const needs = /ratio-gap-bar" style="left: ([\d.]+)%; width: ([\d.]+)%/.exec(slice(html, "ratio-gap-row-needs"));
      const savings = /ratio-gap-bar" style="left: ([\d.]+)%; width: ([\d.]+)%/.exec(slice(html, "ratio-gap-row-savings"));

      expect(Number(needs[1])).to.equal(50);
      expect(Number(savings[1]) + Number(savings[2])).to.be.closeTo(50, 0.01);
    });

    it("scales to the largest gap, forecast included, rounded up to a round step", () => {
      const html = renderRatioGap({ rows });

      expect(slice(html, "ratio-gap-axis")).to.include("$500 under").and.include("$500 over");
    });

    it("sets each dollar label on a chip so the forecast dot never hides it", () => {
      expect(slice(renderRatioGap({ rows }), "ratio-gap-row-needs")).to.include('class="ratio-gap-label"');
      expect(require("../dist/views/components/RatioGap").getRatioGapStyles()).to.match(/\.ratio-gap-label \{[^}]*background: var\(--card-bg\)/);
    });

    it("keeps cents in each label's tooltip", () => {
      const cents = [row("Needs", 3100, 50, { actual: 3530.42, gap: 430.42, gapPoints: 7 })];

      expect(renderRatioGap({ rows: cents })).to.include('title="+$430.42"');
    });

    it("marks the forecast's gap with a dot", () => {
      expect(slice(renderRatioGap({ rows }), "ratio-gap-row-wants")).to.include("ratio-gap-forecast");
    });

    it("leaves out a bucket's bar before any spending", () => {
      const planOnly = rows.map((r) => ({ ...r, actual: null, gap: null, gapPoints: null }));

      expect(renderRatioGap({ rows: planOnly })).to.not.include('class="ratio-gap-bar"');
    });
  });

  describe("renderRatioViewSwitch", () => {
    const panels = { targets: "<p>T</p>", scorecard: "<p>S</p>", gap: "<p>G</p>", columns: "<p>C</p>" };

    it("is a tablist of four underline tabs named Show ratio as, the selected one selected and in the tab order (#2381)", () => {
      const html = renderRatioViewSwitch(panels, "gap");

      expect(html).to.match(/class="ratio-view-switch lens-tabs" role="tablist" aria-label="Show ratio as"/);
      expect(html).to.match(/<button[^>]*role="tab"[^>]*class="lens-tab active"[^>]*aria-selected="true" tabindex="0"[^>]*data-testid="ratio-view-gap"/);
      for (const view of ["targets", "scorecard", "columns"]) expect(html).to.match(new RegExp(`aria-selected="false" tabindex="-1"[^>]*data-testid="ratio-view-${view}"`));
      expect(html).to.match(/role="tabpanel" id="ratio-panel-gap" aria-labelledby="ratio-tab-gap"/);
      expect(html).to.include(">Targets</button>").and.include(">Scorecard</button>").and.include(">Gap</button>").and.include(">Columns</button>");
    });

    it("shows the selected panel and hides the rest", () => {
      const html = renderRatioViewSwitch(panels, "gap");

      expect(slice(html, "ratio-panel-gap")).to.not.include("hidden");
      expect(html).to.match(/data-testid="ratio-panel-targets"[^>]*hidden/);
    });

    it("puts a menu at the end of the tab row", () => {
      const html = renderRatioViewSwitch(panels, "gap", '<details class="ratio-menu"></details>');

      expect(html).to.match(/data-testid="ratio-view-switch"[\s\S]*<details class="ratio-menu"><\/details>\s*<\/div>[\s\S]*ratio-panel-targets/);
    });

    it("binds through data attributes, never inline handlers", () => {
      const html = renderRatioViewSwitch(panels, "targets");

      expect(html).to.include('data-action="show-ratio-view"');
      expect(html).to.not.match(/\son[a-z]+=/);
    });
  });
});
