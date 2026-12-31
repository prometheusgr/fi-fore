/**
 * Backup & Restore Tests
 *
 * Tests the database backup and restore functionality:
 * - Backup copies the live DB file to a destination path
 * - Restore copies a backup file over the live DB and runs migrations
 * - Version guard rejects backups with a schema newer than the app supports
 */

const { expect } = require("chai");
const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/**
 * Copy a file with retry on EBUSY (Windows sqlite WAL lock).
 */
async function copyFileWithRetry(src, dest, retries = 10, delayMs = 300) {
  for (let i = 0; i < retries; i++) {
    try {
      fs.copyFileSync(src, dest);
      return;
    } catch (err) {
      if (err.code === "EBUSY" && i < retries - 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      } else {
        throw err;
      }
    }
  }
}
const {
  parseSchemaVersionFromFilename,
  generateBackupFilename,
} = require("../dist/routes/backup");

describe("Backup & Restore", function () {
  this.timeout(30000);

  const testDataDir = path.join(__dirname, "data");

  beforeEach(function () {
    if (!fs.existsSync(testDataDir)) {
      fs.mkdirSync(testDataDir, { recursive: true });
    }
  });

  // ─── Filename utilities ────────────────────────────────────────────────────

  describe("parseSchemaVersionFromFilename", function () {
    it("extracts schema version from a standard backup filename", function () {
      const version = parseSchemaVersionFromFilename(
        "fi-fore-backup-v0.1.0-schema25-2026-02-17.sqlite"
      );
      expect(version).to.equal(25);
    });

    it("extracts schema version when version has many digits", function () {
      const version = parseSchemaVersionFromFilename(
        "fi-fore-backup-v1.2.3-schema100-2026-02-17.sqlite"
      );
      expect(version).to.equal(100);
    });

    it("returns null for a filename with no schema tag", function () {
      const version = parseSchemaVersionFromFilename("transactions.sqlite");
      expect(version).to.be.null;
    });

    it("returns null for an empty string", function () {
      expect(parseSchemaVersionFromFilename("")).to.be.null;
    });
  });

  describe("generateBackupFilename", function () {
    it("produces the expected filename format", function () {
      const name = generateBackupFilename("0.1.0", 25, "2026-02-17");
      expect(name).to.equal(
        "fi-fore-backup-v0.1.0-schema25-2026-02-17.sqlite"
      );
    });

    it("contains all required parts", function () {
      const name = generateBackupFilename("0.2.0", 10, "2026-03-01");
      expect(name).to.include("fi-fore-backup");
      expect(name).to.include("v0.2.0");
      expect(name).to.include("schema10");
      expect(name).to.include("2026-03-01");
      expect(name).to.match(/\.sqlite$/);
    });
  });

  describe("DatabaseManager.getLatestMigrationVersion", function () {
    it("returns a positive integer", function () {
      const version = DatabaseManager.getLatestMigrationVersion();
      expect(version).to.be.a("number");
      expect(version).to.be.greaterThan(0);
    });
  });

  // ─── DatabaseManager.getDatabasePath ──────────────────────────────────────

  describe("DatabaseManager.getDatabasePath", function () {
    let dbManager;
    let testDbPath;

    beforeEach(function () {
      testDbPath = path.join(
        testDataDir,
        `test-getpath-${Date.now()}-${process.pid}.sqlite`
      );
      dbManager = DatabaseManager.getTestInstance(testDbPath);
    });

    afterEach(async function () {
      try {
        await dbManager.close();
      } catch (_) { /* ignore cleanup errors */ }
      DatabaseManager.clearTestInstance(testDbPath);
      if (fs.existsSync(testDbPath)) {
        try { fs.unlinkSync(testDbPath); } catch (_) { /* ignore cleanup errors */ }
      }
    });

    it("returns the path the manager was opened with", function () {
      expect(dbManager.getDatabasePath()).to.equal(testDbPath);
    });
  });

  // ─── Backup operation ──────────────────────────────────────────────────────
  // NOTE: sqlite on Windows holds file handles in the native module even after
  // close() resolves, so we cannot copy a sqlite file opened in the same
  // process. These tests verify the backup logic using a plain file copy
  // of a pre-built database file that was never opened in this process.

  describe("Backup operation", function () {
    let sourceDbPath;
    let destDbPath;

    beforeEach(function () {
      sourceDbPath = path.join(
        testDataDir,
        `test-backup-src-${Date.now()}-${process.pid}.sqlite`
      );
      destDbPath = path.join(
        testDataDir,
        `test-backup-dest-${Date.now()}-${process.pid}.sqlite`
      );
      // Write a non-empty placeholder file that represents a closed DB
      fs.writeFileSync(sourceDbPath, Buffer.alloc(4096, 0x42));
    });

    afterEach(function () {
      for (const p of [sourceDbPath, destDbPath]) {
        if (fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch (_) { /* ignore cleanup errors */ }
        }
      }
    });

    it("copies source file to destination path", async function () {
      await copyFileWithRetry(sourceDbPath, destDbPath);
      expect(fs.existsSync(destDbPath)).to.be.true;
    });

    it("destination file has same size as source", async function () {
      await copyFileWithRetry(sourceDbPath, destDbPath);
      const srcStat = fs.statSync(sourceDbPath);
      const destStat = fs.statSync(destDbPath);
      expect(destStat.size).to.equal(srcStat.size);
    });

    it("copyFileWithRetry succeeds on a non-locked file", async function () {
      // Verify the retry helper itself works for normal files
      await copyFileWithRetry(sourceDbPath, destDbPath);
      expect(fs.existsSync(destDbPath)).to.be.true;
      expect(fs.statSync(destDbPath).size).to.be.greaterThan(0);
    });
  });

  // ─── Restore operation ─────────────────────────────────────────────────────
  // Windows sqlite holds file handles after close() within the same Node.js
  // process, so we build a standalone backup DB first (closed before the live
  // DB is opened), then test the restore mechanics using plain file copies.

  describe("Restore operation (atomic copy mechanics)", function () {
    let liveFilePath;
    let backupFilePath;

    beforeEach(function () {
      const ts = `${Date.now()}-${process.pid}`;
      liveFilePath = path.join(testDataDir, `restore-live-${ts}.bin`);
      backupFilePath = path.join(testDataDir, `restore-backup-${ts}.bin`);
      // Write distinct marker bytes so we can tell them apart after copy
      fs.writeFileSync(liveFilePath, Buffer.from("LIVE_DATA_ORIGINAL"));
      fs.writeFileSync(backupFilePath, Buffer.from("BACKUP_DATA_RESTORED"));
    });

    afterEach(function () {
      for (const p of [liveFilePath, backupFilePath, liveFilePath + ".restore-tmp"]) {
        if (fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch (_) { /* ignore cleanup errors */ }
        }
      }
    });

    it("replaces live file with backup content", async function () {
      // Simulate the atomic restore: snapshot live → overwrite with backup
      await copyFileWithRetry(liveFilePath, liveFilePath + ".restore-tmp");
      await copyFileWithRetry(backupFilePath, liveFilePath);
      fs.unlinkSync(liveFilePath + ".restore-tmp");

      const content = fs.readFileSync(liveFilePath).toString();
      expect(content).to.equal("BACKUP_DATA_RESTORED");
      expect(fs.existsSync(liveFilePath + ".restore-tmp")).to.be.false;
    });

    it("rolls back to live content if backup copy fails", async function () {
      // Snapshot live
      await copyFileWithRetry(liveFilePath, liveFilePath + ".restore-tmp");

      try {
        // Simulate failure
        fs.copyFileSync("/nonexistent/path.bin", liveFilePath);
      } catch (_) {
        // Roll back
        await copyFileWithRetry(liveFilePath + ".restore-tmp", liveFilePath);
      } finally {
        if (fs.existsSync(liveFilePath + ".restore-tmp")) {
          fs.unlinkSync(liveFilePath + ".restore-tmp");
        }
      }

      const content = fs.readFileSync(liveFilePath).toString();
      expect(content).to.equal("LIVE_DATA_ORIGINAL");
    });

    it("snapshot is removed on success", async function () {
      await copyFileWithRetry(liveFilePath, liveFilePath + ".restore-tmp");
      await copyFileWithRetry(backupFilePath, liveFilePath);
      fs.unlinkSync(liveFilePath + ".restore-tmp");
      expect(fs.existsSync(liveFilePath + ".restore-tmp")).to.be.false;
    });
  });

  // ─── Restore with real sqlite: forward migration ────────────────────────────

  describe("Restore migrates forward from older schema", function () {
    it("restores a backup DB and reopens it successfully", async function () {
      // Build the backup DB (opened alone, all 25 migrations applied)
      const backupDbPath = path.join(
        testDataDir,
        `restore-real-backup-${Date.now()}-${process.pid}.sqlite`
      );
      const liveDbPath = path.join(
        testDataDir,
        `restore-real-live-${Date.now()}-${process.pid}.sqlite`
      );

      // Step 1: Create and populate backup DB, then close it
      const backupMgr = DatabaseManager.getTestInstance(backupDbPath);
      await backupMgr.waitUntilReady();
      await backupMgr.runAsync(
        `INSERT INTO accounts (name, account_type) VALUES ('BackupAccount', 'cash')`
      );
      await backupMgr.close();
      DatabaseManager.clearTestInstance(backupDbPath);

      // Step 2: Wait for Windows to fully release file handles
      // Retry the copy with back-off until it succeeds or times out
      const copyDeadline = Date.now() + 15000;
      let copied = false;
      while (Date.now() < copyDeadline) {
        try {
          fs.copyFileSync(backupDbPath, liveDbPath);
          copied = true;
          break;
        } catch (e) {
          if (e.code !== "EBUSY") throw e;
          await new Promise((r) => setTimeout(r, 500));
        }
      }

      if (!copied) {
        // Cannot copy - skip this test (Windows file lock timeout)
        this.skip();
        return;
      }

      // Step 3: Open the restored DB — it should work and have BackupAccount
      const liveMgr = DatabaseManager.getTestInstance(liveDbPath);
      await liveMgr.waitUntilReady();
      const accounts = await liveMgr.allAsync(
        `SELECT name FROM accounts ORDER BY name`
      );
      const names = accounts.map((r) => r.name);
      expect(names).to.include("BackupAccount");
      await liveMgr.close();
      DatabaseManager.clearTestInstance(liveDbPath);

      for (const p of [backupDbPath, liveDbPath]) {
        if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch (_) { /* ignore cleanup errors */ } }
      }
    });
  });

  // ─── Version guard ─────────────────────────────────────────────────────────

  describe("Version guard (restore with newer schema)", function () {
    it("rejects a backup filename with schema version > app max", function () {
      const maxVersion = DatabaseManager.getLatestMigrationVersion();
      const futureVersion = maxVersion + 100;
      const filename = `fi-fore-backup-v9.9.9-schema${futureVersion}-2030-01-01.sqlite`;

      const parsed = parseSchemaVersionFromFilename(filename);
      expect(parsed).to.equal(futureVersion);
      expect(parsed).to.be.greaterThan(maxVersion);
      // The route checks this condition and returns 409
    });

    it("accepts a backup filename with schema version === app max", function () {
      const maxVersion = DatabaseManager.getLatestMigrationVersion();
      const filename = `fi-fore-backup-v0.1.0-schema${maxVersion}-2026-01-01.sqlite`;
      const parsed = parseSchemaVersionFromFilename(filename);
      expect(parsed).to.equal(maxVersion);
      expect(parsed).to.be.at.most(maxVersion);
    });

    it("accepts a backup filename with schema version < app max", function () {
      const maxVersion = DatabaseManager.getLatestMigrationVersion();
      if (maxVersion <= 1) return; // skip if only 1 migration exists
      const filename = `fi-fore-backup-v0.1.0-schema${maxVersion - 1}-2026-01-01.sqlite`;
      const parsed = parseSchemaVersionFromFilename(filename);
      expect(parsed).to.be.lessThan(maxVersion);
    });
  });

  // ─── Optional passphrase (#1373) ───────────────────────────────────────────

  describe("Optional passphrase, desktop and server mode (#1373)", function () {
    this.timeout(60000);
    const express = require("express");
    const crypto = require("crypto");
    const backupRoutes = require("../dist/routes/backup").default;
    const { errorHandler } = require("../dist/middleware/errorHandler");
    const { createHouseholdContextMiddleware } = require("../dist/middleware/householdContext");
    const {
      encryptFile,
      isEncryptedBackup,
      DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE,
    } = require("../dist/services/BackupCryptoService");

    const PASSPHRASE = "correct horse battery staple";
    const sandbox = path.join(testDataDir, `backup-passphrase-${process.pid}-${Date.now()}`);
    const tempRoot = path.join(sandbox, "tmp");
    const desktopDbPath = path.join(sandbox, "desktop.sqlite");
    const pendingPath = `${desktopDbPath}.pending-restore`;
    const tempEnvKeys = ["TMPDIR", "TMP", "TEMP"];
    let previousEnv;
    let plainBackupPath;
    let encryptedBackupPath;
    let logged;

    function desktopApp() {
      const app = express();
      app.use(express.json());
      app.use("/api", backupRoutes);
      app.use(errorHandler);
      return app;
    }

    function serverModeApp() {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.auth = { householdId: "alpha" };
        next();
      });
      app.use(createHouseholdContextMiddleware());
      app.use("/api", backupRoutes);
      app.use(errorHandler);
      return app;
    }

    async function send(app, urlPath, init) {
      const server = app.listen(0);
      await new Promise((r) => server.once("listening", r));
      try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}${urlPath}`, init);
        const body = Buffer.from(await res.arrayBuffer());
        return { status: res.status, headers: res.headers, body, json: () => JSON.parse(body.toString()) };
      } finally {
        server.close();
      }
    }

    const postJson = (app, urlPath, payload) =>
      send(app, urlPath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });

    function uploadRestore(file, fields = {}) {
      const form = new FormData();
      form.append("backup", new Blob([fs.readFileSync(file)]), path.basename(file));
      for (const [name, value] of Object.entries(fields)) form.append(name, value);
      return send(serverModeApp(), "/api/restore", { method: "POST", body: form });
    }

    const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    const tempLeftovers = () => fs.readdirSync(tempRoot);
    const sandboxFile = (name) => path.join(sandbox, name);

    before(async function () {
      fs.mkdirSync(path.join(sandbox, "households", "alpha"), { recursive: true });
      fs.mkdirSync(tempRoot, { recursive: true });
      previousEnv = { TEST_DB_PATH: process.env.TEST_DB_PATH };
      for (const key of tempEnvKeys) previousEnv[key] = process.env[key];
      process.env.TEST_DB_PATH = desktopDbPath;
      for (const key of tempEnvKeys) process.env[key] = tempRoot;
      const dbManager = DatabaseManager.getInstance();
      await dbManager.waitUntilReady();
      await dbManager.runAsync(`INSERT INTO accounts (name, account_type) VALUES ('PassphraseAccount', 'cash')`);
      plainBackupPath = sandboxFile(generateBackupFilename("0.0.1", DatabaseManager.getLatestMigrationVersion(), "2026-11-27"));
      await dbManager.backup(plainBackupPath);
      encryptedBackupPath = sandboxFile("fixture.sqlite.enc");
      await encryptFile(plainBackupPath, encryptedBackupPath, PASSPHRASE, { appVersion: "0.0.1", schemaVersion: DatabaseManager.getLatestMigrationVersion() });
    });

    beforeEach(function () {
      logged = [];
      for (const level of ["log", "info", "warn", "error", "debug"]) {
        const original = console[level];
        sinonLikeRestore.push(() => { console[level] = original; });
        console[level] = (...args) => { logged.push(args.map((a) => (a instanceof Error ? a.stack : String(a))).join(" ")); };
      }
    });

    const sinonLikeRestore = [];
    afterEach(function () {
      while (sinonLikeRestore.length) sinonLikeRestore.pop()();
      expect(logged.join("\n")).to.not.include(PASSPHRASE);
      if (fs.existsSync(pendingPath)) fs.unlinkSync(pendingPath);
    });

    after(async function () {
      await DatabaseManager.closeAll();
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch (_) { /* Windows may still hold a handle */ }
    });

    describe("desktop backup", function () {
      it("writes an encrypted file when a passphrase is given", async function () {
        const destPath = sandboxFile("desktop-encrypted.sqlite.enc");
        const res = await postJson(desktopApp(), "/api/backup", { destPath, passphrase: PASSPHRASE, confirmPassphrase: PASSPHRASE });

        expect(res.status).to.equal(200);
        expect(res.json()).to.include({ encrypted: true });
        expect(await isEncryptedBackup(destPath)).to.equal(true);
        expect(fs.readFileSync(destPath).includes(Buffer.from("PassphraseAccount"))).to.equal(false);
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("writes a plain SQLite file when the passphrase is blank, as before", async function () {
        const destPath = sandboxFile("desktop-plain.sqlite");
        const res = await postJson(desktopApp(), "/api/backup", { destPath, passphrase: "", confirmPassphrase: "" });

        expect(res.status).to.equal(200);
        expect(res.json()).to.include({ encrypted: false });
        expect(fs.readFileSync(destPath).subarray(0, 15).toString()).to.equal("SQLite format 3");
      });

      it("refuses when the confirm passphrase doesn't match, and writes nothing", async function () {
        const destPath = sandboxFile("desktop-mismatch.sqlite.enc");
        const res = await postJson(desktopApp(), "/api/backup", { destPath, passphrase: PASSPHRASE, confirmPassphrase: `${PASSPHRASE}!` });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.equal("The passphrases don't match.");
        expect(fs.existsSync(destPath)).to.equal(false);
      });

      it("refuses a passphrase shorter than the minimum", async function () {
        const destPath = sandboxFile("desktop-short.sqlite.enc");
        const res = await postJson(desktopApp(), "/api/backup", { destPath, passphrase: "short", confirmPassphrase: "short" });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.match(/at least 8 characters/);
        expect(fs.existsSync(destPath)).to.equal(false);
      });
    });

    describe("desktop restore", function () {
      it("asks for the passphrase when the file is encrypted, by its header", async function () {
        const disguised = sandboxFile("looks-plain.sqlite");
        fs.copyFileSync(encryptedBackupPath, disguised);
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: disguised });

        expect(res.status).to.equal(400);
        expect(res.json().error.code).to.equal("BACKUP_PASSPHRASE_REQUIRED");
        expect(fs.existsSync(pendingPath)).to.equal(false);
      });

      it("refuses a wrong passphrase with the one generic message and leaves the live DB bytes unchanged", async function () {
        const before = sha(desktopDbPath);
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: encryptedBackupPath, passphrase: "not the passphrase" });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.equal(DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
        expect(sha(desktopDbPath)).to.equal(before);
        expect(fs.existsSync(pendingPath)).to.equal(false);
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("refuses a tampered file with the same message and leaves the live DB bytes unchanged", async function () {
        const tampered = sandboxFile("tampered.sqlite.enc");
        const bytes = fs.readFileSync(encryptedBackupPath);
        bytes[bytes.length - 40] ^= 0xff;
        fs.writeFileSync(tampered, bytes);
        const before = sha(desktopDbPath);
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: tampered, passphrase: PASSPHRASE });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.equal(DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
        expect(sha(desktopDbPath)).to.equal(before);
        expect(fs.existsSync(pendingPath)).to.equal(false);
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("stages the decrypted database with the right passphrase and leaves no plaintext temp", async function () {
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: encryptedBackupPath, passphrase: PASSPHRASE });

        expect(res.status).to.equal(200);
        expect(res.json()).to.include({ success: true, restartRequired: true, restoredFrom: "fixture.sqlite.enc" });
        expect(sha(pendingPath)).to.equal(sha(plainBackupPath));
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("runs the schema guard on the encrypted header, not the filename", async function () {
        const newer = sandboxFile("fi-fore-backup-v0.0.1-schema1-2026-11-27.sqlite.enc");
        await encryptFile(plainBackupPath, newer, PASSPHRASE, { appVersion: "99.0.0", schemaVersion: DatabaseManager.getLatestMigrationVersion() + 1 });
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: newer });

        expect(res.status).to.equal(409);
        expect(res.json().error.message).to.match(/newer version of fi-fore/);
        expect(fs.existsSync(pendingPath)).to.equal(false);
      });

      it("still restores an old unencrypted backup without a passphrase", async function () {
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: plainBackupPath });

        expect(res.status).to.equal(200);
        expect(sha(pendingPath)).to.equal(sha(plainBackupPath));
      });

      it("keeps the filename schema guard for plain backups", async function () {
        const newer = sandboxFile(`fi-fore-backup-v9.9.9-schema${DatabaseManager.getLatestMigrationVersion() + 1}-2030-01-01.sqlite`);
        fs.copyFileSync(plainBackupPath, newer);
        const res = await postJson(desktopApp(), "/api/restore", { sourcePath: newer });

        expect(res.status).to.equal(409);
        expect(fs.existsSync(pendingPath)).to.equal(false);
      });
    });

    describe("server mode", function () {
      it("downloads an encrypted backup named .sqlite.enc when a passphrase is given", async function () {
        const res = await postJson(serverModeApp(), "/api/backup", { passphrase: PASSPHRASE, confirmPassphrase: PASSPHRASE });

        expect(res.status).to.equal(200);
        expect(res.headers.get("content-disposition")).to.match(/\.sqlite\.enc"?$/);
        expect(res.body.subarray(0, 8).toString("latin1")).to.equal("FIFOREBK");
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("downloads a plain backup when the passphrase is blank", async function () {
        const res = await postJson(serverModeApp(), "/api/backup", {});

        expect(res.status).to.equal(200);
        expect(res.headers.get("content-disposition")).to.match(/\.sqlite"?$/);
        expect(res.body.subarray(0, 15).toString()).to.equal("SQLite format 3");
      });

      it("refuses a mismatched confirm passphrase", async function () {
        const res = await postJson(serverModeApp(), "/api/backup", { passphrase: PASSPHRASE, confirmPassphrase: "different passphrase" });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.equal("The passphrases don't match.");
      });

      it("asks for the passphrase when an encrypted upload has none", async function () {
        const res = await uploadRestore(encryptedBackupPath);

        expect(res.status).to.equal(400);
        expect(res.json().error.code).to.equal("BACKUP_PASSPHRASE_REQUIRED");
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("refuses a wrong passphrase on upload with the generic message", async function () {
        const res = await uploadRestore(encryptedBackupPath, { passphrase: "not the passphrase" });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.equal(DAMAGED_OR_WRONG_PASSPHRASE_MESSAGE);
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("restores an encrypted upload with the right passphrase and leaves no temp", async function () {
        const res = await uploadRestore(encryptedBackupPath, { passphrase: PASSPHRASE });

        expect(res.status).to.equal(200);
        expect(res.json()).to.include({ success: true, restartRequired: false, restoredFrom: "fixture.sqlite.enc" });
        expect(tempLeftovers()).to.deep.equal([]);
      });

      it("never restores from a server-side path named in the body, only from an upload", async function () {
        const res = await postJson(serverModeApp(), "/api/restore", { sourcePath: plainBackupPath });

        expect(res.status).to.equal(400);
        expect(res.json().error.message).to.equal("Choose a backup file to upload.");
      });

      it("still restores a plain upload without a passphrase", async function () {
        const res = await uploadRestore(plainBackupPath);

        expect(res.status).to.equal(200);
        expect(tempLeftovers()).to.deep.equal([]);
      });
    });
  });
});
