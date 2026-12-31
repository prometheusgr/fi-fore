/**
 * #1091: the Categories section shows which categories carry a budget, a
 * Set plan link on unplanned spending, and a Budget line in expanded detail.
 */

const { expect } = require("chai");
const {
  generateCategoryViewSection,
} = require("../../dist/views/reconciliation/sections/CategoryViewSection");

const MONTH = "2026-03";

function category(overrides) {
  return {
    category: "Groceries",
    category_id: 5,
    forecasted_total: 0,
    actual_total: 0,
    variance: 0,
    variance_percent: 0,
    forecast_count: 0,
    transaction_count: 0,
    matched_count: 0,
    open_count: 0, open_charge_count: 0,
    depth: 0,
    transactions: [],
    forecasts: [],
    ...overrides,
  };
}

function budget(overrides) {
  return { forecast_id: 7, amount: -600, frequency: "monthly", cancelled: false, ...overrides };
}

const budgeted = (budgetOverrides, overrides) =>
  category({
    forecasted_total: budgetOverrides && (budgetOverrides.cancelled || budgetOverrides.delayed_to) ? 0 : -600,
    actual_total: -80,
    transaction_count: 1,
    forecast_count: 1,
    budget: budget(budgetOverrides),
    ...overrides,
  });

const render = (cats) => generateCategoryViewSection(cats, MONTH, [], { today: "2026-03-16" });

function rowFor(html, name) {
  const rows = html.match(/<tr[^>]*data-testid="category-row"[\s\S]*?<\/tr>/g) || [];
  return rows.find((r) => r.includes(`>${name}<`));
}

function planCell(rowHtml) {
  const m = rowHtml.match(/<td[^>]*data-testid="category-plan"[^>]*>([\s\S]*?)<\/td>/);
  expect(m, "category-plan").to.exist;
  return m[1];
}

function budgetLine(html) {
  const m = html.match(/<div[^>]*data-testid="category-budget-line"[^>]*>([\s\S]*?)<\/div>/);
  return m && m[0];
}

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("CategoryViewSection - category budget (#1091)", () => {
  describe("Plan cell marker", () => {
    it("marks an active budget with ◆ and a tooltip naming the amount", () => {
      const plan = planCell(rowFor(render([budgeted()]), "Groceries"));
      expect(plan).to.include('data-testid="category-budget-marker"');
      expect(plan).to.include('title="Category budget: $600.00/mo"');
      expect(text(plan)).to.equal("◆ $600.00");
    });

    it("names the budget's own frequency in the tooltip", () => {
      const plan = planCell(rowFor(render([budgeted({ frequency: "yearly" })]), "Groceries"));
      expect(plan).to.include('title="Category budget: $600.00/yr"');
    });

    for (const [state, overrides] of [
      ["delayed", { delayed_to: "2026-05" }],
      ["cancelled", { cancelled: true }],
    ]) {
      it(`omits the marker for a ${state} budget`, () => {
        const plan = planCell(rowFor(render([budgeted(overrides)]), "Groceries"));
        expect(plan).to.not.include("category-budget-marker");
      });
    }

    it("has no marker for a row without a budget", () => {
      const html = render([category({ forecasted_total: -100, actual_total: -80, transaction_count: 1 })]);
      expect(planCell(rowFor(html, "Groceries"))).to.not.include("category-budget-marker");
    });
  });

  describe("Set plan link", () => {
    it("replaces the dash when spending has no plan", () => {
      const plan = planCell(rowFor(render([category({ actual_total: -80, transaction_count: 1 })]), "Groceries"));
      expect(plan).to.include('data-testid="category-set-plan"');
      expect(plan).to.include('data-action="set-category-budget"');
      expect(text(plan)).to.equal("Set plan");
    });

    it("is absent when there is a plan, even one without a budget", () => {
      const html = render([category({ forecasted_total: -100, actual_total: -80, transaction_count: 1 })]);
      expect(planCell(rowFor(html, "Groceries"))).to.not.include("category-set-plan");
    });

    it("is absent when a plan rounds to zero but nothing was spent", () => {
      const html = render([category({ forecasted_total: -0.001, actual_total: 0, forecast_count: 1 })]);
      expect(planCell(rowFor(html, "Groceries"))).to.not.include("category-set-plan");
    });

    it("treats a plan that rounds to zero as no plan", () => {
      const html = render([category({ forecasted_total: -0.004, actual_total: -80, transaction_count: 1 })]);
      expect(planCell(rowFor(html, "Groceries"))).to.include("category-set-plan");
    });

    it("is absent on the total row and on rows outside the category tree", () => {
      const other = category({
        category: "Other Categories",
        category_id: undefined,
        actual_total: -80,
        transaction_count: 1,
      });
      const html = render([other]);
      expect(html).to.not.include("category-set-plan");
    });

    it("folds into the phone summary line", () => {
      const row = rowFor(render([category({ actual_total: -80, transaction_count: 1 })]), "Groceries");
      const summary = row.match(/<div class="category-row-summary">([\s\S]*?)<\/div>/)[1];
      expect(text(summary)).to.equal("no plan · 1 charge · ✓ Reviewed · Set plan");
    });
  });

  it("adds 'budget' to the phone summary line only for an active budget", () => {
    const summaryOf = (html) =>
      text(rowFor(html, "Groceries").match(/<div class="category-row-summary">([\s\S]*?)<\/div>/)[1]);
    expect(summaryOf(render([budgeted()]))).to.equal(
      "of $600.00 plan · $520.00 under · $230 under pace · 1 charge · ✓ Reviewed · budget",
    );
    expect(summaryOf(render([budgeted({ cancelled: true })]))).to.not.include("budget");
  });

  describe("Budget line in expanded detail", () => {
    it("shows the amount with Edit and Remove for an active budget", () => {
      const line = budgetLine(render([budgeted()]));
      expect(text(line)).to.equal("Budget: $600.00/mo Edit Remove");
      expect(line).to.include('data-testid="category-budget-edit"');
      expect(line).to.include('data-action="edit-category-budget"');
      expect(line).to.include('data-testid="category-budget-remove"');
      expect(line).to.include('data-action="remove-category-budget"');
      expect(line).to.include('data-forecast-id="7"');
    });

    it("shows a delayed budget's month and Edit only", () => {
      const line = budgetLine(render([budgeted({ delayed_to: "2026-05" })]));
      expect(text(line)).to.equal("Budget: $600.00/mo · delayed to May 2026 Edit");
      expect(line).to.not.include("remove-category-budget");
    });

    it("shows a cancelled budget as cancelled with Edit only", () => {
      const line = budgetLine(render([budgeted({ cancelled: true })]));
      expect(text(line)).to.equal("Budget: cancelled Edit");
      expect(line).to.not.include("remove-category-budget");
    });

    it("offers + Set a budget when there is none, even beside transaction plans", () => {
      const html = render([
        category({ forecasted_total: -100, actual_total: -80, transaction_count: 1, transactions: [
          { transaction_id: 1, date: `${MONTH}-02`, account: "Checking", description: "Shop", amount: -80, category: "Groceries", is_matched: false, status: "open" },
        ] }),
      ]);
      const line = budgetLine(html);
      expect(text(line)).to.equal("+ Set a budget for Groceries");
      expect(line).to.include('data-testid="category-set-budget"');
      expect(line).to.include('data-action="set-category-budget"');
    });

    it("comes before the notes editor and stays hidden until the row expands", () => {
      const html = render([budgeted()]);
      const budgetRow = html.indexOf("category-budget-row");
      expect(budgetRow).to.be.greaterThan(-1);
      expect(budgetRow).to.be.lessThan(html.indexOf("category-notes-row"));
      expect(html).to.match(/<tr class="category-budget-row" data-parent-id="5" hidden>/);
    });

    it("makes a budget-only row expandable so the line is reachable", () => {
      const html = render([budgeted(undefined, { actual_total: 0, transaction_count: 0 })]);
      expect(rowFor(html, "Groceries")).to.include('data-testid="category-toggle"');
      expect(budgetLine(html)).to.exist;
    });

    it("leaves a budget-only row outside the category tree without an empty toggle", () => {
      const html = render([budgeted(undefined, { category_id: undefined, actual_total: 0, transaction_count: 0 })]);
      expect(rowFor(html, "Groceries")).to.not.include('data-testid="category-toggle"');
      expect(budgetLine(html)).to.equal(null);
    });

    it("escapes the category name", () => {
      const html = render([category({ category: "<b>Food</b>", actual_total: -5, transaction_count: 1, transactions: [
        { transaction_id: 1, date: `${MONTH}-02`, account: "Checking", description: "Shop", amount: -5, category: "<b>Food</b>", is_matched: false, status: "open" },
      ] })]);
      expect(budgetLine(html)).to.include("&lt;b&gt;Food&lt;/b&gt;");
      expect(budgetLine(html)).to.not.include("<b>Food</b>");
    });
  });

  describe("A parent's own budget beside subcategory budgets (#2556)", () => {
    const nested = () =>
      budgeted(
        { amount: -400, held_elsewhere: ["Groceries"] },
        {
          category: "Food",
          category_id: 4,
          forecasted_total: -1000,
          children: [budgeted(undefined, { depth: 1 })],
        },
      );

    it("names it <Parent>, other and says which subcategory keeps its own", () => {
      const line = budgetLine(render([nested()]));
      expect(text(line)).to.equal("Food, other: $400.00/mo · Groceries has its own budget Edit Remove");
      expect(line).to.include('title="Edit the Food, other budget"');
    });

    it("names it in the Plan cell marker, beside the row's added-up plan", () => {
      const plan = planCell(rowFor(render([nested()]), "Food"));
      expect(plan).to.include('title="Category budget: Food, other $400.00/mo"');
      expect(text(plan)).to.equal("◆ $1,000.00");
    });

    it("keeps the plain name when no subcategory has a budget", () => {
      expect(text(budgetLine(render([budgeted()])))).to.equal("Budget: $600.00/mo Edit Remove");
    });
  });

  it("renders every budget control as a button the Days controller opens in place (#1093)", () => {
    const html = render([
      budgeted(),
      category({ category: "Fuel", category_id: 9, actual_total: -20, transaction_count: 1 }),
    ]);
    const controls = html.match(/<[a-z]+[^>]*data-action="(?:set|edit|remove)-category-budget"[^>]*>/g);
    expect(controls).to.have.length.greaterThan(3);
    for (const control of controls) {
      expect(control).to.match(/^<button type="button"/);
      expect(control).to.not.match(/\shref=|hx-get=/);
      expect(control).to.match(/data-category="[^"]+"/);
      expect(control).to.match(/data-category-id="\d+"/);
    }
  });

  it("has no inline handlers on the new controls", () => {
    const html = render([budgeted(), category({ category: "Fuel", category_id: 9, actual_total: -20, transaction_count: 1 })]);
    expect(html).to.not.match(/\son[a-z]+=/);
  });
});

describe("CategoryViewSection - pace (#1092)", () => {
  const { pinTimezone } = require("../helpers/pinTimezone");
  pinTimezone("Pacific/Auckland");

  // 16 of 31 days: 52% through; $414 of $600 is 69% spent
  const renderOn = (cats, today = "2026-03-16") =>
    generateCategoryViewSection(cats, MONTH, [], { today });
  const pacedRow = (overrides) =>
    rowFor(renderOn([budgeted(undefined, { actual_total: -414, ...overrides })]), "Groceries");
  const diffCell = (rowHtml) =>
    rowHtml.match(/<td[^>]*data-testid="category-difference"[^>]*>([\s\S]*?)<\/td>/)[1];

  it("words the spend against the month", () => {
    expect(text(diffCell(pacedRow()))).to.include("69% went out · 52% through month");
  });

  it("adds ahead-of-pace words in whole dollars", () => {
    expect(text(diffCell(pacedRow()))).to.include("$104 ahead of pace");
  });

  it("says on pace and under pace", () => {
    expect(text(diffCell(pacedRow({ actual_total: -310 })))).to.include("on pace");
    expect(text(diffCell(pacedRow({ actual_total: -100 })))).to.include("$210 under pace");
  });

  it("draws a today tick whose aria-label carries the numbers", () => {
    const cell = diffCell(pacedRow());
    expect(cell).to.include('data-testid="category-pace-tick"');
    expect(cell).to.match(/aria-label="[^"]*69% of plan went out[^"]*52% through the month[^"]*ahead of pace/);
  });

  it("shows no pace for past or future months", () => {
    for (const today of ["2026-04-10", "2026-02-10"]) {
      const cell = diffCell(rowFor(renderOn([budgeted(undefined, { actual_total: -414 })], today), "Groceries"));
      expect(cell).to.not.include("pace");
      expect(cell).to.not.include("through month");
    }
  });

  it("shows no pace on rows without an active budget", () => {
    const noBudget = category({ forecasted_total: -600, actual_total: -414, transaction_count: 1 });
    expect(diffCell(rowFor(renderOn([noBudget]), "Groceries"))).to.not.include("pace");
    const paused = budgeted({ delayed_to: "2026-05" }, { actual_total: -414 });
    expect(diffCell(rowFor(renderOn([paused]), "Groceries"))).to.not.include("pace");
  });
});

describe("CategoryViewSection - closed months (#1094)", () => {
  const renderOn = (cats, today) => generateCategoryViewSection(cats, MONTH, [], { today });
  const diffText = (rowHtml) =>
    rowHtml.match(/<span class="category-difference-text">([\s\S]*?)<\/span>/)[1];

  it("reads the final variance as Closed under on a past month's budget row", () => {
    const row = rowFor(renderOn([budgeted(undefined, { actual_total: -562 })], "2026-04-10"), "Groceries");
    expect(diffText(row)).to.equal("Closed $38.00 under");
    expect(text(row)).to.include("Closed $38.00 under");
  });

  it("reads Closed over when the budget overspent", () => {
    const row = rowFor(renderOn([budgeted(undefined, { actual_total: -622 })], "2026-04-10"), "Groceries");
    expect(diffText(row)).to.equal("Closed $22.00 over");
  });

  it("reads Closed on plan when spent equals plan", () => {
    const row = rowFor(renderOn([budgeted(undefined, { actual_total: -600 })], "2026-04-10"), "Groceries");
    expect(diffText(row)).to.equal("Closed on plan");
  });

  it("keeps the plain wording in the current month", () => {
    const row = rowFor(renderOn([budgeted(undefined, { actual_total: -562 })], "2026-03-16"), "Groceries");
    expect(diffText(row)).to.equal("$38.00 under");
    expect(text(row)).to.not.include("Closed");
  });

  it("keeps the plain wording for a future month", () => {
    const row = rowFor(renderOn([budgeted(undefined, { actual_total: -562 })], "2026-02-10"), "Groceries");
    expect(text(row)).to.not.include("Closed");
  });

  it("keeps the plain wording on past rows without an active budget", () => {
    const noBudget = category({ forecasted_total: -600, actual_total: -562, transaction_count: 1 });
    expect(text(rowFor(renderOn([noBudget], "2026-04-10"), "Groceries"))).to.not.include("Closed");
  });
});
