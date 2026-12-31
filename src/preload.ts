import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  ping: () => ipcRenderer.invoke("ping").catch(() => null),
  showSaveDialog: (options: Electron.SaveDialogOptions) =>
    ipcRenderer.invoke("show-save-dialog", options),
  showOpenDialog: (options: Electron.OpenDialogOptions) =>
    ipcRenderer.invoke("show-open-dialog", options),

  // Auto-update
  onUpdateAvailable: (callback: (info: { version: string; releaseNotes: string | null }) => void) =>
    ipcRenderer.on("update-available", (_event, info) => callback(info)),
  onUpdateDownloaded: (callback: () => void) =>
    ipcRenderer.on("update-downloaded", () => callback()),
  onUpdateInstalling: (callback: () => void) =>
    ipcRenderer.on("update-installing", () => callback()),
  onUpdateDownloadProgress: (
    callback: (progress: { percent: number; transferred: number; total: number }) => void,
  ) => ipcRenderer.on("update-download-progress", (_event, progress) => callback(progress)),
  onUpdateError: (callback: (error: { message: string }) => void) =>
    ipcRenderer.on("update-error", (_event, error) => callback(error)),
  startUpdateDownload: () => ipcRenderer.invoke("start-update-download"),
  installUpdate: () => ipcRenderer.invoke("install-update"),
  removeUpdateListeners: () => {
    ipcRenderer.removeAllListeners("update-available");
    ipcRenderer.removeAllListeners("update-downloaded");
    ipcRenderer.removeAllListeners("update-installing");
    ipcRenderer.removeAllListeners("update-download-progress");
    ipcRenderer.removeAllListeners("update-error");
  },

  // Open import in a dedicated window, at a hub page when one is named
  openImportWindow: (hubUrl?: string) => ipcRenderer.invoke("open-import-window", hubUrl),

  // Launch sync finished (#2370): the page reloads its sidebar balances and sync box.
  onLaunchSyncSettled: (callback: () => void) =>
    ipcRenderer.on("launch-sync-settled", () => callback()),

  // In-app find bar (desktop): bridges Electron's findInPage.
  findInPage: (text: string, options?: Electron.FindInPageOptions) =>
    ipcRenderer.send("find-in-page", text, options),
  stopFindInPage: (action?: "clearSelection" | "keepSelection" | "activateSelection") =>
    ipcRenderer.send("stop-find-in-page", action),
  onFoundInPage: (callback: (result: Electron.FoundInPageResult) => void) =>
    ipcRenderer.on("found-in-page", (_event, result) => callback(result)),
  onFindOpen: (callback: () => void) =>
    ipcRenderer.on("find-open", () => callback()),
  removeFindListeners: () => {
    ipcRenderer.removeAllListeners("found-in-page");
    ipcRenderer.removeAllListeners("find-open");
  },
  showInMainWindow: (path: string) =>
    ipcRenderer.invoke("show-in-main-window", path),
  restartApp: () => ipcRenderer.invoke("restart-app"),

  // Database recovery actions
  dbRecoveryGetDiagnostics: () =>
    ipcRenderer.invoke("db-recovery-get-diagnostics"),
  dbRecoveryRetry: () => ipcRenderer.invoke("db-recovery-retry"),
  dbRecoveryRestoreLatest: () =>
    ipcRenderer.invoke("db-recovery-restore-latest"),
  dbRecoveryRestoreFromDialog: () =>
    ipcRenderer.invoke("db-recovery-restore-from-dialog"),
  dbRecoveryArchiveWalAndRetry: () =>
    ipcRenderer.invoke("db-recovery-archive-wal-and-retry"),

  // Bank download interception
  onBankDownload: (callback: (filePath: string, filename: string) => void) =>
    ipcRenderer.on("bank-download-complete", (_event, filePath, filename) =>
      callback(filePath, filename),
    ),
  onBankDownloadFailed: (
    callback: (filename: string, state: string) => void,
  ) =>
    ipcRenderer.on("bank-download-failed", (_event, filename, state) =>
      callback(filename, state),
    ),
  discardBankDownload: (filePath: string) =>
    ipcRenderer.send("bank-download-discard", filePath),
  removeBankDownloadListener: () => {
    ipcRenderer.removeAllListeners("bank-download-complete");
    ipcRenderer.removeAllListeners("bank-download-failed");
  },
});
