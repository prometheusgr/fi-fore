// Month filters compare t.date against a date range so SQLite can use the date index (#1708).
const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { ReconciliationRepository } = require("../dist/repositories/ReconciliationRepository");
const { monthBounds } = require("../dist/utils/dateUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const DATE_INDEX_SEARCH =
  /^SEARCH t USING (?:(?:COVERING )?INDEX (?:idx_transactions_date\w* \(date|idx_transactions_account_id_date \(account_id=\? AND date>\? AND date<\?\))|INTEGER PRIMARY KEY)/;
const SUBSTR_MONTH_FILTER = /substr\(\s*(?:\w+\.)?date\s*,\s*1\s*,\s*7\s*\)\s*(?:=|<|>|BETWEEN)/i;

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "migrations" ? [] : sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

async function plansOf(dbManager, run) {
  const calls = [];
  const original = dbManager.allAsync.bind(dbManager);
  dbManager.allAsync = (sql, params) => {
    calls.push({ sql, params });
    return original(sql, params);
  };
  try {
    await run();
  } finally {
    dbManager.allAsync = original;
  }
  return Promise.all(
    calls.map(async ({ sql, params }) =>
      (await original(`EXPLAIN QUERY PLAN ${sql}`, params)).map((row) => row.detail),
    ),
  );
}

describe("Month filters use a date range (#1708)", () => {
  describe("monthBounds", () => {
    it("returns the first day of the month and of the next month", () => {
      expect(monthBounds("2026-01")).to.deep.equal(["2026-01-01", "2026-02-01"]);
    });

    it("rolls December into the next year", () => {
      expect(monthBounds("2026-12")).to.deep.equal(["2026-12-01", "2027-01-01"]);
    });
  });

  it("no month filter in src/ compares substr(date, 1, 7)", () => {
    const offenders = sourceFiles(path.join(__dirname, "..", "src")).flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split("\n")
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => SUBSTR_MONTH_FILTER.test(line))
        .map(({ index }) => `${path.relative(path.join(__dirname, ".."), file)}:${index + 1}`),
    );
    expect(offenders).to.deep.equal([]);
  });

  describe("against a database", () => {
    let dbManager;
    let transactions;
    let budgetRules;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("month-date-range"));
      await dbManager.waitUntilReady();
      transactions = new TransactionRepository(dbManager);
      budgetRules = new BudgetRuleRepository(dbManager);
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')");
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) VALUES
          ('2026-11-30', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Before', -1, 'Groceries'),
          ('2026-12-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'First', -2, 'Groceries'),
          ('2026-12-31', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Last', -4, 'Groceries'),
          ('2027-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'After', -8, 'Groceries')`,
      );
    });

    after(async () => {
      await transactions.cleanup();
    });

    it("getMonthlyData keeps the month's first and last day and nothing either side", async () => {
      const { categories, transactions: rows } = await transactions.getMonthlyData("2026-12");
      expect(rows.map((row) => row.description).sort()).to.deep.equal(["First", "Last"]);
      expect(categories).to.have.length(1);
      expect(categories[0].total).to.equal(-6);
    });

    it("sumAmountByCategories spans whole months at both ends", async () => {
      expect(await transactions.sumAmountByCategories(["Groceries"], "2026-11", "2026-12")).to.equal(-7);
    });

    it("getSameSignHistory runs through the month's last day and stops before the next month", async () => {
      const rows = await transactions.getSameSignHistory(-1, "2026-12");
      expect(rows.map((row) => row.description)).to.deep.equal(["Last", "First", "Before"]);
    });

    it("reconciliation month queries keep the month's own transactions only", async () => {
      const reconciliation = new ReconciliationRepository(dbManager);
      await dbManager.runAsync("INSERT INTO forecasts (id, category, amount, frequency) VALUES (901, 'Groceries', -5, 'monthly')");
      await dbManager.runAsync(
        `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type)
         SELECT 901, id, 'manual' FROM transactions`,
      );
      const byDescription = await dbManager.allAsync("SELECT id, description FROM transactions");
      const idOf = (description) => byDescription.find((row) => row.description === description).id;
      const matched = await reconciliation.getMatchedTransactionIds("2026-12");
      expect([...matched].sort()).to.deep.equal([idOf("First"), idOf("Last")].sort());
      expect(await reconciliation.getMatchedForecastIds("2026-12")).to.deep.equal([901]);
      expect(await reconciliation.getMatchedForecastIds("2027-02")).to.deep.equal([]);
    });

    it("getMonthlyData searches transactions by the date index instead of scanning them", async () => {
      const plans = await plansOf(dbManager, () => transactions.getMonthlyData("2026-12"));
      expect(plans).to.have.length(2);
      for (const plan of plans) {
        expect(plan.some((detail) => DATE_INDEX_SEARCH.test(detail)), plan.join(" | ")).to.equal(true);
        expect(plan.filter((detail) => /^SCAN t\b/.test(detail))).to.deep.equal([]);
      }
    });

    const monthReads = {
      "category outflow": () => budgetRules.sumOutflowByCategory("2026-12", ["groceries"]),
      "monthly rule breakdown": () => budgetRules.getMonthlyRuleBreakdown("2026-12"),
      "actual category spend": () => budgetRules.getActualCategorySpend("2026-12"),
      "month and category": () => transactions.getTransactionsByMonthAndCategory("2026-12", "Groceries"),
      "month and categories": () => transactions.getTransactionsByMonthAndCategories("2026-12", ["Groceries"]),
      "cash churn": () => transactions.getCashChurnTransactionsForMonth("2026-12"),
    };
    for (const [name, read] of Object.entries(monthReads)) {
      it(`${name} reads transactions through the date index`, async () => {
        const plans = await plansOf(dbManager, read);
        const transactionSteps = plans.flat().filter((detail) => /^(?:SCAN|SEARCH) t\b/.test(detail));
        expect(transactionSteps).to.not.be.empty;
        expect(transactionSteps.filter((detail) => !DATE_INDEX_SEARCH.test(detail))).to.deep.equal([]);
      });
    }
  });
});
