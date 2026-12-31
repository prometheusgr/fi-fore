const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("Database recovery actions", function () {
  this.timeout(20000);

  let testRoot;
  let dbPath;

  function uniqueRoot() {
    return path.join(
      process.cwd(),
      "test",
      "data",
      `recovery-${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}`,
    );
  }

  beforeEach(() => {
    testRoot = uniqueRoot();
    dbPath = path.join(testRoot, "data", "production.sqlite");
    fs.mkdirSync(testRoot, { recursive: true });
    DatabaseManager.resetInstance();
  });

  afterEach(async () => {
    try {
      const instance = DatabaseManager.getInstance();
      await instance.close();
    } catch (error) {
      void error;
    }

    DatabaseManager.resetInstance();

    if (fs.existsSync(testRoot)) {
      try {
        fs.rmSync(testRoot, { recursive: true, force: true });
      } catch (error) {
        void error;
      }
    }
  });

  it("resetInstanceToPath keeps production semantics", async () => {
    const manager = DatabaseManager.resetInstanceToPath(dbPath);

    expect(manager.isTest()).to.equal(false);

    await manager.waitUntilReady();
    await manager.runAsync("CREATE TABLE IF NOT EXISTS backup_test (id INTEGER)");

    const backup = await manager.createAutomaticBackup(5);
    expect(backup.created).to.equal(true);
    expect(backup.backupPath).to.be.a("string");
    expect(fs.existsSync(backup.backupPath)).to.equal(true);
    expect(path.basename(backup.backupPath)).to.match(/^auto-close-/);

    await manager.close();
  });

  it("restoreFromBackup stages pending restore and WAL", async () => {
    const manager = DatabaseManager.resetInstanceToPath(dbPath);
    await manager.waitUntilReady();

    const sourcePath = path.join(testRoot, "manual-backup.sqlite");
    await manager.backup(sourcePath);

    const restore = await manager.restoreFromBackup(sourcePath);

    expect(restore.pendingPath).to.equal(`${dbPath}.pending-restore`);
    expect(restore.restoredFrom).to.equal(sourcePath);
    expect(fs.existsSync(restore.pendingPath)).to.equal(true);

    expect(fs.readFileSync(restore.pendingPath, { encoding: "utf8" })).to.include(
      "SQLite format 3",
    );
    expect(fs.existsSync(dbPath)).to.equal(true);
  });

  it("restoreLatestAutoBackup restores newest auto backup", async () => {
    const manager = DatabaseManager.resetInstanceToPath(dbPath);
    await manager.waitUntilReady();
    const autoDir = manager.getAutoBackupDirectory();
    fs.mkdirSync(autoDir, { recursive: true });

    const older = path.join(autoDir, "auto-close-older.sqlite");
    const newer = path.join(autoDir, "auto-close-newer.sqlite");
    await manager.backup(older);
    await manager.backup(newer);

    const oldTime = new Date(Date.now() - 5000);
    const newTime = new Date(Date.now() - 1000);
    fs.utimesSync(older, oldTime, oldTime);
    fs.utimesSync(newer, newTime, newTime);

    const restore = await manager.restoreLatestAutoBackup();

    expect(restore.restoredFrom).to.equal(newer);
    expect(fs.existsSync(restore.pendingPath)).to.equal(true);
    expect(fs.readFileSync(restore.pendingPath, { encoding: "utf8" })).to.include(
      "SQLite format 3",
    );
  });

  it("archiveWalAndRemove archives WAL and removes active WAL", async () => {
    const manager = DatabaseManager.resetInstanceToPath(dbPath);

    fs.writeFileSync(dbPath, Buffer.from("LIVE_DB"));
    const walPath = `${dbPath}-wal`;
    fs.writeFileSync(walPath, Buffer.from("LIVE_WAL"));

    const result = await manager.archiveWalAndRemove();

    expect(result.archived).to.equal(true);
    expect(result.archivedPath).to.be.a("string");
    expect(fs.existsSync(result.archivedPath)).to.equal(true);
    expect(fs.existsSync(walPath)).to.equal(false);
    expect(fs.readFileSync(result.archivedPath).toString()).to.equal(
      "LIVE_WAL",
    );
  });

  it("getStartupDiagnostics exposes latest auto backup metadata", async () => {
    const manager = DatabaseManager.resetInstanceToPath(dbPath);
    const autoDir = manager.getAutoBackupDirectory();
    fs.mkdirSync(autoDir, { recursive: true });

    fs.writeFileSync(dbPath, Buffer.from("LIVE_DB"));
    const backupPath = path.join(autoDir, "auto-close-one.sqlite");
    fs.writeFileSync(backupPath, Buffer.from("AUTO"));

    const diagnostics = manager.getStartupDiagnostics();

    expect(diagnostics.dbPath).to.equal(dbPath);
    expect(diagnostics.autoBackupDir).to.equal(autoDir);
    expect(diagnostics.latestAutoBackupPath).to.equal(backupPath);
    expect(diagnostics.latestAutoBackupTime).to.be.a("string");
  });
});
