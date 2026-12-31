// A row with no accounts row counts as cash when account types are given, like reconciliation (#1613).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("TransactionRepository account types with an accountless row (#1613)", () => {
  let dbManager;
  let repo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("accountless-rows"));
    await dbManager.waitUntilReady();
    repo = new TransactionRepository(dbManager);
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Visa', 'credit')");
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-05', (SELECT id FROM accounts WHERE name = 'Visa'), 'Flix', -15, 'Streaming'), ('2026-03-06', NULL, 'Flix', -10, 'Streaming')",
    );
  });

  after(async () => {
    await repo.cleanup();
  });

  it("monthly summary counts it as cash, not credit", async () => {
    const cash = await repo.getMonthlySummary(["cash"]);
    const credit = await repo.getMonthlySummary(["credit"]);
    expect(cash.map((r) => [r.category, r.total])).to.deep.equal([["Streaming", -10]]);
    expect(credit.map((r) => [r.category, r.total])).to.deep.equal([["Streaming", -15]]);
  });

  it("month/category drill-down lists it under cash", async () => {
    const rows = await repo.getTransactionsByMonthAndCategory("2026-03", "Streaming", ["cash"]);
    expect(rows.map((r) => r.amount)).to.deep.equal([-10]);
  });

  it("descendant drill-down lists it under cash", async () => {
    const rows = await repo.getTransactionsByMonthAndCategories("2026-03", ["Streaming"], ["cash"]);
    expect(rows.map((r) => r.amount)).to.deep.equal([-10]);
  });
});
