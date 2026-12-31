import { randomUUID } from "node:crypto";
import type { FolderImport } from "../views/import/FolderImportView";

// A scanned folder waits here while its files go through the steps (#2476).
const MAX_FOLDERS = 3;
// Counted from the last step, so a long folder isn't lost halfway.
const FOLDER_TTL_MS = 30 * 60 * 1000;

interface Entry {
  folder: FolderImport;
  owner: string;
  usedAt: number;
}

type CacheRequest = { householdId?: string };

const folders = new Map<string, Entry>();

function owner(req: CacheRequest): string {
  return req.householdId || "desktop";
}

function cleanup(): void {
  const now = Date.now();
  for (const [key, entry] of folders) {
    if (now - entry.usedAt > FOLDER_TTL_MS) folders.delete(key);
  }
  const overflow = folders.size - MAX_FOLDERS;
  if (overflow > 0) {
    for (const key of Array.from(folders.keys()).slice(0, overflow)) folders.delete(key);
  }
}

export function setCachedFolder(req: CacheRequest, folder: FolderImport): string {
  const key = `folder-${randomUUID()}`;
  folders.set(key, { folder, owner: owner(req), usedAt: Date.now() });
  cleanup();
  return key;
}

/** The folder itself, so a step's changes to its files stay for the next request */
export function getCachedFolder(req: CacheRequest, key: string): FolderImport | undefined {
  cleanup();
  const entry = folders.get(key);
  if (!entry || entry.owner !== owner(req)) return undefined;
  entry.usedAt = Date.now();
  return entry.folder;
}

export function deleteCachedFolder(req: CacheRequest, key: string): void {
  const entry = folders.get(key);
  if (entry?.owner === owner(req)) folders.delete(key);
}
