const { expect } = require("chai");
const sinon = require("sinon");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  RECOVERY_CHANNELS,
  createRecoveryHandlers,
  ensureHealthyWindow,
  probeDatabaseHealth,
  registerRecoveryIpcHandlers,
} = require("../dist/electron/recovery");

describe("Electron recovery orchestration", () => {
  const diagnostics = {
    dbPath: "db",
    walPath: "wal",
    walExists: false,
    pendingRestorePath: "pending",
    pendingRestoreExists: false,
    autoBackupDir: "auto",
    latestAutoBackupPath: null,
    latestAutoBackupTime: null,
  };

  afterEach(() => {
    sinon.restore();
  });

  it("probeDatabaseHealth checks readiness without creating a startup backup", async () => {
    const dbManager = {
      waitUntilReady: sinon.stub().resolves(),
      getStartupDiagnostics: sinon.stub().returns(diagnostics),
    };

    const result = await probeDatabaseHealth(dbManager);

    expect(result.healthy).to.equal(true);
    sinon.assert.calledOnce(dbManager.waitUntilReady);
  });

  it("ensureHealthyWindow opens recovery instead of main window when unhealthy", async () => {
    const probeHealth = sinon.stub().resolves({
      healthy: false,
      message: "db unavailable",
      diagnostics: { dbPath: "db", walPath: "wal", walExists: true, pendingRestorePath: "pending", pendingRestoreExists: false, autoBackupDir: "auto", latestAutoBackupPath: null, latestAutoBackupTime: null },
    });
    const openMainWindow = sinon.stub().resolves();
    const openRecoveryWindow = sinon.stub().resolves();

    const health = await ensureHealthyWindow(
      probeHealth,
      openMainWindow,
      openRecoveryWindow,
      { timeoutMs: 1234 },
    );

    expect(health.healthy).to.equal(false);
    sinon.assert.calledOnce(openRecoveryWindow);
    sinon.assert.notCalled(openMainWindow);
    sinon.assert.calledWith(probeHealth, { timeoutMs: 1234 });
  });

  it("retry handler probes health and opens the main window when recovery succeeds", async () => {
    const probeHealth = sinon.stub().resolves({
      healthy: true,
      diagnostics,
    });
    const openMainWindowAfterRecovery = sinon.stub().resolves();
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub(),
      probeHealth,
      openMainWindowAfterRecovery,
      chooseBackupFile: sinon.stub(),
    });

    const result = await handlers.retry();

    expect(result).to.deep.equal({ success: true, message: "Database opened successfully" });
    sinon.assert.calledOnce(probeHealth);
    sinon.assert.calledOnce(openMainWindowAfterRecovery);
  });

  it("restoreLatest requires restart instead of switching to the pending file in-process", async () => {
    const dbManager = {
      restoreLatestAutoBackup: sinon.stub().resolves({
        pendingPath: "db.pending-restore",
        restoredFrom: "auto-close-latest.sqlite",
      }),
      getStartupDiagnostics: sinon.stub().returns({
        ...diagnostics,
        pendingRestoreExists: true,
      }),
    };
    const openMainWindowAfterRecovery = sinon.stub().resolves();
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub().returns(dbManager),
      probeHealth: sinon.stub(),
      openMainWindowAfterRecovery,
      chooseBackupFile: sinon.stub(),
    });

    const result = await handlers.restoreLatest();

    expect(result.success).to.equal(true);
    expect(result.restartRequired).to.equal(true);
    expect(result.diagnostics.pendingRestoreExists).to.equal(true);
    sinon.assert.calledOnce(dbManager.restoreLatestAutoBackup);
    sinon.assert.notCalled(openMainWindowAfterRecovery);
  });

  it("restoreFromDialog returns a friendly response when file selection is cancelled", async () => {
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub(),
      probeHealth: sinon.stub(),
      openMainWindowAfterRecovery: sinon.stub(),
      chooseBackupFile: sinon.stub().resolves(null),
    });

    const result = await handlers.restoreFromDialog();

    expect(result).to.deep.equal({ success: false, message: "No backup selected" });
  });

  it("restoreFromDialog stages the restore and requires restart", async () => {
    const dbManager = {
      restoreFromBackup: sinon.stub().resolves({
        pendingPath: "db.pending-restore",
        restoredFrom: "manual-backup.sqlite",
      }),
      getStartupDiagnostics: sinon.stub().returns({
        ...diagnostics,
        pendingRestoreExists: true,
      }),
    };
    const openMainWindowAfterRecovery = sinon.stub().resolves();
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub().returns(dbManager),
      probeHealth: sinon.stub(),
      openMainWindowAfterRecovery,
      chooseBackupFile: sinon.stub().resolves("manual-backup.sqlite"),
    });

    const result = await handlers.restoreFromDialog();

    expect(result.success).to.equal(true);
    expect(result.restartRequired).to.equal(true);
    expect(result.diagnostics.pendingRestoreExists).to.equal(true);
    sinon.assert.calledWith(dbManager.restoreFromBackup, "manual-backup.sqlite");
    sinon.assert.notCalled(openMainWindowAfterRecovery);
  });

  it("restoreFromDialog refuses an encrypted backup with a clear message and stages nothing (#1373)", async () => {
    const encrypted = path.join(os.tmpdir(), `recovery-encrypted-${process.pid}-${Date.now()}.sqlite`);
    fs.writeFileSync(encrypted, Buffer.concat([Buffer.from("FIFOREBK", "latin1"), Buffer.alloc(64)]));
    const dbManager = {
      restoreFromBackup: sinon.stub().resolves({ pendingPath: "p", restoredFrom: encrypted }),
      getStartupDiagnostics: sinon.stub().returns(diagnostics),
    };
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub().returns(dbManager),
      probeHealth: sinon.stub(),
      openMainWindowAfterRecovery: sinon.stub(),
      chooseBackupFile: sinon.stub().resolves(encrypted),
    });

    try {
      const result = await handlers.restoreFromDialog();

      expect(result.success).to.equal(false);
      expect(result.message).to.include("This backup is encrypted");
      expect(result.message).to.include("automatic backup");
      sinon.assert.notCalled(dbManager.restoreFromBackup);
    } finally {
      fs.unlinkSync(encrypted);
    }
  });

  it("archiveWalAndRetry probes health after removing the WAL", async () => {
    const dbManager = {
      archiveWalAndRemove: sinon.stub().resolves({ archived: true, archivedPath: "wal-archive", message: "Archived WAL and removed active WAL file" }),
      getStartupDiagnostics: sinon.stub().returns(diagnostics),
    };
    const probeHealth = sinon.stub().resolves({
      healthy: true,
      diagnostics: dbManager.getStartupDiagnostics(),
    });
    const openMainWindowAfterRecovery = sinon.stub().resolves();
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub().returns(dbManager),
      probeHealth,
      openMainWindowAfterRecovery,
      chooseBackupFile: sinon.stub(),
    });

    const result = await handlers.archiveWalAndRetry();

    expect(result.success).to.equal(true);
    sinon.assert.calledOnce(probeHealth);
    sinon.assert.calledOnce(openMainWindowAfterRecovery);
  });

  it("archiveWalAndRetry returns non-archive success message when no WAL is present", async () => {
    const dbManager = {
      archiveWalAndRemove: sinon.stub().resolves({ archived: false, archivedPath: null, message: "No WAL file found" }),
      getStartupDiagnostics: sinon.stub().returns(diagnostics),
    };
    const handlers = createRecoveryHandlers({
      getDbManager: sinon.stub().returns(dbManager),
      probeHealth: sinon.stub().resolves({
        healthy: true,
        diagnostics: dbManager.getStartupDiagnostics(),
      }),
      openMainWindowAfterRecovery: sinon.stub().resolves(),
      chooseBackupFile: sinon.stub(),
    });

    const result = await handlers.archiveWalAndRetry();

    expect(result.success).to.equal(true);
    expect(result.message).to.equal("Recovered after WAL handling: No WAL file found");
  });

  it("registerRecoveryIpcHandlers wires all recovery channels", () => {
    const ipcMain = {
      removeHandler: sinon.stub(),
      handle: sinon.stub(),
    };
    const handlers = {
      getDiagnostics: sinon.stub(),
      retry: sinon.stub(),
      restoreLatest: sinon.stub(),
      restoreFromDialog: sinon.stub(),
      archiveWalAndRetry: sinon.stub(),
    };

    registerRecoveryIpcHandlers(ipcMain, handlers);

    expect(ipcMain.removeHandler.callCount).to.equal(5);
    expect(ipcMain.handle.callCount).to.equal(5);
    sinon.assert.calledWith(ipcMain.handle, RECOVERY_CHANNELS.getDiagnostics, handlers.getDiagnostics);
    sinon.assert.calledWith(ipcMain.handle, RECOVERY_CHANNELS.retry, handlers.retry);
    sinon.assert.calledWith(ipcMain.handle, RECOVERY_CHANNELS.restoreLatest, handlers.restoreLatest);
    sinon.assert.calledWith(ipcMain.handle, RECOVERY_CHANNELS.restoreFromDialog, handlers.restoreFromDialog);
    sinon.assert.calledWith(ipcMain.handle, RECOVERY_CHANNELS.archiveWalAndRetry, handlers.archiveWalAndRetry);
  });
});
