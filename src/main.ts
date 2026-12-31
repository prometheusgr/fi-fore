import { profile } from "./electron/profile";
import fs from "fs";
import path from "path";
import { app, BrowserWindow, ipcMain, dialog, session, Menu, shell } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent } from "electron";
import { autoUpdater } from "electron-updater";
import { DatabaseManager } from "./database/DatabaseManager";
import {
  createRecoveryHandlers,
  ensureHealthyWindow,
  probeDatabaseHealth,
  registerRecoveryIpcHandlers,
  StartupHealth,
} from "./electron/recovery";
import {
  BANK_DOWNLOAD_CHANNELS,
  discardBankDownload,
  handleBankDownload,
  sweepBankDownloads,
} from "./electron/bankDownloads";
import {
  bankDownloadDirFor,
  prepareBankDownloadDir,
  setBankDownloadDir,
} from "./utils/bankDownloadPath";

import { renderRecoveryHtml } from "./electron/recoveryPage";
import { appUrl, loadAppWindow } from "./electron/appWindow";
import { guardAppWindows } from "./electron/externalLinks";
import { openRequestMail } from "./electron/requestMail";
import { REQUEST_LINK_LABEL } from "./models/RequestContact";
import { showWindowOnReady, syncIfStale } from "./electron/launchSync";
import { ServiceContainer } from "./core/ServiceContainer";
import {
  SHOW_IN_MAIN_WINDOW_CHANNEL,
  createShowInMainWindowHandler,
} from "./electron/showInMainWindow";

// start local express server (runs in same process here)
import { serverReady, serverPort } from "./server";
import { readUpdateCheckPreference, shouldStartUpdateCheck } from "./electron/updateCheckDecision";
import { makeInstallAnonymous } from "./electron/updateIdentity";
import {
  folderPreferenceKey,
  folderToRemember,
  parseDialogPurpose,
  resolveDefaultPath,
} from "./electron/dialogFolderMemory";
import type { DialogResultLike } from "./electron/dialogFolderMemory";
import { guardHandle,guardListener, isAppSender, pickDialogOptions } from "./electron/ipcGuard";
import { importHubUrl, importWindowRequestPath, isImportWindowUrl } from "./views/ImportHubView";
import { guardEverySession, guardSession } from "./electron/sessionGuard";
import type { GuardableSession, SessionGuardOptions } from "./electron/sessionGuard";

// Global error handlers
process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception:", error);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});

// Disable hardware acceleration to avoid GPU cache errors
app.disableHardwareAcceleration();

// Disable Electron features unused in an offline app (privacy + attack surface)
app.commandLine.appendSwitch("disable-blink-features", "AutomationControlled");
app.commandLine.appendSwitch(
  "force-webrtc-ip-handling-policy",
  "default_public_interface_only",
);
app.commandLine.appendSwitch("disable-device-discovery-notifications");

let mainWindow: BrowserWindow | null = null;
let recoveryWindow: BrowserWindow | null = null;
// The bank's own site, disclosed on What leaves this machine, so its partition is exempt from the host rule.
let bankSession: GuardableSession | null = null;

const sessionGuard: SessionGuardOptions = {
  isExempt: (s) => s === bankSession,
  log: (message) => console.warn(message),
  platform: process.platform,
};
guardEverySession(app, sessionGuard);

function isRecoverySender(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return !!recoveryWindow && !recoveryWindow.isDestroyed() && event.sender === recoveryWindow.webContents;
}

function isTrustedSender(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return isAppSender(event, serverPort) || isRecoverySender(event);
}

async function openMainWindowAfterRecovery(): Promise<void> {
  if (recoveryWindow && !recoveryWindow.isDestroyed()) {
    recoveryWindow.close();
    recoveryWindow = null;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    mainWindow.webContents.reload();
    return;
  }

  mainWindow = await createWindow();
}

async function openMainWindowFromAppState(): Promise<void> {
  if (recoveryWindow && !recoveryWindow.isDestroyed()) {
    recoveryWindow.close();
    recoveryWindow = null;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    return;
  }

  mainWindow = await createWindow();
}

async function createRecoveryWindow(
  health: StartupHealth,
): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 950,
    height: 760,
    show: false,
    title: "fi-fore Recovery",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.once("ready-to-show", () => win.show());
  const html = renderRecoveryHtml(health);
  recoveryWindow = win;
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  } catch (error) {
    recoveryWindow = null;
    win.destroy();
    throw error;
  }
  return win;
}

function registerRecoveryHandlers(): void {
  const handlers = createRecoveryHandlers({
    getDbManager: () => DatabaseManager.getInstance(),
    probeHealth: (options) =>
      probeDatabaseHealth(DatabaseManager.getInstance(), options),
    openMainWindowAfterRecovery,
    chooseBackupFile: async () => {
      const result = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: [{ name: "SQLite Backup", extensions: ["sqlite"] }],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return result.filePaths[0];
    },
  });

  registerRecoveryIpcHandlers(
    {
      removeHandler: (channel) => ipcMain.removeHandler(channel),
      handle: (channel, listener) => ipcMain.handle(channel, guardHandle(isRecoverySender, listener)),
    },
    handlers,
  );
}

async function createWindow(): Promise<BrowserWindow> {
  console.log("Creating Electron window...");

  try {
    const win = new BrowserWindow({
      width: 1100,
      height: 800,
      show: false, // Don't show until ready
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: true,
      },
    });

    // Show window when ready to avoid white flash; the launch sync runs behind it, never in front.
    // Desktop only: at launch there is no request, so the container singleton is the only seam.
    showWindowOnReady(win, () => {
      void syncIfStale(
        ServiceContainer.getInstance().get("simpleFinSyncService"),
        console,
        () => {
          if (!win.isDestroyed()) win.webContents.send("launch-sync-settled");
        },
      );
    });

    await Promise.all([
      win.webContents.session.clearCache(),
      win.webContents.session.clearStorageData({
        storages: [
          "cookies",
          "filesystem",
          "indexdb",
          "localstorage",
          "shadercache",
          "serviceworkers",
          "cachestorage",
        ],
      }),
    ]);

    console.log("Loading URL...");
    await loadAppWindow(win, serverReady);
    console.log("URL loaded successfully");

    return win;
  } catch (error) {
    console.error("Error creating window:", error);
    throw error;
  }
}

let bankDownloadDir: string | null = null;

function safeBankDownloadDir(tempDir: string, userDataDir: string): string {
  const dir = bankDownloadDirFor(tempDir, userDataDir);
  try {
    prepareBankDownloadDir(dir);
    return dir;
  } catch (err) {
    console.warn("[BankSession] Download folder refused, using a fresh one:", err);
    return fs.mkdtempSync(path.join(tempDir, "fi-fore-downloads-"));
  }
}

function setupBankSession(): void {
  const saveDir = safeBankDownloadDir(app.getPath("temp"), app.getPath("userData"));
  setBankDownloadDir(saveDir);
  bankDownloadDir = saveDir;
  // Bank exports are plaintext statements; leftovers from a crash must not linger.
  sweepBankDownloads(saveDir);
  ipcMain.on(
    BANK_DOWNLOAD_CHANNELS.discard,
    guardListener(isTrustedSender, (_event, filePath) => discardBankDownload(filePath, saveDir)),
  );

  const bank = session.fromPartition("persist:bank-browsing");
  bankSession = bank;
  bank.on("will-download", (_event, item, guestContents) =>
    handleBankDownload(item, saveDir, () => {
      // Notify the window embedding the bank webview, if it is still open.
      const host = guestContents.hostWebContents;
      return host && !host.isDestroyed() ? host : null;
    }),
  );
}

// Import windows that handed off to the main window; their close must not reload it over the navigation.
const handedOffImportWindows = new WeakSet<BrowserWindow>();

const showInMainWindow = createShowInMainWindowHandler({
  ensureMainWindow: async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      mainWindow = await createWindow();
    }
    return mainWindow;
  },
  onHandoff: (win) => handedOffImportWindows.add(win as BrowserWindow),
  loadAppRoot: async (win) => {
    await (win as BrowserWindow).loadURL(appUrl(await serverReady));
  },
});

ipcMain.handle(SHOW_IN_MAIN_WINDOW_CHANNEL, guardHandle(isTrustedSender, (event, path) => {
  const importWin = BrowserWindow.fromWebContents(event.sender);
  return importWin ? showInMainWindow(importWin, path) : { ok: false };
}));

ipcMain.handle("open-import-window", guardHandle(isTrustedSender, async (_event, requested?: unknown) => {
  const hubPath = importWindowRequestPath(requested);
  const url = appUrl(serverPort, hubPath);
  const allWindows = BrowserWindow.getAllWindows();
  const existing = allWindows.find((w) =>
    isImportWindowUrl(w.webContents.getURL()),
  );
  const openerWindow = allWindows.find(
    (w) => !isImportWindowUrl(w.webContents.getURL()),
  );
  if (existing) {
    if (hubPath !== importHubUrl(true)) await existing.loadURL(url);
    existing.focus();
    return;
  }

  const importWin = new BrowserWindow({
    width: 1000,
    height: 780,
    title: "Import Transactions",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true, // required: import page contains embedded bank browser
      // Security: disable WebRTC leak and sandbox features
    },
  });

  await importWin.loadURL(url);
  importWin.on("closed", () => {
    if (handedOffImportWindows.has(importWin)) return;
    if (openerWindow && !openerWindow.isDestroyed()) {
      openerWindow.webContents.reload();
    }
  });
  importWin.show();
}));

function setupAutoUpdater(win: BrowserWindow): void {
  makeInstallAnonymous(autoUpdater, app.getPath("userData"));
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  // Downloads outlive a closed window on macOS; sending to a destroyed one throws.
  const sendToWindow = (channel: string, payload?: unknown) => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  };

  autoUpdater.on("update-available", (info) => {
    console.log("Update available:", info.version);
    sendToWindow("update-available", {
      version: info.version,
      releaseNotes: typeof info.releaseNotes === "string" ? info.releaseNotes : null,
    });
  });

  autoUpdater.on("update-downloaded", () => {
    console.log("Update downloaded, ready to install");
    sendToWindow("update-downloaded");
  });

  autoUpdater.on("download-progress", ({ percent, transferred, total }) => {
    sendToWindow("update-download-progress", { percent, transferred, total });
  });

  autoUpdater.on("error", (err) => {
    console.error("Auto-updater error:", err.message);
    sendToWindow("update-error", { message: err.message });
  });

  ipcMain.handle("start-update-download", guardHandle(isTrustedSender, () =>
    // Failures reach the renderer through the "error" event; this only keeps the rejection handled.
    autoUpdater.downloadUpdate().catch((err) => console.error("Download failed:", err)),
  ));

  ipcMain.handle("install-update", guardHandle(isTrustedSender, () => {
    win.webContents.send("update-installing");

    // Deferred so the IPC response unwinds before the updater shuts the app down.
    setImmediate(() => {
      autoUpdater.quitAndInstall(false, true);
    });

    return { started: true };
  }));
}

// File dialog IPC handlers for backup/restore
async function showRememberingFolder<R extends DialogResultLike>(
  raw: unknown,
  show: (options: Electron.SaveDialogOptions & Electron.OpenDialogOptions) => Promise<R>,
): Promise<R> {
  const { purpose: rawPurpose, ...options } = pickDialogOptions(raw);
  const purpose = parseDialogPurpose(rawPurpose);
  const prefs = purpose ? ServiceContainer.getInstance().get("userPreferenceService") : null;
  const key = purpose ? folderPreferenceKey(purpose) : null;
  if (prefs && key) {
    options.defaultPath = resolveDefaultPath({
      storedFolder: await prefs.getPreference(key),
      requested: options.defaultPath,
      folderExists: (dir) => fs.existsSync(dir),
    });
  }
  const result = await show(options as Electron.SaveDialogOptions & Electron.OpenDialogOptions);
  const folder = folderToRemember(result, options.properties?.includes("openDirectory"));
  if (prefs && key && folder) await prefs.setPreference(key, folder);
  return result;
}

ipcMain.handle("show-save-dialog", guardHandle(isTrustedSender, (_event, options: unknown) =>
  showRememberingFolder(options, (o) => dialog.showSaveDialog(o)),
));

ipcMain.handle("show-open-dialog", guardHandle(isTrustedSender, (_event, options: unknown) =>
  showRememberingFolder(options, (o) => dialog.showOpenDialog(o)),
));

ipcMain.handle("restart-app", guardHandle(isTrustedSender, () => {
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 50);
  return { success: true };
}));

// Forward Electron's found-in-page results to the renderer that owns the webContents.
app.on("web-contents-created", (_event, contents) => {
  contents.on("found-in-page", (_e, result) => {
    if (!contents.isDestroyed()) {
      contents.send("found-in-page", result);
    }
  });
});

guardAppWindows(app, (url) => shell.openExternal(url));

// IPC bridge for the in-app find bar (no nodeIntegration; contextIsolation stays on).
ipcMain.on("find-in-page", guardListener(isTrustedSender, (event: IpcMainEvent, text: string, options?: Electron.FindInPageOptions) => {
  if (event.sender.isDestroyed()) return;
  event.sender.findInPage(text ?? "", options ?? {});
}));

ipcMain.on("stop-find-in-page", guardListener(isTrustedSender, (event: IpcMainEvent, action?: "clearSelection" | "keepSelection" | "activateSelection") => {
  if (event.sender.isDestroyed()) return;
  event.sender.stopFindInPage(action ?? "clearSelection");
}));

function setupApplicationMenu(): void {
  const isMac = process.platform === "darwin";
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" as const }] : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        {
          label: "Find",
          accelerator: "CmdOrCtrl+F",
          click: (_item, focusedWindow) => {
            const target = (focusedWindow as BrowserWindow | null) ?? BrowserWindow.getFocusedWindow();
            if (target && !target.isDestroyed()) {
              target.webContents.send("find-open");
            }
          },
        },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: REQUEST_LINK_LABEL,
          click: () => {
            openRequestMail((url) => shell.openExternal(url), app.getVersion()).catch((err) =>
              console.error("Couldn't open the mail client:", err instanceof Error ? err.name : err),
            );
          },
        },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app
  .whenReady()
  .then(async () => {
    console.log("Electron app ready");
    guardSession(session.defaultSession, sessionGuard);
    setupApplicationMenu();
    setupBankSession();
    registerRecoveryHandlers();

    const health = await ensureHealthyWindow(
      (options) => probeDatabaseHealth(DatabaseManager.getInstance(), options),
      openMainWindowFromAppState,
      createRecoveryWindow,
    );
    if (!health.healthy) {
      console.error(
        "Database startup failed, opening recovery UI:",
        health.message,
      );
      return;
    }

    // Defer update check so startup is never slowed
    setTimeout(async () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const decision = shouldStartUpdateCheck(profile, app.isPackaged, await readUpdateCheckPreference());
      if (!decision.start) {
        console.log(`Skipping auto-updater (${decision.reason})`);
        return;
      }
      try {
        setupAutoUpdater(mainWindow);
      } catch (err) {
        console.error("Update check not started:", err);
        return;
      }
      autoUpdater.checkForUpdates().catch((err) => {
        console.error("Update check failed:", err);
      });
    }, 10000);
  })
  .catch((err) => {
    console.error("Error during startup:", err);
    app.quit();
  });

app.on("second-instance", () => {
  const target = [mainWindow, recoveryWindow].find((win) => win && !win.isDestroyed());
  if (!target) return;
  if (target.isMinimized()) target.restore();
  target.focus();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    ensureHealthyWindow(
      (options) => probeDatabaseHealth(DatabaseManager.getInstance(), options),
      openMainWindowFromAppState,
      createRecoveryWindow,
    ).catch((error) => {
      console.error("Error handling app activation:", error);
    });
  }
});

// Cleanup function for graceful shutdown
let isCleaningUp = false;

async function cleanup() {
  if (isCleaningUp) {
    return; // Prevent multiple cleanup calls
  }

  isCleaningUp = true;
  console.log("Electron app shutting down, closing database...");

  // Only back up an already-opened singleton — getInstance() would otherwise
  // construct (and thus create) it as a side effect of merely checking.
  const dbManager = DatabaseManager.getOpenInstance();
  if (dbManager) {
    try {
      const backupResult = await dbManager.createAutomaticBackup();
      if (backupResult.created) {
        console.log("Automatic backup created at", backupResult.backupPath);
      } else {
        console.log("Automatic backup skipped:", backupResult.message);
      }
    } catch (err) {
      console.error("Error creating automatic backup in Electron cleanup:", err);
    }
  }

  try {
    await DatabaseManager.closeAll();
    console.log("Database closed successfully in Electron cleanup");
  } catch (err) {
    console.error("Error closing database in Electron cleanup:", err);
  }
}

// Handle app quit event - this fires when all windows close (on non-macOS)
app.on("will-quit", async (event) => {
  console.log("will-quit event triggered");
  if (!isCleaningUp) {
    event.preventDefault();
    await cleanup();
    app.exit(0);
  }
});

// Handle forceful termination signals (e.g., from nodemon)
process.on("SIGINT", async () => {
  console.log("Received SIGINT signal");
  await cleanup();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("Received SIGTERM signal");
  await cleanup();
  process.exit(0);
});

// Prevent Electron from exiting prematurely
app.on("before-quit", (_event) => {
  console.log("before-quit event");
  if (bankDownloadDir) sweepBankDownloads(bankDownloadDir);
});
