const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { writeWorkbook } = require("../dist/utils/xlsxWorkbook");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const { readWorkbook, sheetValues, serialToDate } = require("./helpers/readXlsx");

// #1302: one workbook with the plan, the year's months, every transaction and the readings.

const YEAR = 2025;
const IDENTIFIERS = ["Chase", "4417", "Amex", "1009", "sfin-ext-998877", "teller-secret-token"];

async function seedHousehold(dbManager, budgetRuleService) {
  for (const table of [
    "reconciliation_matches", "forecast_reviews", "forecast_cancellations", "forecast_delays", "transactions",
    "forecasts", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts",
    "bank_live_connections", "banks",
  ]) {
    await dbManager.runAsync(`DELETE FROM ${table}`);
  }
  const ruleId = await budgetRuleService.createBudgetRule("50/30/20", "", [
    { name: "Needs", percentage: 50 },
    { name: "Wants", percentage: 30 },
    { name: "Savings", percentage: 20 },
  ]);
  await budgetRuleService.setActiveBudgetRule(ruleId);
  const rule = await budgetRuleService.getActiveBudgetRule();
  const bucket = (name) => rule.categories.find((c) => c.name === name).id;
  await dbManager.runAsync(
    "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Dining', NULL)",
  );
  await dbManager.runAsync(
    `INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, ${bucket("Needs")}), (3, ${bucket("Wants")})`,
  );
  await dbManager.runAsync("INSERT INTO banks (id, name) VALUES (1, 'Chase Bank')");
  await dbManager.runAsync(
    "INSERT INTO accounts (id, name, account_type, bank_id) VALUES (1, 'Chase Checking 4417', 'cash', 1), (2, 'Amex Gold 1009', 'credit', NULL)",
  );
  await dbManager.runAsync(
    `INSERT INTO bank_live_connections (account_id, provider, external_account_id, external_connection_id)
     VALUES (1, 'simplefin', 'acct-4417', 'teller-secret-token')`,
  );
  await dbManager.runAsync(`
    INSERT INTO transactions (id, date, account_id, description, amount, category, external_id) VALUES
    (1, '${YEAR}-03-01', 1, 'Payroll', 4000, 'Income', 'sfin-ext-998877'),
    (2, '${YEAR}-03-03', 1, 'Rent March', -2000, 'Rent', NULL),
    (3, '${YEAR}-03-10', 2, '=cmd|'' /C calc''!A0', -400, 'Dining', NULL),
    (4, '${YEAR}-04-01', 1, 'Payroll', 4000, 'Income', NULL)
  `);
  await dbManager.runAsync(`
    INSERT INTO forecasts (id, category, amount, frequency, account_type, forecast_type, target_month, notes) VALUES
    (1, 'Income', 4000, 'monthly', 'cash', 'transaction', '${YEAR}-01', 'Salary'),
    (2, 'Rent', -2000, 'monthly', 'cash', 'transaction', '${YEAR}-01', 'Rent'),
    (3, 'Dining', -300, 'monthly', 'credit', 'category', '${YEAR}-01', NULL)
  `);
  await dbManager.runAsync("UPDATE forecasts SET title = 'Home rent' WHERE id = 2");
  await dbManager.runAsync(
    "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month) VALUES (2, 2, 'manual', ?)",
    [`${YEAR}-03`],
  );
}

describe("WorkbookExportService (#1302)", () => {
  let dbManager;
  let services;
  let exportService;
  let book;

  const rowsOf = (sheet) => sheetValues(book.sheets[sheet]);
  const objectsOf = (sheet) => {
    const [header, ...rows] = rowsOf(sheet);
    return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i]])));
  };

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("workbook-export-service"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    const container = ServiceContainer.forDatabase(dbManager);
    exportService = container.get("workbookExportService");
    await seedHousehold(dbManager, services.budgetRuleService);
    const labelService = container.get("labelService");
    await labelService.setForecastLabels(2, ["rental-oak", "Home"]);
    await labelService.setTransactionLabels(3, ["trip"]);
    const chunks = [];
    await writeWorkbook(await exportService.buildWorkbook(YEAR), async (chunk) => {
      chunks.push(Buffer.from(chunk));
    });
    book = readWorkbook(Buffer.concat(chunks));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("has the plan, months, transactions and readings sheets, no formulas", () => {
    expect(book.sheetNames).to.deep.equal(["Plan", "Months", "Transactions", "Readings"]);
    for (const name of book.sheetNames) {
      expect(book.sheets[name].frozen, name).to.deep.equal({ ySplit: 1, state: "frozen" });
      expect(book.sheets[name].formulas, name).to.equal(0);
    }
  });

  it("lists each plan item with its bucket, amount as money and start as a month", () => {
    expect(rowsOf("Plan")[0]).to.deep.equal([
      "Name", "Transaction matching text", "Category", "Bucket", "Amount", "Frequency", "Every N months", "Start month", "End month",
      "Account type", "Kind", "What-if", "Labels",
    ]);
    const rent = objectsOf("Plan").find((row) => row["Transaction matching text"] === "Rent");
    expect(rent).to.include({
      Category: "Rent", Bucket: "Needs", Amount: -2000, Frequency: "monthly", Kind: "Each charge", Labels: "Home, rental-oak",
    });
    expect(serialToDate(rent["Start month"])).to.equal(`${YEAR}-01-01`);
    const dining = objectsOf("Plan").find((row) => row.Category === "Dining");
    expect(dining).to.include({ Kind: "Category total", "Account type": "credit" });
    expect(dining.Name ?? null).to.equal(null);
    const amountCell = book.sheets.Plan.rows[1].find((cell) => cell.ref === "E2");
    expect(amountCell.type).to.equal("n");
    expect(amountCell.format.formatCode).to.contain("$");
  });

  it("carries a plan item's title and its matching text in their own columns (#2283)", () => {
    expect(objectsOf("Plan").find((row) => row.Category === "Rent")).to.include({ Name: "Home rent", "Transaction matching text": "Rent" });
    expect(objectsOf("Plan").find((row) => row.Category === "Income")).to.include({ "Transaction matching text": "Salary" });
    expect(objectsOf("Plan").find((row) => row.Category === "Income").Name ?? null).to.equal(null);
  });

  it("lists every transaction with a real date, its bucket, an account label and the plan item it matched", () => {
    expect(rowsOf("Transactions")[0]).to.deep.equal([
      "Date", "Description", "Amount", "Category", "Bucket", "Account", "Account type", "Matched plan item", "Transfer",
      "Labels",
    ]);
    const rows = objectsOf("Transactions");
    expect(rows).to.have.length(4);
    const rent = rows.find((row) => row.Description === "Rent March");
    expect(serialToDate(rent.Date)).to.equal(`${YEAR}-03-03`);
    expect(rent).to.include({
      Amount: -2000, Category: "Rent", Bucket: "Needs", Account: "Cash account 1", "Account type": "cash",
      "Matched plan item": "Home rent", Labels: "Home, rental-oak",
    });
    expect(rows.find((row) => row.Amount === -400)).to.include({ Account: "Credit card 1", Labels: "trip" });
    expect(rows.find((row) => row.Description === "Payroll").Labels).to.equal(undefined);
  });

  it("neutralizes a description that would run as a formula", () => {
    const dining = objectsOf("Transactions").find((row) => row.Amount === -400);
    expect(dining.Description).to.equal("'=cmd|' /C calc'!A0");
  });

  it("carries no account names, account numbers, bank names or tokens", () => {
    for (const identifier of IDENTIFIERS) expect(book.allText, identifier).not.to.contain(identifier);
  });

  it("states each month's totals as the Month view does", async () => {
    const months = objectsOf("Months");
    expect(rowsOf("Months")[0]).to.deep.equal([
      "Month", "Row", "Flow", "Category", "Bucket", "Planned", "Actual", "Difference",
    ]);
    for (let n = 1; n <= 12; n++) {
      const month = `${YEAR}-${String(n).padStart(2, "0")}`;
      const { summary } = await services.reconciliationService.getMonthlyReconciliation(month);
      const ofMonth = months.filter((row) => serialToDate(row.Month) === `${month}-01`);
      const total = (name) => ofMonth.find((row) => row.Row === "Total" && row.Category === name);
      expect(total("Total income"), month).to.include({ Planned: summary.total_forecasted_income, Actual: summary.total_actual_income });
      expect(total("Total expenses"), month).to.include({
        Planned: summary.total_forecasted_expenses,
        Actual: summary.total_actual_expenses,
      });
      expect(total("Net"), month).to.include({ Planned: summary.net_forecasted, Actual: summary.net_actual });
    }
  });

  it("breaks each month into categories that add up to its totals", () => {
    const march = objectsOf("Months").filter((row) => serialToDate(row.Month) === `${YEAR}-03-01`);
    const categories = march.filter((row) => row.Row === "Category");
    const dining = categories.find((row) => row.Category === "Dining");
    expect(dining).to.include({ Flow: "Expenses", Bucket: "Wants", Planned: -300, Actual: -400, Difference: -100 });
    const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
    const expenses = categories.filter((row) => row.Flow === "Expenses");
    const totalExpenses = march.find((row) => row.Category === "Total expenses");
    expect(sum(expenses, "Planned")).to.equal(totalExpenses.Planned);
    expect(sum(expenses, "Actual")).to.equal(totalExpenses.Actual);
  });

  it("lists the readings fi-fore makes for each month of the year", async () => {
    expect(rowsOf("Readings")[0]).to.deep.equal([
      "Month", "Basis", "Bucket", "Share of income", "Standard", "Gap (points)", "Months running", "Reading",
    ]);
    const expected = await ServiceContainer.forDatabase(dbManager).get("readingsService").monthReadings(`${YEAR}-03`, "actual");
    const march = objectsOf("Readings").filter((row) => serialToDate(row.Month) === `${YEAR}-03-01`);
    expect(expected.length).to.be.greaterThan(0);
    expect(march.map((row) => row.Bucket)).to.deep.equal(expected.map((reading) => reading.subject));
    expect(march[0]).to.include({
      Basis: "Actual",
      "Share of income": expected[0].measure / 100,
      Standard: expected[0].standard / 100,
      "Gap (points)": expected[0].gap,
    });
    expect(march[0].Reading).to.match(/% of income/);
  });

  it("offers every year from the first transaction to the current one", async () => {
    const years = await exportService.yearOptions();
    const current = Number(getCurrentMonth().slice(0, 4));
    expect(years[0]).to.equal(YEAR);
    expect(years[years.length - 1]).to.equal(current);
    expect(years).to.have.length(current - YEAR + 1);
  });
});
