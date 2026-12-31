/**
 * #388: the single Categories section (docs/CATEGORY_VIEW_SPEC.md) — row anatomy,
 * total row, difference words, status groups and empty state.
 */

const { expect } = require("chai");
const {
  generateCategoryViewSection,
} = require("../../dist/views/reconciliation/sections/CategoryViewSection");

const MONTH = "2026-03";

function category(overrides) {
  return {
    category: "Groceries",
    forecasted_total: 0,
    actual_total: 0,
    variance: 0,
    variance_percent: 0,
    forecast_count: 0,
    transaction_count: 0,
    matched_count: 0,
    open_count: 0,
    open_charge_count: 0,
    depth: 0,
    transactions: [],
    forecasts: [],
    ...overrides,
  };
}

function txn(id, amount, status, extra = {}) {
  return {
    transaction_id: id,
    date: `${MONTH}-0${(id % 9) + 1}`,
    account: "Checking",
    description: `Txn ${id}`,
    amount,
    category: "Groceries",
    is_matched: status === "matched",
    status,
    ...extra,
  };
}

function forecast(id, amount, status, extra = {}) {
  return {
    forecast_id: id,
    category: "Groceries",
    forecasted_amount: amount,
    frequency: "monthly",
    notes: `Plan ${id}`,
    is_matched: status === "matched",
    status,
    ...extra,
  };
}

/** The <tr> for a category, by name. */
function rowFor(html, name) {
  const rows = html.match(/<tr[^>]*data-testid="category-row"[\s\S]*?<\/tr>/g) || [];
  return rows.find((r) => r.includes(`>${name}<`));
}

function cell(rowHtml, testId) {
  const m = rowHtml.match(
    new RegExp(`<td[^>]*data-testid="${testId}"[^>]*>([\\s\\S]*?)</td>`),
  );
  expect(m, testId).to.exist;
  return m;
}

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("CategoryViewSection (#388)", () => {
  it("renders the section root with a re-render URL that keeps account types", () => {
    const html = generateCategoryViewSection(
      [category({ actual_total: -10, transaction_count: 1 })],
      MONTH,
      ["cash", "credit"],
    );
    expect(html).to.include('data-testid="category-view"');
    expect(html).to.include(
      'data-refresh-url="/api/category-view/2026-03?accountTypes=cash&amp;accountTypes=credit"',
    );
  });

  it("shows Spent, Plan, Difference word, Charges and open badge per row", () => {
    const html = generateCategoryViewSection(
      [
        category({
          category_id: 7,
          forecasted_total: -600,
          actual_total: -642,
          transaction_count: 12,
          open_count: 3, open_charge_count: 3,
        }),
      ],
      MONTH,
      ["cash"],
    );
    const row = rowFor(html, "Groceries");
    expect(row).to.include('data-category-id="7"');
    expect(text(cell(row, "category-spent")[1])).to.equal("$642.00");
    expect(text(cell(row, "category-plan")[1])).to.equal("$600.00");
    expect(text(cell(row, "category-difference")[1])).to.include("$42.00 over");
    expect(text(cell(row, "category-charges")[1])).to.equal("12");
    expect(text(cell(row, "category-open")[1])).to.equal("3 open");
  });

  it("names the Expense amount column Went out, not Spent, since Savings categories sit in it (#2706)", () => {
    const html = generateCategoryViewSection([category({ forecasted_total: -600, actual_total: -642, transaction_count: 1 })], MONTH, ["cash"]);
    expect(html).to.match(/<th scope="col" class="amount">Went out<\/th>/);
    expect(html).not.to.match(/<th scope="col" class="amount">Spent<\/th>/);
  });

  it("reads the meter as Went out on every Expense row, Savings included, never Spent (#2738)", () => {
    const html = generateCategoryViewSection([category({ category: "Savings", forecasted_total: -500, actual_total: -200, transaction_count: 1 })], MONTH, ["cash"]);
    expect(html).to.match(/aria-label="Went out 40% of plan"/);
    expect(html).not.to.match(/aria-label="Spent /);
  });

  it("uses the danger style only for over-plan spending", () => {
    const html = generateCategoryViewSection(
      [
        category({ category: "Over", forecasted_total: -100, actual_total: -150, transaction_count: 1 }),
        category({ category: "Under", forecasted_total: -100, actual_total: -82, transaction_count: 1 }),
        category({ category: "Even", forecasted_total: -100, actual_total: -100, transaction_count: 1 }),
        category({ category: "Unplanned", forecasted_total: 0, actual_total: -40, transaction_count: 1 }),
      ],
      MONTH,
      ["cash"],
    );
    const diff = (name) => cell(rowFor(html, name), "category-difference");
    expect(diff("Over")[0]).to.include("is-over");
    expect(text(diff("Under")[1])).to.include("$18.00 under");
    expect(diff("Under")[0]).not.to.include("is-over");
    expect(text(diff("Even")[1])).to.include("on plan");
    expect(text(diff("Unplanned")[1])).to.include("no plan");
    expect(diff("Unplanned")[0]).not.to.include("is-over");
    expect(text(cell(rowFor(html, "Unplanned"), "category-plan")[1])).to.equal("—");
  });

  it("shows ✓ Reviewed when nothing is open, and a $0 spent row with a plan as under", () => {
    const html = generateCategoryViewSection(
      [category({ forecasted_total: -50, actual_total: 0, forecast_count: 1 })],
      MONTH,
      ["cash"],
    );
    const row = rowFor(html, "Groceries");
    expect(text(cell(row, "category-open")[1])).to.equal("✓ Reviewed");
    expect(text(cell(row, "category-spent")[1])).to.equal("$0.00");
    expect(text(cell(row, "category-difference")[1])).to.include("$50.00 under");
  });

  it("sorts rows by spent descending, ties by name, children within their parent", () => {
    const html = generateCategoryViewSection(
      [
        category({ category: "Bravo", actual_total: -20, transaction_count: 1 }),
        category({
          category: "Alpha",
          category_id: 1,
          actual_total: -90,
          transaction_count: 2,
          children: [
            category({ category: "Small", category_id: 2, parent_id: 1, depth: 1, actual_total: -10, transaction_count: 1 }),
            category({ category: "Big", category_id: 3, parent_id: 1, depth: 1, actual_total: -80, transaction_count: 1 }),
          ],
        }),
        category({ category: "Aardvark", actual_total: -20, transaction_count: 1 }),
      ],
      MONTH,
      ["cash"],
    );
    const order = ["Alpha", "Big", "Small", "Aardvark", "Bravo"].map((n) =>
      html.indexOf(`>${n}<`),
    );
    expect(order).to.deep.equal([...order].sort((a, b) => a - b));
    expect(rowFor(html, "Big")).to.match(/data-parent-id="1"/);
    expect(rowFor(html, "Big")).to.match(/\shidden/);
  });

  it("sums the total row across top-level rows", () => {
    const html = generateCategoryViewSection(
      [
        category({ category: "A", forecasted_total: -100, actual_total: -150, transaction_count: 3, open_count: 2, open_charge_count: 2 }),
        category({ category: "B", forecasted_total: -200, actual_total: -100, transaction_count: 4, open_count: 0, open_charge_count: 0 }),
      ],
      MONTH,
      ["cash"],
    );
    const total = html.match(/<tr[^>]*data-testid="category-total"[\s\S]*?<\/tr>/)[0];
    expect(html).to.match(/<tfoot>[\s\S]*data-testid="category-total"/);
    expect(text(cell(total, "category-spent")[1])).to.equal("$250.00");
    expect(text(cell(total, "category-plan")[1])).to.equal("$300.00");
    expect(text(cell(total, "category-difference")[1])).to.include("$50.00 under");
    expect(text(cell(total, "category-charges")[1])).to.equal("7");
    expect(text(cell(total, "category-open")[1])).to.equal("2 open");
  });

  it("expands with a keyboard-operable button, never an inline handler on the row", () => {
    const html = generateCategoryViewSection(
      [
        category({ category_id: 7, actual_total: -10, transaction_count: 1, open_count: 1, open_charge_count: 1, transactions: [txn(1, -10, "open")] }),
        category({ category: "Budget only", category_id: 8, forecasted_total: -100, forecast_count: 1, forecasts: [forecast(9, -100, "covered", { forecast_type: "category" })] }),
      ],
      MONTH,
      ["cash"],
    );
    const row = rowFor(html, "Groceries");
    expect(row).to.match(
      /<button type="button"[^>]*data-testid="category-toggle"[^>]*aria-expanded="false"/,
    );
    expect(row).to.include('data-action="toggle-category"');
    expect(row).not.to.match(/\son[a-z]+=/);
    expect(rowFor(html, "Budget only")).not.to.include('data-testid="category-toggle"');
  });

  it("lists own items grouped Open, Matched, In budget, Reviewed, each by absolute amount", () => {
    const html = generateCategoryViewSection(
      [
        category({
          category_id: 7,
          actual_total: -500,
          forecasted_total: -400,
          transaction_count: 6,
          open_count: 3, open_charge_count: 3,
          transactions: [
            txn(1, -5, "open"),
            txn(2, -50, "open"),
            txn(3, -100, "matched", { match_id: 31, forecast_id: 41, forecasted_amount: -90, match_type: "suggested" }),
            txn(4, -60, "covered"),
            txn(5, -70, "reviewed"),
          ],
          forecasts: [
            forecast(41, -90, "matched", { match_id: 31, transaction_id: 3 }),
            forecast(42, -20, "open"),
            forecast(43, -300, "covered", { forecast_type: "category" }),
          ],
        }),
      ],
      MONTH,
      ["cash"],
    );
    const detail = html.match(
      /<tr[^>]*data-testid="category-detail"[^>]*data-category-id="7"[\s\S]*?<\/tr>/,
    )[0];
    const items = [...detail.matchAll(/data-testid="category-item" data-status="(\w+)"[^>]*data-item="([^"]+)"/g)].map(
      (m) => `${m[1]}:${m[2]}`,
    );
    expect(items).to.deep.equal([
      "open:t2",
      "open:f42",
      "open:t1",
      "matched:t3",
      "covered:t4",
      "reviewed:t5",
    ]);
    expect(text(detail)).to.include("No plan");
    expect(text(detail)).to.include("Missed");
    expect(text(detail)).to.include("Auto-matched");
    expect(text(detail)).to.include("plan $90.00");
    expect(text(detail)).to.include("In budget");
    expect(text(detail)).to.include("Reviewed");
    // Reused ManualMatchControls + existing unmatch / create-forecast actions.
    expect(detail).to.include('id="match-display-t-1"');
    expect(detail).to.include('id="match-display-f-42"');
    expect(detail).to.include('data-action="remove-match" data-match-id="31"');
    expect(detail).to.include('data-testid="create-forecast-from-match"');
    expect(detail).to.include('data-action="category-mark-reviewed"');
  });

  it("shows the empty-month copy with an Import action", () => {
    const html = generateCategoryViewSection([], MONTH, ["cash"]);
    const empty = html.match(/<div[^>]*data-testid="category-empty"[\s\S]*?<\/div>/)[0];
    expect(text(empty)).to.include(
      "No spending or plans for March 2026 yet. Import transactions to see categories.",
    );
    expect(empty).to.match(/class="btn btn-primary"[^>]*>\s*Import/);
  });

  it("escapes category names and item descriptions", () => {
    const html = generateCategoryViewSection(
      [
        category({
          category: "<b>x</b>",
          actual_total: -1,
          transaction_count: 1,
          open_count: 1, open_charge_count: 1,
          transactions: [txn(1, -1, "open", { description: "<img src=x>" })],
        }),
      ],
      MONTH,
      ["cash"],
    );
    expect(html).not.to.include("<b>x</b>");
    expect(html).not.to.include("<img src=x>");
  });

  it("a missed occurrence delayed in matches under its own occurrence month (#447)", () => {
    const html = generateCategoryViewSection(
      [
        category({
          forecast_count: 2,
          open_count: 2, open_charge_count: 2,
          forecasts: [
            forecast(5, -100, "open"),
            forecast(5, -100, "open", { delayed_from: "2026-02", occurrence_month: "2026-02" }),
          ],
        }),
      ],
      MONTH,
      ["cash"],
    );
    const items = html.match(/<li class="category-item"[\s\S]*?<\/li>/g);
    const delayed = items.find((item) => item.includes('data-occurrence-month="2026-02"'));

    expect(items).to.have.length(2);
    expect(delayed).to.include("delayed from Feb 2026");
    expect(delayed).to.include('data-item="f5-2026-02"');
    expect(items.filter((item) => item.includes("data-occurrence-month"))).to.have.length(1);
  });

  it("a missed occurrence delayed in is reviewed as its own occurrence (#1004)", () => {
    const html = generateCategoryViewSection(
      [
        category({
          forecast_count: 2,
          open_count: 2, open_charge_count: 2,
          forecasts: [
            forecast(5, -100, "open"),
            forecast(5, -100, "open", { delayed_from: "2026-02", occurrence_month: "2026-02" }),
          ],
        }),
      ],
      MONTH,
      ["cash"],
    );
    const reviewButtons = html.match(/<button[^>]*data-action="category-mark-reviewed"[^>]*>/g);

    expect(reviewButtons).to.have.length(2);
    expect(reviewButtons.filter((b) => b.includes('data-occurrence-month="2026-02"'))).to.have.length(1);
  });

  it("names plan items in the open badge so it never counts past what it names (#1411)", () => {
    const html = generateCategoryViewSection(
      [
        category({
          transaction_count: 1,
          open_count: 2,
          open_charge_count: 1,
          transactions: [txn(1, -300, "open")],
          forecasts: [forecast(2, -300, "open")],
        }),
      ],
      MONTH,
      ["cash"],
    );
    const row = rowFor(html, "Groceries");
    expect(text(cell(row, "category-open")[1])).to.equal("1 charge · 1 plan item open");
    expect(row).to.include("1 charge · 1 open · 1 plan item open");
  });

  it("says plan items alone when only plan items are open (#1411)", () => {
    const html = generateCategoryViewSection(
      [category({ open_count: 2, open_charge_count: 0, forecasts: [forecast(2, -300, "open"), forecast(3, -50, "open")] })],
      MONTH,
      ["cash"],
    );
    expect(text(cell(rowFor(html, "Groceries"), "category-open")[1])).to.equal("2 plan items open");
  });
});
