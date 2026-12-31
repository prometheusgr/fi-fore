const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Transfer legs are not spending or income (#805)", function () {
  this.timeout(30000);

  let db, dbPath, budget, transactions, accounts, needsId, ignoreId;

  const MONTH = "2025-01";

  async function seed({ ignoreMapping }) {
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM transfers");
    await db.runAsync("DELETE FROM category_rule_mappings");
    await db.runAsync("DELETE FROM categories");
    await db.runAsync("DELETE FROM accounts");
    await db.runAsync(
      `INSERT INTO categories (id, name) VALUES (1,'Income'),(2,'Groceries'),(3,'Misc'),(4,'Moves')`,
    );
    await db.runAsync(
      `INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash'),(2,'Card','credit')`,
    );
    await db.runAsync(
      "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, ?)",
      [needsId],
    );
    if (ignoreMapping) {
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (4, ?)",
        [ignoreId],
      );
    }
    const tx = (date, account, amount, category) =>
      db.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'd', ?, ?)",
        [date, account, amount, category],
      );
    await tx("2025-01-01", "Checking", 5000, "Income");
    await tx("2025-01-05", "Checking", -100, "Groceries");
    await tx("2025-01-06", "Card", -300, "Misc"); // unmapped: Wants
    // Card payment: outflow from Checking, inflow on Card; both legs mis-filed
    await tx("2025-01-10", "Checking", -2000, ignoreMapping ? "Moves" : "Misc");
    await tx("2025-01-11", "Card", 2000, ignoreMapping ? "Moves" : "Income");
  }

  async function linkLegs() {
    await db.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (1, 1, 2)");
    await db.runAsync("UPDATE transactions SET transfer_id = 1 WHERE amount IN (-2000, 2000)");
  }

  const bucket = (b, name) => b.rule_categories.find((c) => c.rule_category_name === name);

  before(async () => {
    dbPath = getTestDatabasePath("transfers-not-spending");
    db = DatabaseManager.getTestInstance(dbPath);
    await db.waitUntilReady();
    budget = new BudgetRuleRepository(db);
    transactions = new TransactionRepository(db);
    accounts = new AccountRepository(db);
    const ruleId = await budget.createBudgetRule("R", "r");
    await budget.createRuleCategory(ruleId, "Needs", 50, 0);
    await budget.createRuleCategory(ruleId, "Wants", 30, 1);
    await budget.createRuleCategory(ruleId, "Savings", 20, 2);
    await budget.createRuleCategory(ruleId, "Ignore", 0, 3);
    await budget.setActiveBudgetRule(ruleId);
    const rule = await budget.getBudgetRuleById(ruleId);
    needsId = rule.categories.find((c) => c.name === "Needs").id;
    ignoreId = rule.categories.find((c) => c.name === "Ignore").id;
  });

  after(async () => {
    await db.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  for (const ignoreMapping of [false, true]) {
    describe(ignoreMapping ? "with the Ignore mapping" : "without the Ignore mapping", () => {
      beforeEach(async () => {
        await seed({ ignoreMapping });
        await linkLegs();
      });

      it("drops the legs from income, buckets and uncategorized", async () => {
        const b = await budget.getMonthlyRuleBreakdown(MONTH);
        expect(b.income).to.equal(5000);
        expect(bucket(b, "Needs").actual_amount).to.equal(100);
        expect(bucket(b, "Wants").actual_amount).to.equal(300);
        expect(b.uncategorized_amount).to.equal(300);
      });

      it("drops the legs from category totals", async () => {
        const summary = await transactions.getMonthlySummary();
        const total = (name) => summary.find((s) => s.category === name)?.total;
        expect(total("Income")).to.equal(5000);
        expect(total("Misc")).to.equal(-300);
        expect(total("Moves")).to.equal(undefined);
        const month = await transactions.getMonthlyData(MONTH);
        const misc = month.categories.find((c) => c.category === "Misc");
        expect(misc.total).to.equal(-300);
      });

      it("keeps both legs in balances and the transaction list", async () => {
        expect(await transactions.getBalance()).to.equal(5000 - 100 - 300);
        const byType = await accounts.getMonthlyTransactionFlowsByType();
        const net = (type) => byType.filter((r) => r.account_type === type).reduce((s, r) => s + r.balance, 0);
        expect(net("cash")).to.equal(5000 - 100 - 2000);
        expect(net("credit")).to.equal(-300 + 2000);
        const month = await transactions.getMonthlyData(MONTH);
        expect(month.transactions).to.have.length(5);
      });
    });
  }

  it("reports exactly as before when nothing is linked", async () => {
    await seed({ ignoreMapping: false });
    const b = await budget.getMonthlyRuleBreakdown(MONTH);
    expect(b.income).to.equal(7000);
    expect(bucket(b, "Needs").actual_amount).to.equal(100);
    expect(b.uncategorized_amount).to.equal(2300);
    const summary = await transactions.getMonthlySummary();
    expect(summary.find((s) => s.category === "Misc").total).to.equal(-2300);
  });
});
