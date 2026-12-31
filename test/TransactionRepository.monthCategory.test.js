// Category Details rows carry the account type, so Create Forecast opens on the right one (#1564, #1570).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("TransactionRepository.getTransactionsByMonthAndCategory", () => {
  let dbManager;
  let repo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("month-category-account-type"));
    await dbManager.waitUntilReady();
    repo = new TransactionRepository(dbManager);
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Visa', 'credit')");
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-05', (SELECT id FROM accounts WHERE name = 'Visa'), 'Flix', -15, 'Streaming'), ('2026-03-06', NULL, 'Flix', -15, 'Streaming')",
    );
  });

  after(async () => {
    await repo.cleanup();
  });

  it("names each row's account type, and none for a row with no account", async () => {
    const rows = await repo.getTransactionsByMonthAndCategory("2026-03", "Streaming");
    expect(rows.map((row) => [row.account ?? null, row.account_type ?? null])).to.deep.equal([
      [null, null],
      ["Visa", "credit"],
    ]);
  });

  it("names the account type when the category has children (the descendant query)", async () => {
    const rows = await repo.getTransactionsByMonthAndCategories("2026-03", ["Streaming", "Music"]);
    expect(rows.map((row) => [row.account ?? null, row.account_type ?? null])).to.deep.equal([
      [null, null],
      ["Visa", "credit"],
    ]);
  });
});
