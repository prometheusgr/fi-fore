import { StartupDiagnostics } from "../database/DatabaseManager";
import { isEncryptedBackupFile } from "../services/BackupFileService";

export const ENCRYPTED_BACKUP_IN_RECOVERY_MESSAGE =
  "This backup is encrypted, and the recovery screen can't ask for a passphrase yet. " +
  "Restore the latest automatic backup (those are never encrypted), or choose an unencrypted backup.";

export interface StartupHealth {
  healthy: boolean;
  message?: string;
  diagnostics: StartupDiagnostics;
}

export interface ProbeDatabaseHealthOptions {
  timeoutMs?: number;
}

export interface RecoveryActionResult {
  success: boolean;
  message: string;
  diagnostics?: StartupDiagnostics;
  restartRequired?: boolean;
}

export interface RecoveryDatabaseManager {
  waitUntilReady(timeoutMs?: number): Promise<void>;
  getStartupDiagnostics(): StartupDiagnostics;
  restoreLatestAutoBackup(): Promise<{
    pendingPath: string;
    restoredFrom: string;
  }>;
  restoreFromBackup(sourcePath: string): Promise<{
    pendingPath: string;
    restoredFrom: string;
  }>;
  archiveWalAndRemove(): Promise<{
    archived: boolean;
    archivedPath?: string;
    message: string;
  }>;
}

export interface RecoveryHandlers {
  getDiagnostics(): Promise<StartupDiagnostics>;
  retry(): Promise<RecoveryActionResult>;
  restoreLatest(): Promise<RecoveryActionResult>;
  restoreFromDialog(): Promise<RecoveryActionResult>;
  archiveWalAndRetry(): Promise<RecoveryActionResult>;
}

export interface IpcMainLike {
  removeHandler(channel: string): void;
  handle(channel: string, listener: () => Promise<unknown>): void;
}

export const RECOVERY_CHANNELS = {
  getDiagnostics: "db-recovery-get-diagnostics",
  retry: "db-recovery-retry",
  restoreLatest: "db-recovery-restore-latest",
  restoreFromDialog: "db-recovery-restore-from-dialog",
  archiveWalAndRetry: "db-recovery-archive-wal-and-retry",
} as const;

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export async function probeDatabaseHealth(
  dbManager: RecoveryDatabaseManager,
  options: ProbeDatabaseHealthOptions = {},
): Promise<StartupHealth> {
  const { timeoutMs = 8000 } = options;

  try {
    await dbManager.waitUntilReady(timeoutMs);
    return {
      healthy: true,
      diagnostics: dbManager.getStartupDiagnostics(),
    };
  } catch (error) {
    return {
      healthy: false,
      message: toErrorMessage(error),
      diagnostics: dbManager.getStartupDiagnostics(),
    };
  }
}

export async function ensureHealthyWindow(
  probeHealth: (options?: ProbeDatabaseHealthOptions) => Promise<StartupHealth>,
  openMainWindow: () => Promise<void>,
  openRecoveryWindow: (health: StartupHealth) => Promise<unknown>,
  options: ProbeDatabaseHealthOptions = {},
): Promise<StartupHealth> {
  const health = await probeHealth(options);
  if (!health.healthy) {
    await openRecoveryWindow(health);
    return health;
  }

  await openMainWindow();
  return health;
}

export function createRecoveryHandlers(dependencies: {
  getDbManager: () => RecoveryDatabaseManager;
  probeHealth: (options?: ProbeDatabaseHealthOptions) => Promise<StartupHealth>;
  openMainWindowAfterRecovery: () => Promise<void>;
  chooseBackupFile: () => Promise<string | null>;
}): RecoveryHandlers {
  const getFailureResult = (error: unknown): RecoveryActionResult => {
    const dbManager = dependencies.getDbManager();
    return {
      success: false,
      message: toErrorMessage(error),
      diagnostics: dbManager.getStartupDiagnostics(),
    };
  };

  return {
    async getDiagnostics() {
      return dependencies.getDbManager().getStartupDiagnostics();
    },

    async retry() {
      const health = await dependencies.probeHealth();
      if (!health.healthy) {
        return {
          success: false,
          message: health.message || "Database is still unavailable",
          diagnostics: health.diagnostics,
        };
      }

      await dependencies.openMainWindowAfterRecovery();
      return { success: true, message: "Database opened successfully" };
    },

    async restoreLatest() {
      try {
        const dbManager = dependencies.getDbManager();
        const restore = await dbManager.restoreLatestAutoBackup();

        return {
          success: true,
          message:
            `Restored latest backup: ${restore.restoredFrom}. Restart fi-fore to finish applying it.`,
          diagnostics: dbManager.getStartupDiagnostics(),
          restartRequired: true,
        };
      } catch (error) {
        return getFailureResult(error);
      }
    },

    async restoreFromDialog() {
      try {
        const selectedPath = await dependencies.chooseBackupFile();
        if (!selectedPath) {
          return { success: false, message: "No backup selected" };
        }

        if (await isEncryptedBackupFile(selectedPath)) {
          return { success: false, message: ENCRYPTED_BACKUP_IN_RECOVERY_MESSAGE };
        }

        const dbManager = dependencies.getDbManager();
        const restore = await dbManager.restoreFromBackup(selectedPath);

        return {
          success: true,
          message:
            `Restored backup: ${restore.restoredFrom}. Restart fi-fore to finish applying it.`,
          diagnostics: dbManager.getStartupDiagnostics(),
          restartRequired: true,
        };
      } catch (error) {
        return getFailureResult(error);
      }
    },

    async archiveWalAndRetry() {
      try {
        const dbManager = dependencies.getDbManager();
        const archiveResult = await dbManager.archiveWalAndRemove();
        const health = await dependencies.probeHealth();
        if (!health.healthy) {
          return {
            success: false,
            message: `${archiveResult.message}. ${health.message || "Database is still unavailable"}`,
            diagnostics: health.diagnostics,
          };
        }

        await dependencies.openMainWindowAfterRecovery();
        return {
          success: true,
          message: archiveResult.archivedPath
            ? `Recovered after WAL archive: ${archiveResult.archivedPath}`
            : `Recovered after WAL handling: ${archiveResult.message || "No WAL archive was needed"}`,
          diagnostics: health.diagnostics,
        };
      } catch (error) {
        return getFailureResult(error);
      }
    },
  };
}

export function registerRecoveryIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: RecoveryHandlers,
): void {
  ipcMain.removeHandler(RECOVERY_CHANNELS.getDiagnostics);
  ipcMain.removeHandler(RECOVERY_CHANNELS.retry);
  ipcMain.removeHandler(RECOVERY_CHANNELS.restoreLatest);
  ipcMain.removeHandler(RECOVERY_CHANNELS.restoreFromDialog);
  ipcMain.removeHandler(RECOVERY_CHANNELS.archiveWalAndRetry);

  ipcMain.handle(RECOVERY_CHANNELS.getDiagnostics, handlers.getDiagnostics);
  ipcMain.handle(RECOVERY_CHANNELS.retry, handlers.retry);
  ipcMain.handle(RECOVERY_CHANNELS.restoreLatest, handlers.restoreLatest);
  ipcMain.handle(
    RECOVERY_CHANNELS.restoreFromDialog,
    handlers.restoreFromDialog,
  );
  ipcMain.handle(
    RECOVERY_CHANNELS.archiveWalAndRetry,
    handlers.archiveWalAndRetry,
  );
}
