/** Cool blue-grey page ground with soft-shadow cards instead of bordered ones (#2346). */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { getBaseStyles, getDesignTokens } = require("../dist/views/SharedStyles");
const { getAuthStyles } = require("../dist/views/LoginView");

const VIEWS = path.join(__dirname, "..", "src", "views");

function viewSources(dir = VIEWS) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return viewSources(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

// A selector list may span lines: the last line plus every line above it that ends in a comma.
function lastSelectorList(text) {
  const lines = text.trim().split("\n").map((line) => line.trim());
  let first = lines.length - 1;
  while (first > 0 && lines[first - 1].endsWith(",")) first--;
  return lines.slice(first).join(" ").split(",").map((part) => part.trim()).filter(Boolean);
}

function cssRules(source) {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim().split("\n").pop().trim(),
    selectors: lastSelectorList(m[1]),
    body: m[2],
  }));
}

// The rule that sets the given property; media-query overrides of padding are skipped.
function ruleFor(file, selector, property = /background/) {
  const rule = cssRules(fs.readFileSync(path.join(VIEWS, file), "utf8")).find((r) => r.selector === selector && property.test(r.body));
  if (!rule) throw new Error(`no rule for ${selector} in ${file}`);
  return rule;
}

const SURFACE_BG = /background(-color)?:\s*(var\(--(card-bg|surface|surface-color)\)|white|#fff\b|#ffffff)/;
const NEUTRAL_BORDER = /border:\s*1px solid var\(--(border-color|border)\)/;

// White surfaces that keep a neutral border: controls, floating menus, and panels nested inside a card.
const BORDERED_ON_PURPOSE = new Set([
  ".browser-url",
  ".download-notification",
  ".add-account-panel",
  ".step-item",
  ".needs-review-subsection",
  ".row-menu-list",
  ".ratio-menu-list",
  ".whatif-popover",
  ".nav-more-menu",
  ".nav-bar .nav-more-menu",
  ".badge-bucket",
  ".find-bar",
  ".no-results",
  ".category-group",
  ".transactions-container",
  ".note-card",
]);

const CARDS = [
  ["SharedStyles.ts", ".card"],
  ["SharedStyles.ts", ".form-container"],
  ["SharedStyles.ts", ".preview-container"],
  ["BackupView.ts", ".info-card, .action-card"],
  ["FirstRunView.ts", ".first-run-card"],
  ["HomeView.ts", ".home-card"],
  ["month/MonthTrendsStyles.ts", ".month-card"],
  ["import/ImportSteps.ts", ".import-steps-list"],
  ["reconciliation/styles/ReconciliationStyles.ts", ".filter-section"],
  ["reconciliation/styles/ReconciliationStyles.ts", ".summary-card"],
  ["reconciliation/styles/ReconciliationStyles.ts", ".section"],
  ["whatif/WhatIfStyles.ts", ".whatif-card"],
  ["SetupHubView.ts", ".setup-group"],
  ["year/YearStyles.ts", ".year-card"],
  ["BudgetRatioSummaryWidget.ts", ".budget-ratio-summary-widget"],
  ["components/ComingUp.ts", ".coming-up"],
  ["LoginView.ts", ".auth-container"],
  ["ForecastsView.ts", ".plan-filter-panel"],
  ["ForecastsView.ts", ".plan-group"],
  ["SharedStyles.ts", ".data-table"],
  ["reconciliation/styles/ReconciliationStyles.ts", ".month-selector"],
  ["CategoryEditView.ts", ".category-section"],
  ["DaysView.ts", ".summary-card"],
  ["DaysView.ts", ".days-widget"],
  ["BudgetRuleConfigView.ts", ".config-section"],
];

// Floating surfaces keep their own shadow: a dialog over a scrim, a fixed toast, menus and popovers.
const FLOATING_SHADOW_ON_PURPOSE = new Set([".account-selector-box", ".download-notification", ".modal-content", ".modal-content-wrapper", ".row-menu-list", ".nav-more-menu", ".find-bar"]);
const RAW_SHADOW = /box-shadow:\s*[^;]*rgba?\(/;
const OPAQUE_BG = /background(-color)?:\s*(var\(--(card-bg|surface|surface-color)\)|white|#fff\b|#ffffff)/;

describe("Page ground and soft-shadow cards (#2346)", () => {
  it("paints the body with the ground token, not the well colour", () => {
    const body = getBaseStyles().match(/\bbody\s*\{([^}]*)\}/)[1];
    expect(body).to.match(/background-color:\s*var\(--ground\)/);
  });

  it("paints the standalone sign-in screens with the ground token too", () => {
    const body = getAuthStyles().match(/\bbody\s*\{([^}]*)\}/)[1];
    expect(body).to.match(/background(-color)?:\s*var\(--ground\)/);
  });

  it("lets no page override the body ground", () => {
    const overrides = viewSources()
      .filter((file) => !file.endsWith("LoginView.ts") && !file.endsWith("SharedStyles.ts"))
      .flatMap((file) => cssRules(fs.readFileSync(file, "utf8")).filter((r) => /(^|[\s,])(html\s*,\s*)?body\b/.test(r.selector) && /background/.test(r.body)).map(() => path.relative(VIEWS, file)));
    expect(overrides).to.deep.equal([]);
  });

  it("keeps --bg-color on --page-bg, so wells inside cards keep their colour", () => {
    expect(getDesignTokens()).to.match(/--bg-color:\s*var\(--page-bg\)/);
  });

  it("defines --card-shadow from a palette colour, with no raw colour", () => {
    const value = getDesignTokens().match(/--card-shadow:\s*([^;]+);/)[1];
    expect(value).to.match(/var\(--[\w-]+\)/);
    expect(value).to.not.match(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("falls back to a palette-colour shadow where color-mix() is missing, and upgrades it under @supports (#2359)", () => {
    const tokens = getDesignTokens();
    const fallback = tokens.match(/--card-shadow:\s*([^;]+);/)[1];
    expect(fallback).to.not.match(/color-mix/);
    expect(fallback).to.match(/var\(--border-strong\)/);
    expect(tokens).to.match(/@supports\s*\(color:\s*color-mix\(in srgb,[^)]*\)\)\s*\{\s*:root\s*\{\s*--card-shadow:\s*0 1px 3px color-mix\(in srgb, var\(--text\) 12%, transparent\);/);
  });

  for (const [file, selector] of CARDS) {
    it(`${selector} (${file}) uses the card shadow and no visible border`, () => {
      const { body } = ruleFor(file, selector);
      expect(body).to.match(/box-shadow:\s*var\(--card-shadow\)/);
      expect(body).to.not.match(NEUTRAL_BORDER);
      expect(body).to.not.match(/border:\s*\d+px solid var\(--border-strong\)/);
    });
  }

  it("draws the shared form input's border with --border-strong, 3:1 on the ground and on cards", () => {
    const { body } = ruleFor("SharedStyles.ts", ".form-input", /border:/);
    expect(body).to.match(/border:\s*1px solid var\(--border-strong\)/);
  });

  it("leaves no white surface with a raw rgba shadow outside the floating list (#2367)", () => {
    const stragglers = viewSources().flatMap((file) =>
      cssRules(fs.readFileSync(file, "utf8"))
        .filter((r) => OPAQUE_BG.test(r.body) && RAW_SHADOW.test(r.body) && !/:(hover|focus|active)/.test(r.selector))
        .filter((r) => !r.selectors.every((part) => FLOATING_SHADOW_ON_PURPOSE.has(part)))
        .map((r) => `${path.relative(VIEWS, file)}: ${r.selector}`),
    );
    expect(stragglers).to.deep.equal([]);
  });

  it("leaves no other white, bordered surface outside the list of controls and nested panels", () => {
    const stragglers = viewSources().flatMap((file) =>
      cssRules(fs.readFileSync(file, "utf8"))
        .filter((r) => SURFACE_BG.test(r.body) && NEUTRAL_BORDER.test(r.body))
        .filter((r) => !BORDERED_ON_PURPOSE.has(r.selector) && !r.selectors.every((part) => BORDERED_ON_PURPOSE.has(part)))
        .map((r) => `${path.relative(VIEWS, file)}: ${r.selector}`),
    );
    expect(stragglers).to.deep.equal([]);
  });
});
