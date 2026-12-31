import { randomUUID } from "node:crypto";
import type { ImportRoute } from "../models/AccountUpdate";
import type { PendingImportAccounts } from "../models/AccountMatch";

// Uploaded CSVs wait here between the mapping, preview and import requests of one flow.
const MAX_CACHE_SIZE = 10;
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry {
  content: string;
  owner: string;
  createdAt: number;
  // Null when unknown, so the import keeps the account's last route.
  route: ImportRoute | null;
  // Accounts the Accounts step asked for; Import adds them (#2474).
  pending?: PendingImportAccounts;
}

type CacheRequest = { householdId?: string };

const csvCache = new Map<string, CacheEntry>();

function cacheCleanup(): void {
  const now = Date.now();
  for (const [key, entry] of csvCache) {
    if (now - entry.createdAt > CACHE_TTL_MS) csvCache.delete(key);
  }
  const overflow = csvCache.size - MAX_CACHE_SIZE;
  if (overflow > 0) {
    for (const key of Array.from(csvCache.keys()).slice(0, overflow)) csvCache.delete(key);
  }
}

function cacheOwner(req: CacheRequest): string {
  return req.householdId || "desktop";
}

export function setCachedCsv(
  req: CacheRequest,
  content: string,
  prefix = "csv",
  route: ImportRoute | null = "upload",
  pending?: PendingImportAccounts,
): string {
  cacheCleanup();
  const key = `${prefix}-${randomUUID()}`;
  csvCache.set(key, { content, owner: cacheOwner(req), createdAt: Date.now(), route, ...(pending ? { pending } : {}) });
  cacheCleanup();
  return key;
}

export interface CachedCsvFile {
  content: string;
  route: ImportRoute | null;
  pending?: PendingImportAccounts;
}

// Content and route in one lookup, so a mapped copy and its import keep how the file arrived.
export function getCachedCsvFile(req: CacheRequest, key: string): CachedCsvFile | undefined {
  cacheCleanup();
  const entry = csvCache.get(key);
  if (!entry || entry.owner !== cacheOwner(req)) return undefined;
  return { content: entry.content, route: entry.route, ...(entry.pending ? { pending: entry.pending } : {}) };
}

export function getCachedCsv(req: CacheRequest, key: string): string | undefined {
  return getCachedCsvFile(req, key)?.content;
}

export function deleteCachedCsv(req: CacheRequest, key: string): void {
  const entry = csvCache.get(key);
  if (entry?.owner === cacheOwner(req)) csvCache.delete(key);
}

export function findLatestCacheKey(req: CacheRequest): string {
  cacheCleanup();
  const owner = cacheOwner(req);
  const keys = Array.from(csvCache.entries())
    .filter(([, entry]) => entry.owner === owner)
    .sort(([, left], [, right]) => left.createdAt - right.createdAt)
    .map(([key]) => key);
  return keys[keys.length - 1] || "";
}
