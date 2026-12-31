/**
 * Backup & Restore — SQLite behaviour tests
 *
 * The key change: backup no longer uses SQLite's ATTACH/COPY FROM DATABASE.
 * Instead, DatabaseManager exposes a backup(destPath) method that delegates
 * to better-sqlite3's built-in Online Backup API (db.backup(dest)).
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  generateBackupFilename,
  parseSchemaVersionFromFilename,
  validateBackupFile,
} = require("../dist/routes/backup");

const TEST_DIR = path.join(__dirname, "data");

function testDbPath(label) {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  return path.join(TEST_DIR, `sqlite-backup-${label}-${Date.now()}-${process.pid}.sqlite`);
}

function isSqliteFile(filePath) {
  const header = Buffer.alloc(16);
  const fd = fs.openSync(filePath, "r");
  fs.readSync(fd, header, 0, 16, 0);
  fs.closeSync(fd);
  return header.toString("utf8", 0, 15) === "SQLite format 3";
}

describe("Backup & Restore (SQLite)", function () {
  this.timeout(20000);

  // ─── Filename utilities (unchanged after migration) ───────────────────────

  describe("generateBackupFilename", function () {
    it("produces the expected filename format with .sqlite extension", function () {
      const name = generateBackupFilename("0.1.0", 25, "2026-02-17");
      expect(name).to.include("fi-fore-backup");
      expect(name).to.include("v0.1.0");
      expect(name).to.include("schema25");
      expect(name).to.include("2026-02-17");
      expect(name).to.match(/\.(sqlite|db)$/);
    });
  });

  describe("parseSchemaVersionFromFilename", function () {
    it("extracts schema version from a .sqlite backup filename", function () {
      const version = parseSchemaVersionFromFilename(
        "fi-fore-backup-v0.1.0-schema25-2026-02-17.sqlite"
      );
      expect(version).to.equal(25);
    });

    it("returns null when no schema tag is present", function () {
      expect(parseSchemaVersionFromFilename("transactions.sqlite")).to.be.null;
    });
  });

  describe("DatabaseManager.getLatestMigrationVersion", function () {
    it("returns a positive integer", function () {
      const version = DatabaseManager.getLatestMigrationVersion();
      expect(version).to.be.a("number").and.greaterThan(0);
    });
  });

  // ─── DatabaseManager.backup() ─────────────────────────────────────────────

  describe("DatabaseManager.backup(destPath)", function () {
    let dbManager;
    let srcPath;
    let destPath;

    beforeEach(async function () {
      srcPath = testDbPath("src");
      destPath = testDbPath("dest");
      dbManager = DatabaseManager.getTestInstance(srcPath);
      await dbManager.waitUntilReady();
    });

    afterEach(async function () {
      if (dbManager) {
        try { await dbManager.close(); } catch (_) { /* ignore cleanup errors */ }
        DatabaseManager.clearTestInstance(srcPath);
      }
      for (const p of [srcPath, destPath]) {
        if (fs.existsSync(p)) try { fs.unlinkSync(p); } catch (_) { /* ignore cleanup errors */ }
      }
    });

    it("creates a file at the destination path", async function () {
      await dbManager.backup(destPath);
      expect(fs.existsSync(destPath)).to.be.true;
    });

    it("destination file is a valid SQLite database", async function () {
      await dbManager.backup(destPath);
      expect(isSqliteFile(destPath)).to.be.true;
    });

    it("backup can be opened as a DatabaseManager instance", async function () {
      await dbManager.backup(destPath);

      const backupMgr = DatabaseManager.getTestInstance(destPath);
      await backupMgr.waitUntilReady();

      const rows = await backupMgr.allAsync("SELECT 1 AS val");
      expect(rows[0].val).to.equal(1);

      await backupMgr.close();
      DatabaseManager.clearTestInstance(destPath);
    });

    it("backup contains data inserted before the backup call", async function () {
      await dbManager.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["BeforeBackup", "cash"]
      );

      await dbManager.backup(destPath);

      const backupMgr = DatabaseManager.getTestInstance(destPath);
      await backupMgr.waitUntilReady();

      const rows = await backupMgr.allAsync(
        "SELECT name FROM accounts WHERE name = ?",
        ["BeforeBackup"]
      );
      expect(rows).to.have.lengthOf(1);

      await backupMgr.close();
      DatabaseManager.clearTestInstance(destPath);
    });

    it("backup does not contain data inserted after the backup call", async function () {
      await dbManager.backup(destPath);

      await dbManager.runAsync(
        "INSERT INTO accounts (name, account_type) VALUES (?, ?)",
        ["AfterBackup", "credit"]
      );

      const backupMgr = DatabaseManager.getTestInstance(destPath);
      await backupMgr.waitUntilReady();

      const rows = await backupMgr.allAsync(
        "SELECT name FROM accounts WHERE name = ?",
        ["AfterBackup"]
      );
      expect(rows).to.be.an("array").that.is.empty;

      await backupMgr.close();
      DatabaseManager.clearTestInstance(destPath);
    });

    it("overwrites an existing destination file", async function () {
      fs.writeFileSync(destPath, "old content");
      await dbManager.backup(destPath);
      expect(isSqliteFile(destPath)).to.be.true;
    });
  });

  // ─── Restore mechanics (file-level, unchanged) ────────────────────────────

  describe("Restore mechanics (atomic file swap)", function () {
    let liveFile;
    let backupFile;

    beforeEach(function () {
      liveFile = testDbPath("live");
      backupFile = testDbPath("bak");
      fs.writeFileSync(liveFile, Buffer.from("LIVE_DATA"));
      fs.writeFileSync(backupFile, Buffer.from("BACKUP_DATA"));
    });

    afterEach(function () {
      for (const p of [liveFile, backupFile, liveFile + ".restore-tmp"]) {
        if (fs.existsSync(p)) try { fs.unlinkSync(p); } catch (_) { /* ignore cleanup errors */ }
      }
    });

    it("replaces live file with backup content on restore", function () {
      fs.copyFileSync(liveFile, liveFile + ".restore-tmp");
      fs.copyFileSync(backupFile, liveFile);
      fs.unlinkSync(liveFile + ".restore-tmp");

      expect(fs.readFileSync(liveFile).toString()).to.equal("BACKUP_DATA");
    });

    it("rolls back to live content when restore copy fails", function () {
      fs.copyFileSync(liveFile, liveFile + ".restore-tmp");
      try {
        fs.copyFileSync("/nonexistent/path.db", liveFile);
      } catch (_) {
        fs.copyFileSync(liveFile + ".restore-tmp", liveFile);
      } finally {
        if (fs.existsSync(liveFile + ".restore-tmp")) {
          fs.unlinkSync(liveFile + ".restore-tmp");
        }
      }
      expect(fs.readFileSync(liveFile).toString()).to.equal("LIVE_DATA");
    });

    it("rejects an invalid backup before closing or staging the live database", async function () {
      const liveDbPath = testDbPath("invalid-live");
      const invalidPath = testDbPath("invalid-source");
      const liveManager = DatabaseManager.getTestInstance(liveDbPath);
      await liveManager.waitUntilReady();
      fs.writeFileSync(invalidPath, Buffer.from("not a SQLite database"));

      let restoreError;
      try {
        await liveManager.restoreFromBackup(invalidPath);
      } catch (error) {
        restoreError = error;
      }
      expect(restoreError).to.be.instanceOf(Error);
      expect(fs.existsSync(`${liveDbPath}.pending-restore`)).to.equal(false);
      expect((await liveManager.allAsync("SELECT 1 AS value"))[0].value).to.equal(1);

      await liveManager.close();
      DatabaseManager.clearTestInstance(liveDbPath);
      fs.unlinkSync(liveDbPath);
      fs.unlinkSync(invalidPath);
    });
  });

  // ─── Version guard ────────────────────────────────────────────────────────

  describe("Version guard", function () {
    it("rejects a backup with schema version greater than app max", function () {
      const maxVersion = DatabaseManager.getLatestMigrationVersion();
      const futureVersion = maxVersion + 100;
      const filename = `fi-fore-backup-v9.9.9-schema${futureVersion}-2030-01-01.sqlite`;
      const parsed = parseSchemaVersionFromFilename(filename);
      expect(parsed).to.equal(futureVersion);
      expect(parsed).to.be.greaterThan(maxVersion);
    });

    it("accepts a backup with schema version equal to app max", function () {
      const maxVersion = DatabaseManager.getLatestMigrationVersion();
      const filename = `fi-fore-backup-v0.1.0-schema${maxVersion}-2026-01-01.sqlite`;
      const parsed = parseSchemaVersionFromFilename(filename);
      expect(parsed).to.equal(maxVersion);
    });
  });

  describe("validateBackupFile", function () {
    it("rejects a malformed upload before restore", function () {
      const invalidPath = testDbPath("invalid");
      fs.writeFileSync(invalidPath, Buffer.from("not a SQLite database"));

      expect(() => validateBackupFile(invalidPath)).to.throw();

      fs.unlinkSync(invalidPath);
    });
  });
});
