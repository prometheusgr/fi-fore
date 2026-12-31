/** #2340: the row's inline icon set and the fixed category-to-icon map */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  renderRowIcon,
  renderRowIconSprite,
  ROW_ICON_NAMES,
  categoryIconFor,
  CATEGORY_ICON_FALLBACK,
} = require("../dist/views/components/RowIcons");
const { getTransactionRowStyles } = require("../dist/views/components/TransactionRow");
const { generatePageWrapper } = require("../dist/views/NavigationView");
const { starterCategories } = require("../dist/services/defaultCategoryBuckets");

const INCOME_LEAVES = ["Paycheck", "Interest", "Dividends", "Other Income"];

describe("RowIcons (#2340)", () => {
  it("renders an aria-hidden svg that references the shared sprite, with nothing fetched", () => {
    const svg = new JSDOM(renderRowIcon("calendar")).window.document.querySelector("svg");

    expect(svg.getAttribute("aria-hidden")).to.equal("true");
    expect(svg.getAttribute("class")).to.equal("txn-row-svg");
    expect(svg.querySelector("use").getAttribute("href")).to.equal("#row-icon-calendar");
    expect(svg.querySelector("path, rect, circle")).to.equal(null);
    expect(svg.outerHTML).to.not.match(/src=|<image|https?:|#[0-9a-f]{3,6}\b/i);
    expect(getTransactionRowStyles()).to.match(/\.txn-row-svg \{[^}]*stroke: currentColor/);
  });

  it("defines each referenced symbol exactly once in one hidden sprite", () => {
    const doc = new JSDOM(renderRowIconSprite()).window.document;
    const ids = [...doc.querySelectorAll("symbol")].map((s) => s.id);

    expect(ids).to.have.members(ROW_ICON_NAMES.map((n) => `row-icon-${n}`));
    expect(new Set(ids).size).to.equal(ids.length);
    expect(doc.querySelector("svg").getAttribute("aria-hidden")).to.equal("true");
    expect(doc.querySelector("symbol").getAttribute("viewBox")).to.equal("0 0 24 24");
  });

  it("puts the sprite once in the page wrapper, so every row list and its htmx fragments can use it", () => {
    const doc = new JSDOM(generatePageWrapper("Check-in", "<p>x</p>", "days")).window.document;

    expect(doc.querySelectorAll("svg.row-icon-sprite")).to.have.length(1);
    expect(doc.querySelectorAll("symbol#row-icon-calendar")).to.have.length(1);
  });

  it("gives every starter category a named icon, not the fallback", () => {
    const names = [...starterCategories().map((c) => c.name), ...INCOME_LEAVES, "Income"];
    const missing = names.filter((n) => categoryIconFor(n) === CATEGORY_ICON_FALLBACK);

    expect(missing).to.deep.equal([]);
  });

  it("files a leaf with its top-level category's icon", () => {
    expect(categoryIconFor("Groceries")).to.equal(categoryIconFor("Food"));
    expect(categoryIconFor("Gasoline/Fuel")).to.equal(categoryIconFor("Transportation"));
    expect(categoryIconFor("Home Mortgage")).to.equal(categoryIconFor("Home"));
  });

  it("ignores case and surrounding spaces, as category names do", () => {
    expect(categoryIconFor("  groceries ")).to.equal(categoryIconFor("Groceries"));
  });

  it("falls back to the tag icon for a category it does not know", () => {
    expect(CATEGORY_ICON_FALLBACK).to.equal("tag");
    expect(categoryIconFor("Pottery Club")).to.equal("tag");
    expect(categoryIconFor("")).to.equal("tag");
    expect(categoryIconFor(undefined)).to.equal("tag");
  });
});
