// #1724: transactions keep only the account key; the drop waits while a stored name has no account, destroying nothing.
const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { createTestServices, getTestDatabasePath } = require("./helpers/testDatabase");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const DROP_VERSION = 76;

const columns = (db) => db.prepare("PRAGMA table_info(transactions)").all().map((c) => c.name);
const applied = (db) => db.prepare("SELECT version FROM schema_migrations").all().map((r) => r.version);
const quiet = async (fn) => {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.warn = warn;
  }
};
const migrate = (db, options) => quiet(() => new MigrationRunner(db, MIGRATION_DIR, true).runMigrations(options));

describe("Migration 076: drop transactions.account (#1724)", function () {
  this.timeout(30000);

  describe("on its own", () => {
    let db;
    beforeEach(() => {
      db = new BetterSqlite3(":memory:");
      db.pragma("foreign_keys = ON");
    });
    afterEach(() => db.close());

    it("leaves a new household with the key only, and a provider id unique per account", async () => {
      const result = await migrate(db);

      expect(result.blocked).to.deep.equal([]);
      expect(columns(db)).to.not.include("account");
      expect(columns(db)).to.include("account_id");
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
      db.exec("INSERT INTO transactions (date, account_id, description, amount, external_id) VALUES ('2026-01-01', 1, 'A', 1, 'x1')");
      expect(() => db.exec("INSERT INTO transactions (date, account_id, description, amount, external_id) VALUES ('2026-01-02', 1, 'B', 1, 'x1')")).to.throw(/UNIQUE/);
    });

    it("waits while a stored name has no account, keeping the column and every row", async () => {
      await migrate(db, { targetVersion: 74 });
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash');
        INSERT INTO transactions (id, date, account, description, amount) VALUES
          (10, '2026-01-01', 'Checking', 'Linked', 1),
          (11, '2026-01-02', 'Gone Bank', 'Orphan', 2),
          (12, '2026-01-03', '', 'Account-less', 3);
      `);

      const result = await migrate(db);

      expect(result.success).to.equal(true);
      expect(result.blocked.map((b) => b.version)).to.deep.equal([DROP_VERSION]);
      expect(result.blocked[0].reason).to.match(/create it from the notice on Accounts/);
      expect(applied(db)).to.include(75).and.not.include(DROP_VERSION);
      expect(columns(db)).to.include("account");
      expect(db.prepare("SELECT id, account, account_id FROM transactions ORDER BY id").all()).to.deep.equal([
        { id: 10, account: "Checking", account_id: 1 },
        { id: 11, account: "Gone Bank", account_id: null },
        { id: 12, account: "", account_id: null },
      ]);
    });

    it("drops the name once the orphan's account exists, keeping the link", async () => {
      await migrate(db, { targetVersion: 74 });
      db.exec("INSERT INTO transactions (id, date, account, description, amount) VALUES (11, '2026-01-02', 'Gone Bank', 'Orphan', 2)");
      await migrate(db);

      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (5, 'Gone Bank', 'cash')");
      const result = await migrate(db);

      expect(result.blocked).to.deep.equal([]);
      expect(columns(db)).to.not.include("account");
      expect(db.prepare("SELECT t.id, a.name FROM transactions t JOIN accounts a ON a.id = t.account_id").all()).to.deep.equal([{ id: 11, name: "Gone Bank" }]);
    });

    it("links a name padded with a tab, CR or NBSP instead of waiting on it (#1799)", async () => {
      await migrate(db, { targetVersion: 74 });
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash');
        INSERT INTO transactions (id, date, account, description, amount) VALUES
          (20, '2026-01-01', 'Checking' || char(13), 'CR', 1),
          (21, '2026-01-01', char(9) || 'checking' || char(160), 'Tab and NBSP', 1);
      `);

      const result = await migrate(db);

      expect(result.blocked).to.deep.equal([]);
      expect(db.prepare("SELECT id, account_id FROM transactions ORDER BY id").all()).to.deep.equal([
        { id: 20, account_id: 1 },
        { id: 21, account_id: 1 },
      ]);
    });
  });

  describe("while the drop waits", () => {
    let db;
    beforeEach(async () => {
      db = new BetterSqlite3(":memory:");
      db.pragma("foreign_keys = ON");
      await migrate(db, { targetVersion: 74 });
    });
    afterEach(() => db.close());

    it("075 keeps a linked row on its account even when both carry the same padding", async () => {
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking' || char(13), 'cash');
        INSERT INTO transactions (id, date, account, description, amount) VALUES (30, '2026-01-01', 'Checking' || char(13), 'Seeded', 1);
      `);
      expect(db.prepare("SELECT account_id FROM transactions").get().account_id).to.equal(1);

      await migrate(db, { targetVersion: 75 });

      expect(db.prepare("SELECT account_id FROM transactions").get().account_id).to.equal(1);
      expect(db.prepare("SELECT name FROM accounts").get().name).to.equal("Checking");
    });

    it("075 trims every kind of Unicode space from an unlinked name, so its account links it", async () => {
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Savings', 'cash');
        INSERT INTO transactions (id, date, account, description, amount) VALUES (31, '2026-01-01', 'Savings' || char(12288) || char(8239), 'Ideographic', 1);
      `);

      await migrate(db, { targetVersion: 75 });

      expect(db.prepare("SELECT account, account_id FROM transactions").get()).to.deep.equal({ account: "Savings", account_id: 1 });
    });

    it("075 trims a padded unlinked row even when the trimmed name repeats a provider id, so the drop never waits on it", async () => {
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash');
        INSERT INTO transactions (id, date, account, description, amount, external_id) VALUES
          (32, '2026-01-01', 'Checking', 'Linked copy', 1, 'x1'),
          (33, '2026-01-01', 'Checking' || char(9), 'Padded copy', 1, 'x1'),
          (34, '2026-01-02', 'Gone' || char(13), 'Padded orphan', 1, 'x2'),
          (35, '2026-01-02', 'Gone' || char(160), 'Second padded orphan', 1, 'x2');
      `);

      await migrate(db, { targetVersion: 75 });

      expect(db.prepare("SELECT id, account, account_id, external_id FROM transactions ORDER BY id").all()).to.deep.equal([
        { id: 32, account: "Checking", account_id: 1, external_id: "x1" },
        { id: 33, account: "Checking", account_id: 1, external_id: null },
        { id: 34, account: "Gone", account_id: null, external_id: "x2" },
        { id: 35, account: "Gone", account_id: null, external_id: null },
      ]);
    });

    it("a renamed account keeps its rows when a new account takes its old name", async () => {
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash');
        INSERT INTO transactions (id, date, account, description, amount) VALUES
          (40, '2026-01-01', 'Checking', 'Mine', 1),
          (41, '2026-01-01', 'Gone Bank', 'Keeps the drop waiting', 1);
      `);
      await migrate(db);
      db.exec("UPDATE accounts SET name = 'Main' WHERE id = 1");
      db.exec("INSERT INTO accounts (id, name, account_type) VALUES (2, 'Checking', 'cash')");
      db.exec("DELETE FROM accounts WHERE id = 2");

      expect(db.prepare("SELECT account_id FROM transactions WHERE id = 40").get().account_id).to.equal(1);
    });

    it("076 keeps both copies of a twice-synced provider id, clearing the id on the later one, instead of waiting", async () => {
      db.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash');
        INSERT INTO transactions (id, date, account, description, amount, external_id) VALUES
          (50, '2026-01-01', 'Checking', 'First', 1, 'x1'),
          (51, '2026-01-01', 'checking', 'Second', 1, 'x1');
      `);

      const result = await migrate(db);

      expect(result.blocked).to.deep.equal([]);
      expect(db.prepare("SELECT id, account_id, external_id FROM transactions ORDER BY id").all()).to.deep.equal([
        { id: 50, account_id: 1, external_id: "x1" },
        { id: 51, account_id: 1, external_id: null },
      ]);
    });
  });

  describe("restoring an older backup with an orphan", () => {
    let db;
    let backupPath;

    beforeEach(async () => {
      backupPath = getTestDatabasePath("drop-account-old-backup");
      const old = new BetterSqlite3(backupPath);
      await migrate(old, { targetVersion: 72 });
      old.exec(`
        INSERT INTO accounts (id, name, account_type) VALUES (41, 'Old Checking', 'cash');
        INSERT INTO transactions (id, date, account, description, amount, category) VALUES
          (1, '2025-06-01', 'Old Checking', 'Linked', -20, 'X'),
          (2, '2025-06-02', 'Gone Bank', 'Orphan', -30, 'X');
      `);
      old.close();
      db = DatabaseManager.getTestInstance(getTestDatabasePath("drop-account-restore"));
      await quiet(() => db.waitUntilReady());
    });

    afterEach(async () => {
      if (db) await db.close();
      fs.rmSync(backupPath, { force: true });
    });

    it("opens on the older schema, shows the orphan's name, and finishes once its account is created", async () => {
      await quiet(async () => {
        await db.restoreFromBackup(backupPath, { applyImmediately: true });
        await db.waitUntilReady();
      });
      const services = createTestServices(db);

      expect(db.getLastRunMigrationsBlocked().map((b) => b.version)).to.deep.equal([DROP_VERSION]);
      expect(await db.storesAccountNames()).to.equal(true);
      expect((await services.transactionService.getTransactionById(2)).account).to.equal("Gone Bank");
      expect(await services.accountService.getUnlinkedAccountNames()).to.deep.equal([{ name: "Gone Bank", count: 1 }]);

      await services.accountService.createAccount("Gone Bank", "cash");
      await quiet(async () => {
        await db.close();
        await db.waitUntilReady();
      });

      expect(db.getLastRunMigrationsBlocked()).to.deep.equal([]);
      expect(await db.storesAccountNames()).to.equal(false);
      const reopened = createTestServices(db);
      expect((await reopened.transactionService.getTransactionById(2)).account).to.equal("Gone Bank");
      expect((await reopened.transactionService.getTransactionById(1)).account).to.equal("Old Checking");
    });
  });
});
