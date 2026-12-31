const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository.js");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository.js");
const { BudgetRuleService } = require("../dist/services/BudgetRuleService.js");

describe("TransactionRepository effective bucket (#2312)", () => {
  let db;
  let repo;

  before(async () => {
    db = DatabaseManager.getTestInstance(`test/data/test-txn-effective-bucket-${Date.now()}-${process.pid}.sqlite`);
    repo = new TransactionRepository(db);
    await db.waitUntilReady();
  });

  after(async () => {
    await repo.cleanup();
  });

  it("reads a seeded category's bucket the way Days does, with no cache refresh", async () => {
    await db.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["Card", "credit"]);
    await repo.insertTransactions([
      { date: "2026-12-07", account: "Card", description: "Hair Studio", amount: -48, category: "Personal Care" },
    ]);

    const [row] = await repo.getAllTransactions({ limit: 10, offset: 0 });
    const [days] = await new BudgetRuleService(new BudgetRuleRepository(db)).labelBuckets([
      { category: "Personal Care" },
    ]);

    expect(days.effective_rule_category_name).to.equal("Wants");
    expect(row.effective_rule_category_name).to.equal(days.effective_rule_category_name);
    expect(row.effective_rule_category_id).to.equal(days.effective_rule_category_id);
  });
});
