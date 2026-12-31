const { expect } = require("chai");
const {
  RATIO_IMAGE_FIELDS,
  RATIO_IMAGE_SIZE,
  RATIO_IMAGE_NOTE,
  buildRatioImageData,
  layoutRatioImage,
  ratioImageAlt,
  renderRatioImageControls,
} = require("../dist/views/components/RatioImage");
const { getCurrentMonth, addMonths } = require("../dist/utils/dateUtils");

// #1898: the Ratio card saves the household's own shares as an image, made on this machine, with nothing else on it.

const thisMonth = getCurrentMonth();
const pastMonth = addMonths(thisMonth, -1);

const summary = (ratios) => ({ period: "x", periodLabel: "Quartober", monthsIncluded: 1, averageIncome: 4321.77, unassignedAmount: 987.65, ratios });

const actual = summary([
  { categoryName: "Needs", targetPercentage: 55, actualPercentage: 52.4, variance: -2.6, colorCode: "#2e7d32", assumedAmount: 123.45 },
  { categoryName: "Wants", targetPercentage: 25, actualPercentage: 31.6, variance: 6.6, colorCode: "#ef6c00" },
  { categoryName: "Invest", targetPercentage: 20, actualPercentage: 16, variance: -4, colorCode: "#1565c0", pendingPercentage: 3 },
  { categoryName: "Smith Family Trip Fund", targetPercentage: 0, actualPercentage: 4, variance: 4, colorCode: "#abcdef" },
]);

const ratio = (overrides = {}) => ({
  month: thisMonth,
  hasForecast: true,
  ruleActive: true,
  forecast: summary([{ categoryName: "Needs", targetPercentage: 55, actualPercentage: 61, variance: 6 }]),
  current: actual,
  currentBlendsPlan: true,
  spent: 3240.12,
  planned: 4100.5,
  planItemsOutsideBuckets: false,
  ...overrides,
});

const IDENTIFIERS = ["3240", "4100", "4321", "987", "123.45", "Smith", "Family", "Trip", "Invest", "Quartober", "#2e7d32", "#abcdef", "$"];

function texts(drawing) {
  return drawing.ops.filter((op) => op.kind === "text").map((op) => op.text);
}

describe("Ratio image (#1898)", () => {
  describe("buildRatioImageData", () => {
    it("holds only the allowed fields: period, basis, the three bucket shares against the standard, wordmark and URL", () => {
      const data = buildRatioImageData(ratio());

      expect(Object.keys(data).sort()).to.deep.equal([...RATIO_IMAGE_FIELDS].sort());
      expect(data.buckets).to.deep.equal([
        { name: "Needs", share: 52, standard: 50 },
        { name: "Wants", share: 32, standard: 30 },
        { name: "Savings", share: 16, standard: 20 },
      ]);
      expect(data.wordmark).to.equal("fi-fore");
      expect(data.url).to.equal("fi-fore.com");
    });

    it("carries no amount, income, category, colour code, custom bucket or household name", () => {
      const serialized = JSON.stringify(buildRatioImageData(ratio()));

      for (const identifier of IDENTIFIERS) expect(serialized, identifier).to.not.include(identifier);
    });

    it("compares against the 50/30/20 standard, not the household's own rule targets", () => {
      const standards = buildRatioImageData(ratio()).buckets.map((bucket) => bucket.standard);

      expect(standards).to.deep.equal([50, 30, 20]);
    });

    it("names the month and says what the shares read from", () => {
      expect(buildRatioImageData(ratio()).basis).to.equal("Spent so far + plan and typical spending still to come");
      expect(buildRatioImageData(ratio({ currentBlendsPlan: false })).basis).to.equal("Spent so far");
      const past = buildRatioImageData(ratio({ month: pastMonth, currentBlendsPlan: false }));
      expect(past.basis).to.equal("Spent");
      expect(past.period).to.match(/^\w+ \d{4}$/);
    });

    it("offers nothing to save without a reading or an active rule", () => {
      expect(buildRatioImageData(ratio({ current: null }))).to.equal(null);
      expect(buildRatioImageData(ratio({ ruleActive: false }))).to.equal(null);
      expect(buildRatioImageData(ratio({ current: summary([{ categoryName: "Kids", targetPercentage: 0, actualPercentage: 10, variance: 10 }]) }))).to.equal(null);
    });
  });

  describe("layoutRatioImage", () => {
    const drawing = layoutRatioImage(buildRatioImageData(ratio()));

    it("draws at one fixed size, whatever the window", () => {
      expect(RATIO_IMAGE_SIZE).to.deep.equal({ width: 1200, height: 630 });
      expect(drawing.width).to.equal(1200);
      expect(drawing.height).to.equal(630);
    });

    it("writes only the allowed words: the period, the basis, shares, the standard and the wordmark with a plain URL", () => {
      const written = texts(drawing);

      expect(written[0]).to.match(/^Ratio · \w+ \d{4}$/);
      expect(written).to.include("Spent so far + plan and typical spending still to come, against the 50/30/20 standard");
      expect(written).to.include.members(["Needs", "Wants", "Savings", "52%", "32%", "16%", "standard 50%", "standard 30%", "standard 20%", "fi-fore", "fi-fore.com"]);
      const serialized = JSON.stringify(drawing);
      for (const identifier of IDENTIFIERS) expect(serialized, identifier).to.not.include(identifier);
    });

    it("names the URL with no path, parameter or tracking code", () => {
      expect(texts(drawing).filter((text) => text.includes(".com"))).to.deep.equal(["fi-fore.com"]);
      expect(JSON.stringify(drawing)).to.not.match(/https?:|\?|utm|ref=/i);
    });

    it("paints with palette tokens only, so the image matches the screen", () => {
      const colors = drawing.ops.flatMap((op) => [op.fill, op.stroke].filter(Boolean));

      expect(colors.length).to.be.greaterThan(0);
      for (const color of colors) expect(color).to.match(/^var\(--[\w-]+\)$/);
      expect(colors).to.include.members(["var(--needs)", "var(--wants)", "var(--savings)"]);
    });

    it("keeps every mark inside the canvas", () => {
      for (const op of drawing.ops) {
        const xs = op.kind === "line" ? [op.x1, op.x2] : op.kind === "rect" ? [op.x, op.x + op.w] : [op.x];
        const ys = op.kind === "line" ? [op.y1, op.y2] : op.kind === "rect" ? [op.y, op.y + op.h] : [op.y];
        for (const x of xs) expect(x).to.be.within(0, 1200);
        for (const y of ys) expect(y).to.be.within(0, 630);
      }
    });

    it("draws a taller column for a larger share and the standard as a line across it", () => {
      const columns = drawing.ops.filter((op) => op.kind === "rect" && op.fill !== "var(--card-bg)");
      const [needs, wants, savings] = columns;

      expect(needs.h).to.be.greaterThan(wants.h);
      expect(wants.h).to.be.greaterThan(savings.h);
      expect(drawing.ops.filter((op) => op.kind === "line" && op.stroke === "var(--text-color)")).to.have.length(3);
    });
  });

  describe("ratioImageAlt", () => {
    it("reads the image out in words", () => {
      const alt = ratioImageAlt(buildRatioImageData(ratio()));

      expect(alt).to.match(/^Ratio · \w+ \d{4}, spent so far \+ plan and typical spending still to come: Needs 52%, standard 50%; Wants 32%, standard 30%; Savings 16%, standard 20%\. fi-fore, fi-fore\.com$/);
    });
  });

  describe("renderRatioImageControls", () => {
    const html = renderRatioImageControls(ratio());

    it("is a menu item in the card's menu that opens the preview dialog (#2381)", () => {
      expect(html).to.match(/<div class="ratio-menu" data-overflow-menu data-testid="ratio-menu"><button type="button" class="ratio-menu-toggle"[^>]*aria-label="More for the ratio"[^>]*aria-haspopup="menu"/);
      expect(html).to.match(/<button type="button" class="ratio-menu-item ratio-image-open" role="menuitem"[^>]*data-action="open-ratio-image"/);
      expect(html).to.include(">Save as image</button>");
      expect(html).to.include('aria-haspopup="dialog"');
      expect(html).to.include('data-controller="ratio-image"');
    });

    it("previews before saving, offers Save and Copy, and says whose ratio it shows", () => {
      expect(html).to.include('role="dialog"');
      expect(html).to.include('data-testid="ratio-image-preview"');
      expect(html).to.include('data-action="save-ratio-image"');
      expect(html).to.include('data-action="copy-ratio-image"');
      expect(html).to.include(RATIO_IMAGE_NOTE.replace("'", "&#39;"));
      expect(RATIO_IMAGE_NOTE).to.equal("This shows your household's ratio; check with whoever shares it.");
    });

    it("embeds only the drawing, never an amount, and no inline handler", () => {
      for (const identifier of ["3240", "4100", "4321", "987", "Smith", "#2e7d32"]) expect(html, identifier).to.not.include(identifier);
      expect(html).to.not.match(/\son[a-z]+=/i);
    });

    it("is absent when there is nothing to save", () => {
      expect(renderRatioImageControls(ratio({ current: null }))).to.equal("");
    });
  });
});
