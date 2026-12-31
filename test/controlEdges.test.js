/** Form controls draw a 3:1 edge on the ground and on cards, hover never weakens it, and the selected segment shows its state (#2358). */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { PALETTE } = require("../dist/views/palette");
const { getDesignTokens, getButtonStyles } = require("../dist/views/SharedStyles");
const { getAuthStyles } = require("../dist/views/LoginView");

const VIEWS = path.join(__dirname, "..", "src", "views");
const NON_TEXT_MINIMUM = 3;

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TOKENS = {
  ...Object.fromEntries([...getDesignTokens().matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])),
  ...PALETTE,
};

function resolveColor(value) {
  const ref = value.trim().match(/^var\((--[\w-]+)\)$/);
  if (ref) return TOKENS[ref[1]] === undefined ? undefined : resolveColor(TOKENS[ref[1]]);
  if (/^#[0-9a-f]{6}$/i.test(value.trim())) return value.trim().toLowerCase();
  if (/^(white|#fff)$/i.test(value.trim())) return "#ffffff";
  return undefined;
}

const SURFACE = resolveColor("var(--surface)");
const GROUND = resolveColor("var(--ground)");

// The weaker of the edge's contrast on a card and on the page ground.
function edgeContrast(token) {
  const color = resolveColor(token);
  return color ? Math.min(contrast(color, SURFACE), contrast(color, GROUND)) : 0;
}

function viewSources(dir = VIEWS) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return viewSources(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

// A selector list may span lines: the last line plus every line above it that ends in a comma, one rule per selector.
function cssRules(source) {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) => {
    const lines = m[1].trim().split("\n").map((line) => line.trim());
    let first = lines.length - 1;
    while (first > 0 && lines[first - 1].endsWith(",")) first--;
    const selectors = lines.slice(first).join(" ").split(",").map((part) => part.trim()).filter(Boolean);
    return selectors.map((selector) => ({ selector, body: m[2] }));
  });
}

const CONTROL = /(\binput\b|\bselect\b|\btextarea\b|-select\b|-input\b|\bbutton\b|-btn\b|-toggle\b|-tab\b|-option\b|-chip\b|\.period-step\b|\.jump-to-link\b|\.segment\b)/;
const INACTIVE = /:disabled|aria-disabled|\[disabled\]/;
const EDGE_TOKEN = /border(?:-(?:top|right|bottom|left))?(?:-color)?:[^;]*?(var\(--[\w-]+\)|#[0-9a-f]{3,6}\b|\bwhite\b)/gi;

function controlRules() {
  return viewSources().flatMap((file) =>
    cssRules(fs.readFileSync(file, "utf8"))
      .filter((rule) => CONTROL.test(rule.selector) && !INACTIVE.test(rule.selector.replace(/:not\([^)]*\)/g, "")))
      .map((rule) => ({ ...rule, file: path.relative(VIEWS, file).replace(/\\/g, "/") })),
  );
}

function edgeTokens(body) {
  return [...body.matchAll(EDGE_TOKEN)].map((m) => m[1]);
}

// A filled control's edge is its fill: an edge in the control's own fill colour counts when that fill reads at 3:1.
function strongFills(body) {
  return [...body.matchAll(/background(?:-color)?:\s*([^;]+);/g)]
    .map((m) => m[1].trim())
    .filter((fill) => edgeContrast(fill) >= NON_TEXT_MINIMUM)
    .map(resolveColor);
}

// Not a control's own boundary: dividers inside a group, a tab joined to its panel, and chips that only show a value.
const NOT_A_CONTROL_EDGE = new Set([
  "TransactionsView.ts: .view-toggle-btn",
  "reconciliation/styles/ReconciliationStyles.ts: .match-modal-select option",
  "BankBrowserView.ts: .browser-tab.active",
  "components/Labels.ts: .label-chip",
  "reconciliation/styles/CategoryViewStyles.ts: .category-chip",
  "NavigationView.ts: .nav-bar .nav-more-toggle",
  "NavigationView.ts: .nav-bar .nav-more-toggle:hover",
]);

describe("Form control edges (#2358)", () => {
  it("draws every control edge in a token at 3:1 on cards and on the ground", () => {
    const weak = controlRules()
      .filter((rule) => !NOT_A_CONTROL_EDGE.has(`${rule.file}: ${rule.selector}`))
      .flatMap((rule) =>
        edgeTokens(rule.body)
          .filter((token) => !strongFills(rule.body).includes(resolveColor(token)))
          .filter((token) => edgeContrast(token) < NON_TEXT_MINIMUM)
          .map((token) => `${rule.file}: ${rule.selector} uses ${token} (${edgeContrast(token).toFixed(2)}:1)`),
      );
    expect(weak).to.deep.equal([]);
  });

  it("never weakens a control's edge on hover", () => {
    const rules = controlRules();
    const weaker = rules
      .filter((rule) => /:hover/.test(rule.selector) && edgeTokens(rule.body).length)
      .flatMap((hover) => {
        const base = hover.selector.replace(/:hover.*$/, "");
        const resting = rules.find((rule) => rule.file === hover.file && rule.selector === base && edgeTokens(rule.body).length);
        if (!resting) return [];
        const [rest] = edgeTokens(resting.body);
        const [over] = edgeTokens(hover.body);
        return edgeContrast(over) < edgeContrast(rest) ? [`${hover.file}: ${hover.selector} ${over} is weaker than ${rest}`] : [];
      });
    expect(weaker).to.deep.equal([]);
  });

  it("gives the sign-in screens' inputs the strong edge", () => {
    const input = getAuthStyles().match(/\n\s*input\s*\{([^}]*)\}/)[1];
    expect(input).to.match(/border:\s*1px solid var\(--border-strong\)/);
  });

  describe("selected segment", () => {
    const styles = getButtonStyles();
    const segment = styles.match(/\.segmented \.segment\s*\{([^}]*)\}/)[1];
    const selected = styles.match(/\.segmented \.segment\[aria-pressed="true"\]\s*\{([^}]*)\}/)[1];

    it("gives every segment a border, so the selected one's border colour shows", () => {
      expect(segment).to.match(/border:\s*\d+px solid var\(--[\w-]+\)/);
    });

    it("draws the selected segment's border at 3:1 on cards and on the ground", () => {
      const token = selected.match(/border-color:\s*(var\(--[\w-]+\))/)[1];
      expect(edgeContrast(token)).to.be.at.least(NON_TEXT_MINIMUM);
    });

    it("sets the selected fill 3:1 apart from its unselected neighbours", () => {
      const neighbour = resolveColor("var(--text-muted)");
      const fill = resolveColor(selected.match(/background:\s*([^;]+);/)[1]);
      expect(contrast(fill, neighbour)).to.be.at.least(NON_TEXT_MINIMUM);
    });
  });
});
