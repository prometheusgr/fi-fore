/**
 * #1093: the compact set/edit budget modal on Days.
 */

const { expect } = require("chai");
const {
  generateCategoryBudgetModal,
} = require("../../dist/views/reconciliation/components/CategoryBudgetModal");

const MONTH = "2026-03";

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const field = (html, testId) => html.match(new RegExp(`<[a-z]+[^>]*data-testid="${testId}"[^>]*>`))[0];

function render(overrides) {
  return generateCategoryBudgetModal({
    month: MONTH,
    category: "Groceries",
    amount: 412.5,
    frequency: "monthly",
    seedSource: "this-month",
    ...overrides,
  });
}

describe("generateCategoryBudgetModal (#1093)", () => {
  it("is a shared createModal dialog with the budget test ids", () => {
    const html = render();
    expect(html).to.match(/<div id="category-budget-modal" class="modal [^"]*"[^>]*data-testid="category-budget-modal"/);
    expect(html).to.include('class="modal-content"');
    for (const id of ["category-budget-amount", "category-budget-frequency", "category-budget-notes", "category-budget-save"]) {
      expect(html, id).to.include(`data-testid="${id}"`);
    }
  });

  it("locks the category as a label, not a picker, and says when it starts", () => {
    const html = render();
    expect(text(html.match(/data-testid="category-budget-category"[^>]*>[\s\S]*?<\/p>/)[0])).to.include(
      "Groceries",
    );
    expect(html).to.not.match(/<select[^>]*name="category"/);
    expect(html).to.include('name="category" value="Groceries"');
    expect(text(html)).to.include("Starts March 2026");
  });

  it("seeds the amount and names where the seed came from", () => {
    expect(field(render(), "category-budget-amount")).to.include('value="412.50"');
    expect(text(render())).to.include("This month's spending so far");
    expect(text(render({ amount: 300, seedSource: "average" }))).to.include(
      "Average of the last 3 months",
    );
  });

  it("leaves the amount empty with a placeholder and helper when there is no spending", () => {
    const html = render({ amount: null, seedSource: "none" });
    const amount = field(html, "category-budget-amount");
    expect(amount).to.include('value=""');
    expect(amount).to.include('placeholder="0.00"');
    expect(text(html)).to.include("No spending yet — enter an amount");
  });

  it("defaults to monthly and offers quarterly and yearly", () => {
    const html = render();
    const select = html.match(/<select[^>]*data-testid="category-budget-frequency"[\s\S]*?<\/select>/)[0];
    expect(select).to.match(/<option value="monthly" selected>/);
    expect(select).to.include('value="quarterly"');
    expect(select).to.include('value="yearly"');
  });

  it("titles a new budget Set and saves with Set budget", () => {
    const html = render();
    expect(text(html)).to.include("Set a budget for Groceries");
    expect(html).to.match(/data-testid="category-budget-save"[^>]*>Set budget</);
    expect(html).to.not.include("data-forecast-id");
  });

  it("pre-fills an edit with the budget's amount, frequency and notes", () => {
    const html = render({
      forecastId: 7,
      amount: 600,
      frequency: "quarterly",
      notes: "Family of <4>",
      seedSource: undefined,
      startMonth: "2026-01",
    });
    expect(text(html)).to.include("Edit the Groceries budget");
    expect(html).to.include('data-forecast-id="7"');
    expect(field(html, "category-budget-amount")).to.include('value="600.00"');
    expect(html).to.match(/<option value="quarterly" selected>/);
    expect(field(html, "category-budget-notes")).to.include('value="Family of &lt;4&gt;"');
    expect(text(html)).to.include("Starts January 2026");
    expect(html).to.match(/data-testid="category-budget-save"[^>]*>Save</);
    expect(text(html)).to.not.include("spending so far");
  });

  it("submits through the form and closes through the controller, with no inline handlers", () => {
    const html = render();
    expect(html).to.match(/<form id="category-budget-form"[^>]*data-action="submit-category-budget"/);
    expect(field(html, "category-budget-save")).to.match(/type="submit"[^>]*form="category-budget-form"/);
    expect(html).to.include('data-action="close-category-budget"');
    expect(html).to.not.include("data-modal-close");
    expect(html).to.not.match(/\son[a-z]+=/);
  });

  it("has a slot for the save error inside the modal", () => {
    expect(render()).to.include('data-testid="category-budget-error"');
  });

  it("escapes the category name", () => {
    const html = render({ category: "<b>Food</b>" });
    expect(html).to.include("&lt;b&gt;Food&lt;/b&gt;");
    expect(html).to.not.include("<b>Food</b>");
  });

  describe("beside other budgets (#2556)", () => {
    const parentBudget = (overrides) =>
      render({
        category: "Food",
        amount: 50,
        seedSource: "this-month",
        nesting: { heldElsewhere: ["Groceries"], covers: ["Dining", "Food itself"] },
        ...overrides,
      });

    it("names a parent's own budget <Parent>, other and says what it covers", () => {
      const html = parentBudget();
      expect(text(html.match(/data-testid="category-budget-category"[^>]*>[\s\S]*?<\/p>/)[0])).to.include("Food, other");
      expect(text(html.match(/<p[^>]*data-testid="category-budget-covers"[^>]*>[\s\S]*?<\/p>/)[0])).to.equal(
        "Covers Food charges no other budget holds: Dining and Food itself. Groceries keeps its own budget.",
      );
    });

    it("says the suggested amount leaves the subcategory budgets out", () => {
      expect(text(parentBudget())).to.include("This month's spending so far, leaving Groceries out");
      expect(text(parentBudget({ seedSource: "average" }))).to.include("Average of the last 3 months, leaving Groceries out");
    });

    it("says nothing about coverage without subcategory budgets", () => {
      const html = render({ nesting: { heldElsewhere: [], covers: ["Groceries itself"] } });
      expect(html).to.not.include('data-testid="category-budget-covers"');
      expect(text(html)).to.not.include(", other");
    });

    it("offers to keep the parent's own budget or lower it by the new amount, keep chosen", () => {
      const html = render({
        category: "Dining",
        parent: { category: "Food", amount: 400, frequency: "monthly" },
      });
      const choice = html.match(/<fieldset[^>]*data-testid="category-budget-parent"[\s\S]*?<\/fieldset>/)[0];
      expect(text(choice)).to.equal("Food, other Keep it at $400.00/mo Lower it by Dining's amount");
      expect(choice).to.match(/<input type="radio" name="parent_budget" value="keep" checked/);
      expect(choice).to.match(/<input type="radio" name="parent_budget" value="lower"/);
    });

    it("has no parent choice without a parent budget", () => {
      expect(render()).to.not.include("category-budget-parent");
    });
  });
});
