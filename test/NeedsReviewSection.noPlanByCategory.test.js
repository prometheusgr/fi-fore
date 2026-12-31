const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  generateNeedsReviewSection,
  countNeedsReview,
} = require("../dist/views/reconciliation/sections/NeedsReviewSection");
const { budgetedCategoriesOf } = require("../dist/services/needsReviewGroups");

const month = "2026-12";
let nextId = 100;
const txn = (category, description, amount = -10) => ({
  transaction_id: nextId++, date: "2026-12-10", account: "Card", account_type: "credit", description, amount,
  category, is_matched: false,
});
const node = (id, name, parent_id = null, children = []) => ({
  id, name, parent_id, sort_order: 0, path: name, depth: parent_id === null ? 0 : 1, children,
});
const categories = [node(1, "Food", null, [node(2, "Groceries", 1), node(3, "Restaurants", 1)]), node(4, "Shopping")];

const charges = [
  ...Array.from({ length: 5 }, () => txn("Groceries", "VONS", -20)),
  ...Array.from({ length: 2 }, () => txn("Groceries", "SMART & FINAL", -30)),
  txn("Shopping", "AMAZON"), txn("Shopping", "TARGET"), txn("Shopping", "AMAZON"),
  txn("Restaurants", "CHIPOTLE"),
  txn("Uncategorized", "ZELLE"),
];

function render(list = charges, extras = {}) {
  const html = generateNeedsReviewSection([], list, month, [], undefined, { categories, ...extras });
  return new JSDOM(html).window.document;
}

const blocks = (doc) => [...doc.querySelectorAll('[data-testid="review-group-no-plan"] [data-testid="review-category"]')];
const toggleOf = (block) => block.querySelector('[data-testid="review-category-toggle"]');

describe("Needs Review: No plan item yet by category (#2557)", () => {
  it("lists each category under its own header, most charges first, uncategorized last, each charge once", () => {
    const doc = render();
    expect(blocks(doc).map((b) => b.dataset.category)).to.deep.equal(["Groceries", "Shopping", "Restaurants", "Uncategorized"]);
    const rows = doc.querySelectorAll('[data-testid="review-group-no-plan"] [data-testid="txn-row"]');
    expect(rows).to.have.length(charges.length);
    expect(doc.querySelector(".section-title").textContent).to.include(`(${charges.length} items)`);
    expect(countNeedsReview([], charges, [], [], [])).to.equal(charges.length);
  });

  it("heads a category with a real button: name, charges, total and the top three merchants", () => {
    const toggle = toggleOf(blocks(render())[0]);
    expect(toggle.tagName).to.equal("BUTTON");
    expect(toggle.getAttribute("type")).to.equal("button");
    expect(toggle.getAttribute("aria-expanded")).to.equal("true");
    expect(toggle.textContent.replace(/\s+/g, " ")).to.include("Groceries · 7 charges · -$160.00");
    expect(toggle.querySelector(".review-category-merchants").textContent).to.equal("VONS 5 · SMART & FINAL 2");
    const list = blocks(render())[0].querySelector("ul.txn-row-list");
    expect(toggle.getAttribute("aria-controls")).to.equal(list.id);
  });

  it("shows a category's first 5 rows and a Show N more link past that; 5 or fewer show whole", () => {
    const [groceries, shopping] = blocks(render());
    const hidden = [...groceries.querySelectorAll('[data-testid="txn-row"]')].filter((r) => r.hidden);
    expect(hidden).to.have.length(2);
    expect(groceries.querySelector('[data-testid="review-category-more"]').textContent.trim()).to.equal("Show 2 more");
    expect(shopping.querySelector('[data-testid="review-category-more"]')).to.equal(null);
    expect([...shopping.querySelectorAll('[data-testid="txn-row"]')].some((r) => r.hidden)).to.equal(false);
  });

  it("offers Set a budget for a category of 3 or more charges, opening the budget dialog for it", () => {
    const [groceries, shopping, restaurants] = blocks(render());
    const set = shopping.querySelector('[data-testid="review-category-set-budget"]');
    expect(set.textContent.trim()).to.equal("Set a budget for Shopping");
    expect(set.dataset.action).to.equal("review-set-budget");
    expect(set.dataset.category).to.equal("Shopping");
    expect(set.dataset.month).to.equal(month);
    expect(shopping.querySelector(".review-category-note").textContent).to.equal("One budget covers all 3");
    expect(groceries.querySelector('[data-testid="review-category-set-budget"]')).to.not.equal(null);
    expect(restaurants.querySelector('[data-testid="review-category-set-budget"]')).to.equal(null);
  });

  it("puts the parent's budget under Other, naming the subcategories it covers", () => {
    const [groceries, shopping] = blocks(render());
    const item = groceries.querySelector('[role="menu"] [data-testid="review-category-set-parent-budget"]');
    expect(item.getAttribute("role")).to.equal("menuitem");
    expect(item.dataset.category).to.equal("Food");
    expect(item.textContent.replace(/\s+/g, " ")).to.include("Set a budget for Food");
    expect(item.textContent.replace(/\s+/g, " ")).to.include("Covers Groceries, Restaurants");
    expect(shopping.querySelector('[data-testid="review-category-set-parent-budget"]')).to.equal(null);
  });

  it("offers no budget where one already covers the charges, and none for uncategorized", () => {
    const doc = render(charges, { budgetedCategories: ["Food"] });
    const [groceries] = blocks(doc);
    expect(groceries.querySelector('[data-testid="review-category-set-budget"]')).to.equal(null);
    const unc = blocks(render([txn("Uncategorized", "A"), txn("Uncategorized", "B"), txn("", "C")]))[0];
    expect(unc.dataset.category).to.equal("Uncategorized");
    expect(unc.querySelector('[data-testid="review-category-set-budget"]')).to.equal(null);
  });

  it("keeps the shared row: checkbox gutter, pencils and Other menu", () => {
    const row = blocks(render())[1].querySelector('[data-testid="txn-row"]');
    expect(row.querySelector(".transaction-checkbox")).to.not.equal(null);
    expect(row.querySelector('[data-testid="row-other"]')).to.not.equal(null);
    expect(row.querySelector(".btn-find-match")).to.not.equal(null);
  });

  it("reads this month's budgets, paused ones too, so it never offers a second", () => {
    const reconciliation = {
      forecast_items: [
        { forecast_type: "category", category: "Groceries" },
        { forecast_type: "category", category: "Travel", cancelled: true },
        { forecast_type: "transaction", category: "Rent" },
      ],
    };
    expect(budgetedCategoriesOf(reconciliation)).to.deep.equal(["Groceries", "Travel"]);
  });
});
