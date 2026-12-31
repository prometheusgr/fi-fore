// Reads follow transactions.account_id, so case twins stop double-counting and a key outlives its stored name (#1724).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { createTestServices, getTestDatabasePath, openStoredNameDatabase } = require("./helpers/testDatabase");

describe("Reads by account key (#1724)", function () {
  this.timeout(15000);

  let db;
  let services;
  let seq = 0;

  beforeEach(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath(`account-key-reads-${++seq}`));
    await db.waitUntilReady();
    services = createTestServices(db);
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (31, 'Joint', 'cash'), (32, 'joint', 'credit'), (33, 'Brokerage', 'investment')");
    await db.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (601, '2026-03-01', 31, 'Upper', -10, 'Food'),
        (602, '2026-03-02', 32, 'Lower', -20, 'Food'),
        (603, '2026-03-03', 31, 'Neither', -40, 'Food')`,
    );
    await db.runAsync("INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (604, '2026-03-04', 33, 'Dividend', 5, 'Income')");
  });

  afterEach(async () => {
    if (db) await db.close();
  });

  it("account stats count each case twin's own rows once", async () => {
    const stats = await new AccountRepository(db).getAllAccountsWithStats();
    const byId = Object.fromEntries(stats.map((a) => [a.id, { count: a.transaction_count, balance: a.total_balance }]));
    expect(byId).to.deep.equal({
      31: { count: 2, balance: -50 },
      32: { count: 1, balance: -20 },
      33: { count: 1, balance: 5 },
    });
  });

  it("a row keyed to an account takes that account's type whatever name it stores", async () => {
    expect((await new TransactionRepository(db).getById(604)).account_type).to.equal("investment");
  });

  it("monthly flows by type follow the key", async () => {
    const flows = await new AccountRepository(db).getMonthlyTransactionFlowsByType();
    const march = Object.fromEntries(flows.filter((f) => f.month === "2026-03").map((f) => [f.account_type, f.balance]));
    expect(march).to.deep.equal({ cash: -50, credit: -20, investment: 5 });
  });

  it("an account's balance since a date sums its keyed rows, whatever name they store", async () => {
    const repo = new AccountRepository(db);
    expect(await repo.sumTransactionsAfter(31, "2026-02-28")).to.equal(-50);
    expect(await repo.sumTransactionsAfter(33, "2026-02-28")).to.equal(5);
  });

  it("an account with no keyed rows can be deleted even when a case twin has rows", async () => {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (34, 'BROKERAGE', 'cash')");
    const result = await services.accountService.deleteAccount(34);
    expect(result.success).to.equal(true);
    const blocked = await services.accountService.deleteAccount(33);
    expect(blocked.success).to.equal(false);
  });

  it("filtering by account name lists the one account it names, as the id filter does", async () => {
    const repo = new TransactionRepository(db);
    const byName = (await repo.getAllTransactions({ filters: { account: "Joint" } })).map((t) => t.id).sort();
    const byId = (await repo.getAllTransactions({ filters: { accountId: 31 } })).map((t) => t.id).sort();
    expect(byName).to.deep.equal([601, 603]);
    expect(byId).to.deep.equal(byName);
  });

  it("filtering by a name no account has lists no rows, not the account-less ones", async () => {
    await db.runAsync("INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (607, '2026-03-05', NULL, 'No account', -3, 'Food')");
    const rows = await new TransactionRepository(db).getAllTransactions({ filters: { account: "Gone Bank" } });
    expect(rows).to.deep.equal([]);
  });

  it("while names are stored, filtering by a name no account has lists the rows that store it", async () => {
    const old = await openStoredNameDatabase("account-key-reads-stored-names", `
      INSERT INTO transactions (id, date, account, description, amount, category) VALUES (607, '2026-03-05', 'Gone Bank', 'Orphan', -3, 'Food');
    `);
    try {
      const rows = await new TransactionRepository(old).getAllTransactions({ filters: { account: " gone bank" } });
      expect(rows.map((t) => [t.id, t.account])).to.deep.equal([[607, "Gone Bank"]]);
    } finally {
      await old.close();
    }
  });

  it("pairing two rows with no account says so instead of failing", async () => {
    await db.runAsync("INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (608, '2026-04-02', NULL, 'Out', -9, 'X'), (609, '2026-04-02', NULL, 'In', 9, 'X')");
    let error;
    try {
      await ServiceContainer.forDatabase(db).get("transferService").pair(608, 609);
    } catch (err) {
      error = err;
    }
    expect(error && error.message).to.equal("Both transactions must belong to a known account");
  });

  it("transfer suggestions pair legs in two different accounts, case twins included", async () => {
    await db.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (605, '2026-04-01', 31, 'To twin', -75, 'Transfer'),
        (606, '2026-04-01', 32, 'From twin', 75, 'Transfer')`,
    );
    const suggestions = await ServiceContainer.forDatabase(db).get("transferService").getSuggestions("2026-04");
    expect(suggestions.map((s) => [s.out.transaction_id, s.into.transaction_id])).to.deep.equal([[605, 606]]);
  });
});
