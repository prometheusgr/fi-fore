const { expect } = require("chai");
const {
  renderRatioBar,
  getRatioBarStyles,
  RATIO_BAR_LABEL_MIN_PCT,
} = require("../../dist/views/components/RatioBar");

const ratios = (needs, wants, savings) => [
  { categoryName: "Wants", targetPercentage: 30, actualPercentage: wants, colorCode: "#ef6c00" },
  { categoryName: "Savings", targetPercentage: 20, actualPercentage: savings, colorCode: "#1565c0" },
  { categoryName: "Needs", targetPercentage: 50, actualPercentage: needs, colorCode: "#2e7d32" },
];

const segments = (html) => html.match(/class="ratio-bar-segment"/g) ?? [];
const labels = (html) => [...html.matchAll(/class="ratio-bar-label">([^<]*)</g)].map((m) => m[1]);

describe("RatioBar", () => {
  it("names every bucket in the legend with its share and target, Needs first", () => {
    const html = renderRatioBar(ratios(69, 2, 29));
    const legend = html.slice(html.indexOf('data-testid="ratio-legend"'));

    expect(legend).to.include("Needs 69% · target 50%");
    expect(legend).to.include("Wants 2% · target 30%");
    expect(legend).to.include("Savings 29% · target 20%");
    expect(legend.indexOf("Needs")).to.be.lessThan(legend.indexOf("Wants"));
    expect(legend.indexOf("Wants")).to.be.lessThan(legend.indexOf("Savings"));
  });

  it("omits 0% segments from the bar but keeps the bucket in the legend", () => {
    const html = renderRatioBar(ratios(75, 0, 25));

    expect(segments(html)).to.have.length(2);
    expect(html).to.include("Wants 0% · target 30%");
  });

  it("hides the in-bar label below the minimum width; the legend carries the value", () => {
    expect(RATIO_BAR_LABEL_MIN_PCT).to.equal(12);
    const html = renderRatioBar(ratios(69, 2, 29));

    expect(segments(html)).to.have.length(3);
    expect(labels(html)).to.deep.equal(["69%", "29%"]);
  });

  it("marks target positions as ticks and no longer prints a targets caption", () => {
    const html = renderRatioBar(ratios(50, 30, 20));

    expect(html).to.include('style="left: 50%"');
    expect(html).to.include('style="left: 80%"');
    expect(html).not.to.include("Targets:");
  });

  it("never marks the bar as forecast; the plan bar's wrapper carries that class", () => {
    expect(renderRatioBar(ratios(50, 30, 20))).to.match(/class="ratio-bar"/);
    expect(getRatioBarStyles()).not.to.include(".ratio-bar.is-forecast");
  });

  it("escapes bucket names and only uses hex colors", () => {
    const evil = [{ categoryName: "<b>x</b>", targetPercentage: 100, actualPercentage: 100, colorCode: "red;background:url(x)" }];
    const html = renderRatioBar(evil);

    expect(html).not.to.include("<b>x</b>");
    expect(html).not.to.include("url(x)");
  });

  const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  it("stars Savings, names unassigned in place and footnotes the unassigned income it includes (#1139)", () => {
    const html = renderRatioBar(ratios(45, 20, 35), { unassigned: 3000 });

    expect(text(html.match(/Savings 35%[^]*?target 20%/)[0])).to.equal("Savings 35%* incl. unassigned · target 20%");
    expect(html).to.match(/data-testid="ratio-unassigned"[^>]*>\*includes \$3,000\.00 unassigned</);
    expect(html).not.to.include("Needs 45%*");
  });

  it("links the footnote to an Assign action when given a target (#1142)", () => {
    const html = renderRatioBar(ratios(45, 20, 35), { unassigned: 3000, assignUrl: "/api/forecast?month=2026-12&assign=3000" });

    expect(html).to.match(/<a href="\/api\/forecast\?month=2026-12&amp;assign=3000"[^>]*data-testid="ratio-assign"[^>]*>Assign \$3,000\.00<\/a>/);
  });

  it("offers no Assign action without a target or without unassigned income (#1142)", () => {
    expect(renderRatioBar(ratios(45, 20, 35), { unassigned: 3000 })).not.to.include("ratio-assign");
    expect(renderRatioBar(ratios(50, 30, 20), { assignUrl: "/x" })).not.to.include("ratio-assign");
  });

  it("adds the income-band benchmark to each bucket, muted after share and target (#615)", () => {
    const html = renderRatioBar(ratios(69, 2, 29), { benchmark: { needs: 67.8, wants: 13.7, savings: 8.4 } });
    const legend = html.slice(html.indexOf('data-testid="ratio-legend"'));

    expect(legend).to.include('Needs 69% · target 50%<span class="ratio-legend-band" data-testid="ratio-band"> · band 67.8%</span>');
    expect(legend).to.include('Wants 2% · target 30%<span class="ratio-legend-band" data-testid="ratio-band"> · band 13.7%</span>');
    expect(legend).to.include('Savings 29% · target 20%<span class="ratio-legend-band" data-testid="ratio-band"> · band 8.4%†</span>');
    expect(getRatioBarStyles()).to.match(/\.ratio-legend-band \{[^}]*color: var\(--muted-color\)/);
  });

  it("gives a band only to needs, wants and savings, never to a bucket named after another key (#615)", () => {
    const odd = [
      { categoryName: "Band", targetPercentage: 50, actualPercentage: 50 },
      { categoryName: "Constructor", targetPercentage: 50, actualPercentage: 50 },
    ];
    const html = renderRatioBar(odd, { benchmark: { band: "q3", needs: 67.8, wants: 13.7, savings: 8.4 } });
    expect(html).not.to.include("ratio-band");
  });

  it("leaves the legend as it was without a benchmark (#615)", () => {
    expect(renderRatioBar(ratios(69, 2, 29))).not.to.include("ratio-band");
  });

  it("shows no star or footnote when nothing is unassigned", () => {
    for (const html of [renderRatioBar(ratios(50, 30, 20), { unassigned: 0 }), renderRatioBar(ratios(50, 30, 20))]) {
      expect(html).not.to.include("*");
      expect(html).not.to.include("ratio-unassigned");
    }
  });
});

describe("ratio gap to target (#1468)", () => {
  const { formatRatioGap, renderRatioValues, renderMeasuredRatio } = require("../../dist/views/components/RatioBar");
  const bucket = (categoryName, actualPercentage, targetPercentage) => ({ categoryName, actualPercentage, targetPercentage });

  it("is the displayed share minus the target, both as shown", () => {
    expect(formatRatioGap(bucket("Needs", 51.6, 50))).to.equal("+2");
    expect(formatRatioGap(bucket("Needs", 49.5, 50))).to.equal("±0");
    expect(formatRatioGap(bucket("Wants", 0, 30))).to.equal("−30");
    expect(formatRatioGap(bucket("Savings", 47.6, 20))).to.equal("+28");
  });

  it("reads each bucket's share and gap in bucket order, with the Savings star when income is unassigned", () => {
    const html = renderRatioValues([bucket("Savings", 48, 20), bucket("Needs", 52, 50), bucket("Wants", 0, 30)], { unassigned: 100, gaps: true });
    const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    expect(text).to.equal("Needs 52% +2 · Wants 0% −30 · Savings 48%* incl. unassigned +28");
    expect(html).to.include('data-testid="ratio-values"');
    expect(html).not.to.match(/danger|success|red|green/);
  });

  it("reads the target's shares without gaps", () => {
    const html = renderRatioValues([bucket("Needs", 50, 50), bucket("Wants", 30, 30), bucket("Savings", 20, 20)], { unassigned: 0, gaps: false });
    expect(html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()).to.equal("Needs 50% · Wants 30% · Savings 20%");
  });

  it("draws the target's boundaries as guides through a bar, behind its labels", () => {
    const html = renderMeasuredRatio([bucket("Needs", 52, 50), bucket("Wants", 0, 30), bucket("Savings", 48, 20)], { unassigned: 0 });
    const guides = [...html.matchAll(/class="ratio-bar-guide" style="left: (\d+)%"/g)].map((m) => Number(m[1]));
    expect(guides).to.deep.equal([50, 80]);
    expect(html).not.to.include("ratio-bar-tick");
    expect(html).to.include("ratio-bar-label");
  });
});

describe("blended Current ratio: solid spent, hatched still to come (#1544)", () => {
  const { renderMeasuredRatio, getRatioBarStyles: styles } = require("../../dist/views/components/RatioBar");
  const blended = (categoryName, actualPercentage, pendingPercentage, targetPercentage) => ({ categoryName, actualPercentage, pendingPercentage, targetPercentage });
  const current = [blended("Needs", 52.4, 14.2, 50), blended("Wants", 20.3, 2.2, 30), blended("Savings", 27.3, 27.3, 20)];
  const widths = (html, cls) => [...html.matchAll(new RegExp(`class="${cls}" style="width: ([\\d.]+)%`, "g"))].map((m) => Number(m[1]));
  const segmentWidths = (html) => [...html.matchAll(/class="ratio-bar-segment[^"]*" style="width: (\d+)%/g)].map((m) => Number(m[1]));
  const text = (html) => html.match(/data-testid="ratio-values"[^>]*>([\s\S]*?)<\/p>/)[1].replace(/<span class="sr-only">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  it("splits each bucket's blended share into solid spent and hatched still to come, adding up to the share", () => {
    const html = renderMeasuredRatio(current, { unassigned: 0 });
    const shares = segmentWidths(html);
    const solid = [...html.matchAll(/data-spent="(\d+)" data-pending="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);

    expect(shares).to.deep.equal([52, 20, 27]);
    expect(solid).to.deep.equal([[38, 14], [18, 2], [0, 27]]);
    solid.forEach(([spent, pending], i) => expect(spent + pending).to.equal(shares[i]));
    expect(html.match(/class="ratio-bar-pending"/g)).to.have.length(3);
  });

  it("sizes the hatched part as its share of the segment, at the segment's end", () => {
    const html = renderMeasuredRatio([blended("Needs", 50, 25, 50), blended("Wants", 50, 0, 50)], { unassigned: 0 });
    expect(widths(html, "ratio-bar-pending")).to.deep.equal([50]);
  });

  it("reads Now and Month end per bucket, with the gap to target on month end", () => {
    expect(text(renderMeasuredRatio(current, { unassigned: 0 }))).to.equal("Needs 38% → 52% +2 · Wants 18% → 20% −10 · Savings 0% → 27% +7");
  });

  it("says which is which: solid is now, hatched is plan still to come, on one denominator", () => {
    const html = renderMeasuredRatio(current, { unassigned: 0 });
    expect(html).to.match(/data-testid="ratio-blend-key"[^>]*>[\s\S]*Now[\s\S]*Month end[\s\S]*expected month-end income/);
    expect(html).to.include("Month end: + plan and typical spending still to come");
  });

  it("gives each bucket a text alternative: spent X, expected Y", () => {
    const html = renderMeasuredRatio(current, { unassigned: 0 });
    expect(html).to.include('<span class="sr-only">Needs: spent 38%, expected 52%</span>');
    expect(html).to.include('title="Needs: spent 38%, expected 52%"');
  });

  it("hatches with a pattern token, not only a lighter fill", () => {
    expect(styles()).to.match(/--ratio-hatch: repeating-linear-gradient/);
    expect(styles()).to.match(/\.ratio-bar-pending \{[^}]*background-image: var\(--ratio-hatch\)/);
  });

  it("keeps the hatch quiet: faint, sparse stripes (#1626)", () => {
    expect(styles()).to.match(/--ratio-hatch: repeating-linear-gradient\(135deg, color-mix\(in srgb, var\(--card-bg\) 35%, transparent\) 0 2px, transparent 2px 9px\)/);
  });

  it("draws nothing hatched and no second value when nothing is pending", () => {
    const settled = [blended("Needs", 52, 0, 50), blended("Wants", 28, 0, 30), blended("Savings", 20, 0, 20)];
    for (const ratios of [settled, settled.map(({ pendingPercentage: _pending, ...rest }) => rest)]) {
      const html = renderMeasuredRatio(ratios, { unassigned: 0 });
      expect(html).not.to.include("ratio-bar-pending");
      expect(html).not.to.include("ratio-blend-key");
      expect(html).not.to.include("→");
      expect(text(html)).to.equal("Needs 52% +2 · Wants 28% −2 · Savings 20% ±0");
    }
  });

  it("never draws more pending than the share, and never a negative spent part", () => {
    const html = renderMeasuredRatio([blended("Needs", 10, 40, 50), blended("Wants", 90, -5, 50)], { unassigned: 0 });
    const parts = [...html.matchAll(/data-spent="(\d+)" data-pending="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(parts).to.deep.equal([[0, 10], [90, 0]]);
  });
});


describe("in-bar label (#1559)", () => {
  const { getRatioBarStyles: styles } = require("../../dist/views/components/RatioBar");
  const { PALETTE } = require("../../dist/views/palette");

  it("puts the in-bar label on its bucket's own solid colour, which passes contrast", () => {
    const css = styles();
    expect(css).to.match(/\.ratio-bar-label \{[^}]*background: var\(--bucket-fill\)/);
    const channel = (hex, i) => parseInt(hex.slice(i, i + 2), 16) / 255;
    const lum = (rgb) => rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const white = [1, 3, 5].map((i) => channel(PALETTE["--text-on-color"], i));
    for (const name of ["--needs", "--wants", "--savings"]) {
      const base = [1, 3, 5].map((i) => channel(PALETTE[name], i));
      expect(ratio(white, base), name).to.be.at.least(4.5);
    }
  });
});

describe("bar gaps and plan labels (#2380)", () => {
  const css = getRatioBarStyles();

  it("parts neighbouring segments with a 2px card-coloured gap on the boundary, over the labels and hatch", () => {
    const gap = css.match(/\.ratio-bar-segment \+ \.ratio-bar-segment::before \{([^}]*)\}/);
    expect(gap, "gap rule").to.not.equal(null);
    expect(gap[1]).to.include("left: -1px").and.include("width: 2px").and.include("background: var(--surface)").and.include("z-index: 2");
  });

  it("stacks hatch, then gap, then target ticks and guides, then labels, so a target on a boundary stays visible", () => {
    const z = (selector) => Number(css.match(new RegExp(`${selector.replace(/[.+:]/g, "\\$&")} \\{[^}]*z-index: (\\d+)`))[1]);
    const gap = z(".ratio-bar-segment + .ratio-bar-segment::before");
    expect(z(".ratio-bar-pending")).to.be.below(gap);
    expect(z(".ratio-bar-tick")).to.be.above(gap);
    expect(z(".ratio-bar-guide")).to.be.above(gap);
    expect(z(".ratio-bar-segment .ratio-bar-label")).to.be.above(z(".ratio-bar-guide"));
  });

  it("puts a plan bar's labels on a card chip in the text colour, not white on the faded fill", () => {
    expect(css).to.match(/\.is-forecast \.ratio-bar-label \{[^}]*background: var\(--surface\);[^}]*color: var\(--text\)/);
  });
});
