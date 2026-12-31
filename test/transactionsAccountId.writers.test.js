// Every writer of a transaction leaves it linked to its account by key (#1724).
const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const BetterSqlite3 = require("better-sqlite3");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { createTestServices, getTestDatabasePath, openStoredNameDatabase } = require("./helpers/testDatabase");
const transactionRoutes = require("../dist/routes/transactions").default;

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const HEADER = "Date,Description,Amount,Account,Category";

describe("transactions.account_id writers (#1724)", function () {
  this.timeout(30000);

  let db;
  let services;
  let seq = 0;

  beforeEach(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath(`account-id-writers-${++seq}`));
    await db.waitUntilReady();
    services = createTestServices(db);
  });

  afterEach(async () => {
    if (db) await db.close();
  });

  async function keysByDescription() {
    const rows = await db.allAsync("SELECT description, account_id FROM transactions ORDER BY id");
    return Object.fromEntries(rows.map((r) => [r.description, r.account_id]));
  }

  it("CSV import links each row to the account it names", async () => {
    const { accountId } = await services.accountService.createAccount("Checking", "cash");
    await services.transactionService.importTransactions(
      [HEADER, "2026-03-05,Rent,-1200,checking ,Housing", "2026-03-06,Stray,-5,Nowhere,Misc"].join("\n"),
    );
    const keys = await keysByDescription();
    expect(keys.Rent).to.equal(accountId);
    // A name no account has gets one, so the name is never lost (#1724).
    const nowhere = await new AccountRepository(db).getAccountByName("Nowhere");
    expect(nowhere.account_type).to.equal("cash");
    expect(keys.Stray).to.equal(nowhere.id);
  });

  it("a bulk insert picks the exact-name account among case twins, else the lowest id", async () => {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (61, 'Joint', 'cash'), (62, 'joint', 'credit')");
    await new TransactionRepository(db).insertTransactions([
      { date: "2026-01-01", account: "joint", description: "Exact twin", amount: -1, category: "X" },
      { date: "2026-01-01", account: " JOINT", description: "Neither twin", amount: -1, category: "X" },
    ]);
    const keys = await keysByDescription();
    expect(keys).to.deep.equal({ "Exact twin": 62, "Neither twin": 61 });
  });

  it("an import naming one new account in two spellings creates it once", async () => {
    await services.transactionService.importTransactions([HEADER, "2026-03-05,One,-1,VISA,X", "2026-03-06,Two,-2,Visa ,X"].join("\n"));
    const accounts = await db.allAsync("SELECT id, name FROM accounts WHERE LOWER(name) = 'visa'");
    expect(accounts).to.have.length(1);
    expect(Object.values(await keysByDescription())).to.deep.equal([accounts[0].id, accounts[0].id]);
  });

  it("an import naming a new account in two non-ASCII case spellings keeps both rows' account", async () => {
    await services.transactionService.importTransactions([HEADER, "2026-03-05,One,-1,École,X", "2026-03-06,Two,-2,école,X"].join("\n"));
    const keys = Object.values(await keysByDescription());
    expect(keys).to.have.length(2);
    expect(keys.every((k) => k !== null)).to.equal(true);
  });

  it("an import picks the clean account over one left with tab padding, as the SQL lookups do", async () => {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (71, 'Chase' || char(9), 'cash'), (72, 'Chase', 'cash')");
    await new TransactionRepository(db).insertTransactions([{ date: "2026-01-01", account: "chase", description: "Lower", amount: -1, category: "X" }]);
    expect((await keysByDescription()).Lower).to.equal(72);
  });

  it("a live sync links its rows to the synced account", async () => {
    const { accountId } = await services.accountService.createAccount("Checking", "cash");
    await services.transactionService.importNormalizedTransactions("Checking", [
      { externalId: "sf-1", bookedAt: "2026-02-01", description: "Synced", amount: -3, category: "Dining" },
    ]);
    expect((await keysByDescription()).Synced).to.equal(accountId);
  });

  it("an import that claims an account-less row links it", async () => {
    const { accountId } = await services.accountService.createAccount("Visa", "credit");
    await db.runAsync("INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (70, '2026-01-01', NULL, 'Blank', -1, 'X')");
    await new TransactionRepository(db).insertTransactions([], [{ id: 70, account: "Visa" }]);
    expect((await keysByDescription()).Blank).to.equal(accountId);
  });

  it("a transaction added by hand links to its account, and an unknown name stays unlinked", async () => {
    const { accountId } = await services.accountService.createAccount("Checking", "cash");
    const container = ServiceContainer.forDatabase(db);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      req.dbManager = db;
      next();
    });
    app.use("/api", transactionRoutes);

    await request(app).post("/api/transactions").send({ date: "2026-04-01", account: "Checking", description: "By hand", amount: -9 }).expect(201);
    await request(app).post("/api/transactions").send({ date: "2026-04-01", description: "No account", amount: -9 }).expect(201);

    const keys = await keysByDescription();
    expect(keys["By hand"]).to.equal(accountId);
    expect(keys["No account"]).to.equal(null);
  });

  it("the sample household links every row to one of its accounts", async () => {
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 10, 15)), "2026-11-15");
    const unlinked = await db.getAsync("SELECT COUNT(*) AS n FROM transactions WHERE account_id IS NULL");
    const linked = await db.getAsync("SELECT COUNT(*) AS n FROM transactions t JOIN accounts a ON a.id = t.account_id");
    expect(unlinked.n).to.equal(0);
    expect(linked.n).to.be.greaterThan(0);
  });

  it("renaming an account keeps its rows linked", async () => {
    const { accountId } = await services.accountService.createAccount("Checking", "cash");
    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-01', ?, 'Before rename', -1, 'X')", [accountId]);
    await services.accountService.updateAccount(accountId, "Everyday", "cash");
    const row = await db.getAsync("SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account, account_id FROM transactions WHERE description = 'Before rename'");
    expect(row).to.deep.equal({ account: "Everyday", account_id: accountId });
  });

  it("renaming an account to a case twin of another keeps its rows on the renamed account", async () => {
    const { accountId } = await services.accountService.createAccount("Checking", "cash");
    await services.accountService.createAccount("Visa", "credit");
    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-01', ?, 'Mine', -1, 'X')", [accountId]);
    // The service refuses such a rename; the repository underneath must still not move the rows.
    await new AccountRepository(db).updateAccount(accountId, { name: "visa" });
    expect((await keysByDescription()).Mine).to.equal(accountId);
  });

  it("while names are stored, seeding accounts links the rows, and undoing the seed unlinks them", async () => {
    await db.close();
    db = await openStoredNameDatabase("account-id-writers-seed", "INSERT INTO transactions (date, account, description, amount, category) VALUES ('2026-01-01', 'Legacy Bank', 'Legacy', -1, 'X')");
    services = createTestServices(db);
    expect((await keysByDescription()).Legacy).to.equal(null);

    const seeded = await services.accountService.seedAccountsFromTransactions();
    expect((await keysByDescription()).Legacy).to.equal(seeded.seededIds[0]);

    await services.accountService.unseedAccounts(seeded.seededIds);
    expect(await db.getAsync("SELECT account, account_id FROM transactions")).to.deep.equal({ account: "Legacy Bank", account_id: null });
  });

  it("while names are stored, a write stores its account's name, so a provider id stays unique per account", async () => {
    await db.close();
    db = await openStoredNameDatabase("account-id-writers-stored-name", `
      INSERT INTO accounts (id, name, account_type) VALUES (7, 'Checking', 'cash');
      INSERT INTO transactions (date, account, description, amount, category) VALUES ('2026-01-01', 'Gone Bank', 'Orphan', -1, 'X');
    `);
    const repo = new TransactionRepository(db);
    const synced = { date: "2026-02-01", account: " checking", description: "Synced", amount: -3, category: "X", external_id: "x1" };

    expect(await repo.insertTransactions([synced])).to.equal(1);
    expect(await repo.insertTransactions([{ ...synced, description: "Racing copy" }])).to.equal(0);
    expect(await db.getAsync("SELECT account, account_id FROM transactions WHERE description = 'Synced'")).to.deep.equal({ account: "Checking", account_id: 7 });
  });

  it("restoring a backup from before the key migrates it forward and links its rows", async () => {
    const backupPath = getTestDatabasePath("account-id-old-backup");
    const old = new BetterSqlite3(backupPath);
    await new MigrationRunner(old, MIGRATION_DIR, true).runMigrations({ targetVersion: 72 });
    old.exec(`
      INSERT INTO accounts (id, name, account_type) VALUES (41, 'Old Checking', 'cash');
      INSERT INTO transactions (date, account, description, amount, category) VALUES
        ('2025-06-01', ' old checking', 'From the backup', -20, 'X'),
        ('2025-06-02', 'Gone Bank', 'Backup orphan', -20, 'X');
    `);
    old.close();

    try {
      await db.restoreFromBackup(backupPath, { applyImmediately: true });
      await db.waitUntilReady();
      expect(await keysByDescription()).to.deep.equal({ "From the backup": 41, "Backup orphan": null });
    } finally {
      fs.rmSync(backupPath, { force: true });
    }
  });
});
