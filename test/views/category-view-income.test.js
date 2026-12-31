/**
 * #1354: the Categories section on Days shows forecasted income in its own Income group.
 */

const { expect } = require("chai");
const {
  generateCategoryViewSection,
} = require("../../dist/views/reconciliation/sections/CategoryViewSection");

const MONTH = "2026-03";
const TODAY = "2026-03-15";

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
    open_count: 0, open_charge_count: 0,
    depth: 0,
    transactions: [],
    forecasts: [],
    ...overrides,
  };
}

function forecast(id, amount, status, extra = {}) {
  return {
    forecast_id: id,
    category: "Salary",
    forecasted_amount: amount,
    frequency: "monthly",
    notes: `Plan ${id}`,
    is_matched: status === "matched",
    status,
    ...extra,
  };
}

const groceries = category({
  category_id: 9,
  forecasted_total: -600,
  actual_total: -642,
  transaction_count: 12,
  open_count: 3, open_charge_count: 3,
});

const salary = category({
  category: "Salary",
  category_id: 2,
  forecasted_total: 3000,
  actual_total: 2800,
  transaction_count: 1,
  forecast_count: 1,
  open_count: 0, open_charge_count: 0,
});

const rental = category({
  category: "Rental",
  category_id: 3,
  forecasted_total: 800,
  actual_total: 0,
  forecast_count: 1,
  open_count: 1, open_charge_count: 1,
  forecasts: [forecast(21, 800, "open", { category: "Rental", notes: "Tenant" })],
});

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function incomeGroup(html) {
  const m = html.match(/<table[^>]*data-testid="category-income"[\s\S]*?<\/table>/);
  expect(m, "income table").to.exist;
  return m[0];
}

function spendTable(html) {
  const m = html.match(/<table class="data-table category-view-table">[\s\S]*?<\/table>/);
  expect(m, "spend table").to.exist;
  return m[0];
}

function rowFor(html, name) {
  const rows = html.match(/<tr[^>]*data-testid="category-row"[\s\S]*?<\/tr>/g) || [];
  return rows.find((r) => r.includes(`>${name}<`));
}

function cell(rowHtml, testId) {
  const m = rowHtml.match(new RegExp(`<t[dh][^>]*data-testid="${testId}"[^>]*>([\\s\\S]*?)</t[dh]>`));
  expect(m, testId).to.exist;
  return m;
}

const render = (income) => generateCategoryViewSection([groceries], MONTH, ["cash"], { today: TODAY, income });

describe("CategoryViewSection income group (#1354)", () => {
  it("renders income in a separate Income group, not in the spending rows", () => {
    const html = render([salary, rental]);
    const group = incomeGroup(html);
    expect(group).to.match(/<caption[^>]*>Income<\/caption>/);
    expect(rowFor(group, "Salary")).to.exist;
    expect(rowFor(group, "Rental")).to.exist;
    expect(rowFor(group, "Groceries")).to.equal(undefined);
    expect(rowFor(spendTable(html), "Salary")).to.equal(undefined);
  });

  it("shows what arrived as a positive amount against plan", () => {
    const row = rowFor(incomeGroup(render([salary])), "Salary");
    expect(text(cell(row, "category-spent")[1])).to.equal("$2,800.00");
    expect(text(cell(row, "category-plan")[1])).to.equal("$3,000.00");
  });

  it("reads less arriving than planned as a shortfall, never as under budget", () => {
    const diff = cell(rowFor(incomeGroup(render([salary])), "Salary"), "category-difference");
    expect(text(diff[1])).to.include("$200.00 short");
    expect(text(diff[1])).not.to.include("under");
    expect(diff[0]).not.to.include("is-over");
  });

  it("reads more arriving than planned as extra, without a danger style", () => {
    const bonus = category({ ...salary, actual_total: 3100 });
    const diff = cell(rowFor(incomeGroup(render([bonus])), "Salary"), "category-difference");
    expect(text(diff[1])).to.include("$100.00 extra");
    expect(text(diff[1])).not.to.include("over");
    expect(diff[0]).not.to.include("is-over");
  });

  it("labels its columns Arrived and Deposits, and its phone line in deposits", () => {
    const group = incomeGroup(render([salary]));
    expect(text(group)).to.include("Arrived");
    expect(text(group)).to.include("Deposits");
    expect(text(rowFor(group, "Salary"))).to.include("of $3,000.00 plan · $200.00 short · 1 deposit");
  });

  it("carries the open badge and the expandable lines of a spend row", () => {
    const row = rowFor(incomeGroup(render([rental])), "Rental");
    expect(text(cell(row, "category-open")[1])).to.equal("1 open");
    expect(row).to.include('data-testid="category-toggle"');
    const detail = incomeGroup(render([rental])).match(
      /<tr[^>]*data-testid="category-detail"[^>]*data-category-id="3"[\s\S]*?<\/tr>/,
    );
    expect(detail, "detail row").to.exist;
    expect(text(detail[0])).to.include("Tenant");
    expect(text(detail[0])).to.include("$800.00");
    expect(detail[0]).not.to.include("-$800.00");
    expect(detail[0]).to.include('data-action="category-mark-reviewed"');
  });

  it("keeps the category picker on an open income line", () => {
    const group = incomeGroup(render([rental]));
    expect(group).to.include('data-testid="forecast-category-button" data-forecast-id="21"');
  });

  it("offers no budget on an income category", () => {
    const unplanned = category({ category: "Bonus", category_id: 4, actual_total: 500, transaction_count: 1 });
    const group = incomeGroup(render([unplanned, rental]));
    expect(group).not.to.include("category-set-plan");
    expect(group).not.to.include("category-budget-line");
    expect(group).not.to.include("Set a budget");
  });

  it("totals the income group with its own open badge", () => {
    const total = incomeGroup(render([salary, rental])).match(
      /<tr[^>]*data-testid="category-income-total"[\s\S]*?<\/tr>/,
    );
    expect(total, "income total").to.exist;
    expect(text(cell(total[0], "category-spent")[1])).to.equal("$2,800.00");
    expect(text(cell(total[0], "category-plan")[1])).to.equal("$3,800.00");
    expect(text(cell(total[0], "category-open")[1])).to.equal("1 open");
  });

  it("leaves the spending total unchanged", () => {
    const without = spendTable(render([]));
    const withIncome = spendTable(render([salary, rental]));
    expect(withIncome).to.equal(without);
  });

  it("names income in the section subtitle only when the group shows", () => {
    expect(render([salary])).to.include("Spending and income against plan this month.");
    expect(render([])).to.include("Spent against plan this month.");
    const incomeOnly = generateCategoryViewSection([], MONTH, ["cash"], { today: TODAY, income: [salary] });
    expect(incomeOnly).to.include("Income against plan this month.");
  });

  it("renders no Income group when there is no income", () => {
    expect(render([])).not.to.include('data-testid="category-income"');
    expect(generateCategoryViewSection([groceries], MONTH, ["cash"], { today: TODAY })).not.to.include(
      'data-testid="category-income"',
    );
  });

  it("shows the Income group instead of the empty state when only income is planned", () => {
    const html = generateCategoryViewSection([], MONTH, ["cash"], { today: TODAY, income: [rental] });
    expect(html).not.to.include('data-testid="category-empty"');
    expect(rowFor(incomeGroup(html), "Rental")).to.exist;
  });
});

describe("CategoryViewSection open income note (#1419)", () => {
  const openSalary = category({ ...salary, open_count: 2, open_charge_count: 0 });
  const openBonus = category({ category: "Bonus", category_id: 3, forecasted_total: 500, open_count: 2, open_charge_count: 1 });

  it("counts open income plan items in the section header and links to the Income group", () => {
    const html = render([openSalary, openBonus]);
    const note = html.match(/<a[^>]*data-testid="category-income-open"[^>]*>([^<]*)<\/a>/);

    expect(note, "note").to.exist;
    expect(note[1]).to.equal("3 income open");
    expect(note[0]).to.include('href="#category-income-group"');
    expect(html).to.include('id="category-income-group"');
  });

  it("says nothing when no income plan item is open", () => {
    expect(render([salary])).not.to.include('data-testid="category-income-open"');
    expect(render([])).not.to.include('data-testid="category-income-open"');
  });

  it("leaves the spending Total counting spending only", () => {
    const total = render([openSalary]).match(/<tr[^>]*data-testid="category-total"[\s\S]*?<\/tr>/)[0];
    expect(total).not.to.include("income");
    expect(total).to.equal(render([]).match(/<tr[^>]*data-testid="category-total"[\s\S]*?<\/tr>/)[0]);
  });
});

describe("CategoryViewSection income deposits not yet due (#2314)", () => {
  const paid = forecast(31, 1500, "matched", { actual_amount: 1500 });
  const comingUp = (extra = {}) => forecast(32, 1500, "open", { not_yet_due: true, ...extra });
  const paycheck = (forecasts, overrides = {}) =>
    category({
      category: "Salary",
      category_id: 2,
      forecasted_total: 3000,
      actual_total: 1500,
      forecast_count: 2,
      matched_count: 1,
      open_count: 1,
      forecasts,
      ...overrides,
    });
  const diffText = (cat) => text(cell(rowFor(incomeGroup(render([cat])), "Salary"), "category-difference")[1]);

  it("reads deposits arrived, not short, while the unmatched one is not yet due", () => {
    const diff = cell(rowFor(incomeGroup(render([paycheck([paid, comingUp()])])), "Salary"), "category-difference");
    expect(text(diff[1])).to.include("1 of 2 deposits arrived");
    expect(text(diff[1])).not.to.include("short");
    expect(diff[0]).not.to.include("is-over");
  });

  it("reads the same on the phone line and the total row", () => {
    const html = incomeGroup(render([paycheck([paid, comingUp()])]));
    expect(text(rowFor(html, "Salary"))).to.include("of $3,000.00 plan · 1 of 2 deposits arrived");
    const total = html.match(/<tr[^>]*data-testid="category-income-total"[\s\S]*?<\/tr>/)[0];
    expect(text(cell(total, "category-difference")[1])).to.include("1 of 2 deposits arrived");
  });

  it("uses the singular for a single planned deposit", () => {
    const only = paycheck([comingUp()], { actual_total: 0, forecasted_total: 1500 });
    expect(diffText(only)).to.include("0 of 1 deposit arrived");
  });

  it("reads short with the amount once an unmatched deposit is past due", () => {
    expect(diffText(paycheck([paid, comingUp({ not_yet_due: false })]))).to.include("$1,500.00 short");
  });

  it("reads short when one deposit is past due and another is not", () => {
    const both = paycheck([paid, comingUp(), comingUp({ forecast_id: 33, not_yet_due: false })]);
    expect(diffText(both)).to.include("$1,500.00 short");
  });

  it("reads short as before when the view was not told which deposits are not yet due", () => {
    expect(diffText(paycheck([paid, forecast(32, 1500, "open")]))).to.include("$1,500.00 short");
  });

  it("reads short when everything planned arrived but for less", () => {
    const less = paycheck([paid, forecast(32, 1500, "matched")], { actual_total: 2800, open_count: 0 });
    expect(diffText(less)).to.include("$200.00 short");
  });

  it("still reads extra above plan", () => {
    const more = paycheck([paid, comingUp()], { actual_total: 3100 });
    expect(diffText(more)).to.include("$100.00 extra");
  });

  it("counts deposits under child categories", () => {
    const parent = category({
      category: "Salary",
      category_id: 2,
      forecasted_total: 3000,
      actual_total: 1500,
      open_count: 1,
      children: [paycheck([paid, comingUp()], { category: "Day job", category_id: 8 })],
    });
    expect(diffText(parent)).to.include("1 of 2 deposits arrived");
  });
});
