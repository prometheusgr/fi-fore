import type { Page } from "@playwright/test";

export type BackupBridgeCalls = { save: number; open: number; restarts: number };

/** Stands in for the Electron file dialogs the Backup & Restore page uses: both answer `filePath`, or cancel when it's null. */
export async function stubBackupBridge(page: Page, filePath: string | null): Promise<void> {
  await page.addInitScript((chosen) => {
    const calls = { save: 0, open: 0, restarts: 0 };
    const w = window as unknown as Record<string, unknown>;
    w["__backupBridgeCalls"] = calls;
    w["electronAPI"] = {
      showSaveDialog: async () => {
        calls.save += 1;
        return chosen ? { canceled: false, filePath: chosen } : { canceled: true };
      },
      showOpenDialog: async () => {
        calls.open += 1;
        return chosen ? { canceled: false, filePaths: [chosen] } : { canceled: true, filePaths: [] };
      },
      restartApp: async () => {
        calls.restarts += 1;
      },
    };
  }, filePath);
}

export function backupBridgeCalls(page: Page): Promise<BackupBridgeCalls> {
  return page.evaluate(() => (window as unknown as { __backupBridgeCalls: BackupBridgeCalls }).__backupBridgeCalls);
}
