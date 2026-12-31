// accounts.name is unique only by exact text; case and space twins must not double an account's figures (#1768).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("accounts whose names differ only by case or spaces (#1768)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let counter = 0;

  beforeEach(async function () {
    counter++;
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(`account-name-twins-${counter}`));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  afterEach(async function () {
    await dbManager.close();
  });

  it("does not double a twin's balance or transaction count in the account stats", async function () {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Checking', 'cash')");
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('checking ', 'cash')");
    const first = await dbManager.getAsync("SELECT id FROM accounts WHERE name = 'Checking'");
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-11-01', ?, 'Pay', 100, 'Misc')", [first.id]);

    const stats = await container.get("accountService").getAllAccountsWithStats();
    const total = stats.reduce((sum, account) => sum + (account.total_balance ?? 0), 0);
    const count = stats.reduce((sum, account) => sum + (account.transaction_count ?? 0), 0);

    expect(total).to.equal(100);
    expect(count).to.equal(1);
  });
});
