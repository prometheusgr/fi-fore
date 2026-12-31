import { createHash } from "crypto";
import fs from "fs";
import path from "path";

export const BANK_DOWNLOAD_PREFIX = "fi-fore-bank-";
const BANK_DOWNLOAD_DIR_PREFIX = "fi-fore-downloads-";

function normalizeDir(dir: string): string {
  const resolved = path.resolve(dir);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isBankDownloadPath(filePath: string, saveDir: string): boolean {
  const resolved = path.resolve(filePath);
  return (
    normalizeDir(path.dirname(resolved)) === normalizeDir(saveDir) &&
    path.basename(resolved).startsWith(BANK_DOWNLOAD_PREFIX)
  );
}

// One folder per profile, so a launch sweeps only what it downloaded and never another instance's pending export (#1927).
export function bankDownloadDirFor(tempDir: string, userDataDir: string): string {
  const key = createHash("sha256").update(normalizeDir(userDataDir)).digest("hex").slice(0, 12);
  return path.join(tempDir, `${BANK_DOWNLOAD_DIR_PREFIX}${key}`);
}

let registeredDir: string | null = null;

export function setBankDownloadDir(dir: string | null): void {
  registeredDir = dir;
}

// Fails closed: with no folder registered (server mode, tests) nothing counts as a download.
export function isRegisteredBankDownload(filePath: string): boolean {
  if (registeredDir === null || !isBankDownloadPath(filePath, registeredDir)) return false;
  return isRealFileInDir(filePath, registeredDir);
}

// A missing file passes: the caller reports the read error, and there is nothing to follow.
function isRealFileInDir(filePath: string, dir: string): boolean {
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return false;
    if (!fs.existsSync(filePath)) return true;
    if (fs.lstatSync(filePath).isSymbolicLink()) return false;
    const realDir = normalizeDir(fs.realpathSync(dir));
    return normalizeDir(path.dirname(fs.realpathSync(filePath))) === realDir;
  } catch {
    return false;
  }
}

const OWNER_ONLY_MODE = 0o700;

// A pre-planted folder or link in the shared temp dir must never be used (#2072).
export function prepareBankDownloadDir(
  dir: string,
  uid: number | undefined = process.getuid?.(),
): void {
  fs.mkdirSync(dir, { recursive: true, mode: OWNER_ONLY_MODE });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory()) throw new Error("Bank download folder is not a real directory");
  if (uid === undefined) return;
  if (stat.uid !== uid) throw new Error("Bank download folder is owned by another user");
  if ((stat.mode & 0o777) !== OWNER_ONLY_MODE) fs.chmodSync(dir, OWNER_ONLY_MODE);
}
