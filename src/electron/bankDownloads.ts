import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import {
  BANK_DOWNLOAD_PREFIX,
  isBankDownloadPath,
} from "../utils/bankDownloadPath";

export const BANK_DOWNLOAD_CHANNELS = {
  complete: "bank-download-complete",
  failed: "bank-download-failed",
  discard: "bank-download-discard",
} as const;

export interface BankDownloadItem {
  getFilename(): string;
  setSavePath(savePath: string): void;
  once(
    event: "done",
    listener: (event: unknown, state: string) => void,
  ): unknown;
}

export interface BankDownloadTarget {
  send(channel: string, ...args: unknown[]): void;
  once?(event: "destroyed", listener: () => void): unknown;
}

export function discardBankDownload(filePath: unknown, saveDir: string): void {
  // Path comes from the renderer: only ever delete our own downloads.
  if (typeof filePath !== "string" || !isBankDownloadPath(filePath, saveDir)) {
    return;
  }
  try {
    fs.rmSync(path.resolve(filePath), { force: true });
  } catch (err) {
    // Runs in main-process event handlers; a locked file must not crash the app. Quit sweep retries.
    console.warn(`[BankSession] Could not remove download ${path.basename(filePath)}:`, err);
  }
}

export function sweepBankDownloads(saveDir: string): void {
  let names: string[];
  try {
    names = fs.readdirSync(saveDir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith(BANK_DOWNLOAD_PREFIX)) {
      discardBankDownload(path.join(saveDir, name), saveDir);
    }
  }
}

// One "destroyed" listener per host window, however many downloads it receives.
const pendingByHost = new WeakMap<BankDownloadTarget, Set<string>>();

function discardWhenHostCloses(
  host: BankDownloadTarget,
  savePath: string,
  saveDir: string,
): void {
  let pending = pendingByHost.get(host);
  if (!pending) {
    const paths = new Set<string>();
    pending = paths;
    pendingByHost.set(host, paths);
    host.once?.("destroyed", () =>
      paths.forEach((p) => discardBankDownload(p, saveDir)),
    );
  }
  pending.add(savePath);
}

export function handleBankDownload(
  item: BankDownloadItem,
  saveDir: string,
  findTarget: () => BankDownloadTarget | null | undefined,
): void {
  const filename = path.basename(item.getFilename());
  // Unique prefix: same-named exports must not overwrite each other, and a
  // bank-supplied "." / ".." can't resolve outside saveDir.
  const savePath = path.join(saveDir, `${BANK_DOWNLOAD_PREFIX}${randomUUID()}-${filename}`);
  item.setSavePath(savePath);

  item.once("done", (_event, state) => {
    const target = findTarget();
    if (state === "completed") {
      console.log(`[BankSession] Download completed: ${filename}`);
      if (!target) {
        discardBankDownload(savePath, saveDir);
        return;
      }
      target.send(BANK_DOWNLOAD_CHANNELS.complete, savePath, filename);
      discardWhenHostCloses(target, savePath, saveDir);
    } else {
      console.warn(`[BankSession] Download ${state}: ${filename}`);
      discardBankDownload(savePath, saveDir);
      target?.send(BANK_DOWNLOAD_CHANNELS.failed, filename, state);
    }
  });
}
