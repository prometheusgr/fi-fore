/**
 * DatabaseManager — SQLite behaviour tests
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

const TEST_DIR = path.join(__dirname, "data");

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `sqlite-mgr-${label}-${Date.now()}-${process.pid}.sqlite`);
}

describe("DatabaseManager (SQLite)", function () {
  this.timeout(20000);

  let dbManager;
  let dbPath;

  beforeEach(async function () {
    dbPath = testDbPath("core");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
  });

  afterEach(async function () {
    if (dbManager) {
      try { await dbManager.close(); } catch (_) { /* ignore cleanup errors */ }
      DatabaseManager.clearTestInstance(dbPath);
    }
    for (const p of fs.readdirSync(TEST_DIR).filter(f => f.startsWith("sqlite-mgr-") && f.endsWith(".sqlite"))) {
      try { fs.unlinkSync(path.join(TEST_DIR, p)); } catch (_) { /* ignore cleanup errors */ }
    }
  });

  // ─── WAL mode ──────────────────────────────────────────────────────────────

  describe("WAL mode", function () {
    it("enables WAL journal mode on open", async function () {
      const rows = await dbManager.allAsync("PRAGMA journal_mode");
      expect(rows[0].journal_mode).to.equal("wal");
    });
  });

  // ─── runAsync ──────────────────────────────────────────────────────────────

  describe("runAsync", function () {
    it("inserts a row without error", async function () {
      await dbManager.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["RunAsyncAccount", "cash"]
      );
      const rows = await dbManager.allAsync(
        "SELECT name FROM accounts WHERE name = ?",
        ["RunAsyncAccount"]
      );
      expect(rows).to.have.lengthOf(1);
    });

    it("updates rows", async function () {
      await dbManager.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["UpdateTarget", "cash"]
      );
      await dbManager.runAsync(
        "UPDATE accounts SET account_type = ? WHERE name = ?",
        ["credit", "UpdateTarget"]
      );
      const rows = await dbManager.allAsync(
        "SELECT account_type FROM accounts WHERE name = ?",
        ["UpdateTarget"]
      );
      expect(rows[0].account_type).to.equal("credit");
    });

    it("throws on invalid SQL", async function () {
      try {
        await dbManager.runAsync("THIS IS NOT VALID SQL");
        expect.fail("Should have thrown");
      } catch (err) {
        expect(err).to.exist;
      }
    });
  });

  // ─── allAsync ──────────────────────────────────────────────────────────────

  describe("allAsync", function () {
    beforeEach(async function () {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["A1", "cash"]);
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["A2", "credit"]);
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["A3", "cash"]);
    });

    it("returns all matching rows", async function () {
      const rows = await dbManager.allAsync(
        "SELECT name FROM accounts WHERE account_type = ? ORDER BY name",
        ["cash"]
      );
      expect(rows).to.have.lengthOf(2);
      expect(rows[0].name).to.equal("A1");
      expect(rows[1].name).to.equal("A3");
    });

    it("returns empty array when nothing matches", async function () {
      const rows = await dbManager.allAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["__nonexistent__"]
      );
      expect(rows).to.be.an("array").that.is.empty;
    });
  });

  // ─── getAsync ──────────────────────────────────────────────────────────────

  describe("getAsync", function () {
    beforeEach(async function () {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["G1", "cash"]);
    });

    it("returns the first matching row", async function () {
      const row = await dbManager.getAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["G1"]
      );
      expect(row).to.exist;
      expect(row.name).to.equal("G1");
    });

    it("returns null when no row matches", async function () {
      const row = await dbManager.getAsync(
        "SELECT * FROM accounts WHERE name = ?",
        ["__nonexistent__"]
      );
      expect(row).to.be.null;
    });
  });

  // ─── executeTransaction ────────────────────────────────────────────────────

  describe("executeTransaction", function () {
    it("commits all operations on success", async function () {
      await dbManager.executeTransaction(async (db) => {
        await db.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["TxOk1", "cash"]);
        await db.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["TxOk2", "credit"]);
      });

      const rows = await dbManager.allAsync(
        "SELECT name FROM accounts WHERE name LIKE 'TxOk%' ORDER BY name"
      );
      expect(rows).to.have.lengthOf(2);
    });

    it("rolls back all operations on error", async function () {
      try {
        await dbManager.executeTransaction(async (db) => {
          await db.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", ["TxFail", "cash"]);
          throw new Error("Forced rollback");
        });
      } catch (_) { /* ignore cleanup errors */ }

      const rows = await dbManager.allAsync(
        "SELECT name FROM accounts WHERE name = ?",
        ["TxFail"]
      );
      expect(rows).to.be.an("array").that.is.empty;
    });

    it("re-throws the original error", async function () {
      let caught;
      try {
        await dbManager.executeTransaction(async () => {
          throw new Error("original error");
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).to.exist;
      expect(caught.message).to.equal("original error");
    });
  });

  // ─── Database file ─────────────────────────────────────────────────────────

  describe("Database file", function () {
    it("creates a file at the configured path", function () {
      expect(fs.existsSync(dbPath)).to.be.true;
    });

    it("file begins with the SQLite magic bytes", function () {
      const header = Buffer.alloc(16);
      const fd = fs.openSync(dbPath, "r");
      fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      // SQLite databases always start with "SQLite format 3\0"
      expect(header.toString("utf8", 0, 15)).to.equal("SQLite format 3");
    });

    it("getDatabasePath returns the configured path", function () {
      expect(dbManager.getDatabasePath()).to.equal(dbPath);
    });
  });

  // ─── backup ────────────────────────────────────────────────────────────────

  describe("backup", function () {
    let destPath;

    beforeEach(function () {
      destPath = testDbPath("backup-dest");
    });

    afterEach(function () {
      if (fs.existsSync(destPath)) {
        try { fs.unlinkSync(destPath); } catch (_) { /* ignore cleanup errors */ }
      }
    });

    it("creates a file at the destination path", async function () {
      await dbManager.backup(destPath);
      expect(fs.existsSync(destPath)).to.be.true;
    });

    it("destination file is a valid SQLite database", async function () {
      await dbManager.backup(destPath);
      const header = Buffer.alloc(16);
      const fd = fs.openSync(destPath, "r");
      fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      expect(header.toString("utf8", 0, 15)).to.equal("SQLite format 3");
    });

    it("backup contains data inserted before the backup call", async function () {
      await dbManager.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["BackupData", "cash"]
      );
      await dbManager.backup(destPath);

      const backupMgr = DatabaseManager.getTestInstance(destPath);
      await backupMgr.waitUntilReady();

      const rows = await backupMgr.allAsync(
        "SELECT name FROM accounts WHERE name = ?",
        ["BackupData"]
      );
      expect(rows).to.have.lengthOf(1);

      await backupMgr.close();
      DatabaseManager.clearTestInstance(destPath);
    });
  });
});
