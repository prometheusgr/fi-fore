const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { openStoredNameDatabase, createTestServices, getTestDatabasePath } = require("./helpers/testDatabase");

describe("Seed from Transactions can be undone (#1583)", () => {
  let dbManager;
  let accountService;
  const accountNames = async () =>
    (await dbManager.allAsync("SELECT name FROM accounts ORDER BY name")).map((row) => row.name);

  // Seeding reads the names transactions store, so it runs where migration 076 still waits (#1724).
  beforeEach(async () => {
    dbManager = await openStoredNameDatabase("account-seed-undo", `
      INSERT INTO transactions (date, account, description, amount, category) VALUES
      ('2026-10-01', 'Checking', 'Coffee', -4, 'Food'),
      ('2026-10-02', 'Visa', 'Books', -20, 'Fun')
    `);
    ({ accountService } = createTestServices(dbManager));
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("returns the ids of the accounts it made", async () => {
    const result = await accountService.seedAccountsFromTransactions();

    expect(result.success).to.equal(true);
    expect(result.seededIds).to.have.length(2);
    expect(await accountNames()).to.deep.equal(["Checking", "Visa"]);
  });

  it("removes exactly those accounts and keeps their transactions", async () => {
    const { seededIds } = await accountService.seedAccountsFromTransactions();
    await accountService.createAccount("Savings", "cash");

    const result = await accountService.unseedAccounts(seededIds);

    expect(result).to.deep.equal({ success: true, removedCount: 2 });
    expect(await accountNames()).to.deep.equal(["Savings"]);
    expect((await dbManager.allAsync("SELECT id FROM transactions")).length).to.equal(2);
  });

  it("makes one account per name, whatever its spellings, holding all their rows (#1776)", async () => {
    await dbManager.close();
    dbManager = await openStoredNameDatabase("account-seed-spellings", `
      INSERT INTO transactions (date, account, description, amount, category) VALUES
      ('2026-10-01', 'Checking', 'A', -1, 'X'),
      ('2026-10-02', 'CHECKING', 'B', -1, 'X'),
      ('2026-10-03', ' Checking', 'C', -1, 'X')
    `);
    ({ accountService } = createTestServices(dbManager));

    const result = await accountService.seedAccountsFromTransactions();

    expect(result.seededIds).to.have.length(1);
    expect(await accountNames()).to.deep.equal(["Checking"]);
    const keys = (await dbManager.allAsync("SELECT DISTINCT account_id FROM transactions")).map((r) => r.account_id);
    expect(keys).to.deep.equal(result.seededIds);
  });

  it("once names are no longer stored, undo leaves an account that holds transactions", async () => {
    await dbManager.close();
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("account-seed-undo-key-only"));
    await dbManager.waitUntilReady();
    ({ accountService } = createTestServices(dbManager));
    const { accountId } = await accountService.createAccount("Checking", "cash");
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-10-01', ?, 'A', -1, 'X')", [accountId]);

    const result = await accountService.unseedAccounts([accountId]);

    expect(result.removedCount).to.equal(0);
    expect(await accountNames()).to.deep.equal(["Checking"]);
  });
});
