// Imports decide "already stored" and "history" by account key, not by the name a row stores (#1724).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { createTestServices, getTestDatabasePath, openStoredNameDatabase } = require("./helpers/testDatabase");

const HEADER = "Date,Description,Amount,Account,Category";
const csv = (...rows) => [HEADER, ...rows].join("\n");

describe("Import matching by account key (#1724)", function () {
  this.timeout(15000);

  let db;
  let services;
  let seq = 0;

  beforeEach(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath(`import-account-key-${++seq}`));
    await db.waitUntilReady();
    services = createTestServices(db);
  });

  afterEach(async () => {
    if (db) await db.close();
  });

  const count = async () => (await db.getAsync("SELECT COUNT(*) AS n FROM transactions")).n;

  it("a live sync recognizes a stored row of its account whatever name that row stores", async () => {
    await services.accountService.createAccount("Checking", "cash");
    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category, external_id) VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('CHECKING ')) ORDER BY name = 'CHECKING ' DESC, id LIMIT 1), 'Coffee', -4, 'Dining', 'x1')");

    await services.transactionService.importNormalizedTransactions("Checking", [
      { externalId: "x1", bookedAt: "2026-03-01", description: "Coffee", amount: -4, category: "Dining" },
    ]);

    expect(await count()).to.equal(1);
  });

  it("a live sync finds its stored external ids through the account key index", async () => {
    await services.accountService.createAccount("Checking", "cash");
    const plans = [];
    const original = db.allAsync.bind(db);
    db.allAsync = async (sql, params) => {
      if (/external_id IN/.test(sql)) plans.push(...(await original(`EXPLAIN QUERY PLAN ${sql}`, params)).map((r) => r.detail));
      return original(sql, params);
    };
    try {
      await services.transactionService.importNormalizedTransactions("Checking", [
        { externalId: "x9", bookedAt: "2026-03-02", description: "Tea", amount: -3, category: "Dining" },
      ]);
    } finally {
      db.allAsync = original;
    }
    expect(plans.some((d) => /^SEARCH t USING (COVERING )?INDEX idx_transactions_account_id_external_id \(account_id=\? AND external_id=\?\)/.test(d)), plans.join(" | ")).to.equal(true);
  });

  it("a CSV row for one case twin is not a duplicate of the other twin's row", async () => {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (31, 'Joint', 'cash'), (32, 'joint', 'credit')");
    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('joint')) ORDER BY name = 'joint' DESC, id LIMIT 1), 'Dinner', -60, 'Food')");

    const result = await services.transactionService.importTransactions(csv("2026-03-01,Dinner,-60,Joint,Food"));

    expect(result.count).to.equal(1);
    const keys = (await db.allAsync("SELECT account_id FROM transactions ORDER BY account_id")).map((r) => r.account_id);
    expect(keys).to.deep.equal([31, 32]);
  });

  it("a CSV row is still a duplicate of its own account's row stored under another spelling", async () => {
    await services.accountService.createAccount("Checking", "cash");
    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(' checking')) ORDER BY name = ' checking' DESC, id LIMIT 1), 'Rent', -900, 'Housing')");

    const result = await services.transactionService.importTransactions(csv("2026-03-01,Rent,-900,Checking,Housing"));

    expect(result.count).to.equal(0);
    expect(await count()).to.equal(1);
  });

  it("history is measured against the row's own account, not a case twin's", async () => {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (31, 'Joint', 'cash'), (32, 'joint', 'credit')");
    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Joint')) ORDER BY name = 'Joint' DESC, id LIMIT 1), 'Rent', -900, 'Housing')");

    const result = await services.transactionService.importTransactions(csv("2025-01-10,Older,-5,joint,Food"));

    expect(result.historyCount).to.equal(0);
    expect((await db.getAsync("SELECT is_history FROM transactions WHERE description = 'Older'")).is_history).to.equal(0);
  });

  it("while names are stored, rows no account holds still match and measure history by the name they store", async () => {
    await db.close();
    db = await openStoredNameDatabase("import-account-key-stored-names", "INSERT INTO transactions (date, account, description, amount, category) VALUES ('2026-03-01', 'Gone Bank', 'Rent', -900, 'Housing')");
    services = createTestServices(db);

    const result = await services.transactionService.importTransactions(
      csv("2026-03-01,Rent,-900,gone bank ,Housing", "2025-01-10,Older,-5,Gone Bank,Food"),
    );

    expect(result.count).to.equal(1);
    expect(result.historyCount).to.equal(1);
  });
});
