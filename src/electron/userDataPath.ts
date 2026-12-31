import fs from "node:fs";
import path from "node:path";

export const USER_DATA_DIR_ENV = "FIFORE_USER_DATA_DIR";
export const INSTALLED_PROFILE_DIR_NAME = ".fi-fore";
export const DEV_PROFILE_DIR_NAME = "dev-user-data";
export const TEST_PROFILE_DIR_NAME = "fi-fore-user-data";

export interface UserDataLocation {
  dir: string;
  isolated: boolean;
}

export interface UserDataInputs {
  env: Record<string, string | undefined>;
  homeDir: string;
  installedDataRoot: string;
  cwd: string;
  fileExists: (filePath: string) => boolean;
  packaged: boolean;
  platform: NodeJS.Platform;
}

export class UnsafeTestLaunchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeTestLaunchError";
  }
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// Deepest existing ancestor via realpath (links, junctions, 8.3 names), the not-yet-existing rest appended.
export function realLocation(target: string): string {
  const resolved = path.resolve(target);
  const missing: string[] = [];
  let current = resolved;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function overlaps(a: string, b: string, platform: NodeJS.Platform): boolean {
  const foldCase = platform === "win32" || platform === "darwin";
  const norm = (p: string) => (foldCase ? realLocation(p).toLowerCase() : realLocation(p));
  return isInside(norm(a), norm(b)) || isInside(norm(b), norm(a));
}

function assertOutside(label: string, candidate: string, protectedPaths: string[], platform: NodeJS.Platform): void {
  const hit = protectedPaths.find((dir) => overlaps(candidate, dir, platform));
  if (hit) {
    throw new UnsafeTestLaunchError(
      `${label} (${candidate}) overlaps the app's own folder ${hit}; a test launch must use its own folder.`,
    );
  }
}

function testProfileDir(env: Record<string, string | undefined>, testDbPath: string): string {
  const override = env[USER_DATA_DIR_ENV];
  if (!override) return path.join(path.dirname(path.resolve(testDbPath)), TEST_PROFILE_DIR_NAME);
  if (!path.isAbsolute(override)) {
    throw new UnsafeTestLaunchError(`${USER_DATA_DIR_ENV} must be an absolute path, got ${JSON.stringify(override)}.`);
  }
  return path.resolve(override);
}

function devPaths(cwd: string) {
  const dataDir = path.join(cwd, "data");
  return {
    profile: path.join(dataDir, DEV_PROFILE_DIR_NAME),
    database: path.join(dataDir, "transactions.sqlite"),
    backups: path.join(cwd, "backups"),
  };
}

// Mirrors DatabaseManager.getAutoBackupDirectory(): auto-backups go to <db dir>/../backups.
function backupDirFor(dbPath: string): string {
  return path.resolve(path.dirname(dbPath), "..", "backups");
}

// Every real database (installed, dev, any checkout) sits in a data/ folder and backs up to the folder beside it.
function assertNotInDataFolder(dbPath: string): void {
  if (path.basename(path.dirname(dbPath)).toLowerCase() === "data") {
    throw new UnsafeTestLaunchError(
      `TEST_DB_PATH (${dbPath}) sits in a data folder, beside a real database and its backups; use a scratch folder.`,
    );
  }
}

// Pruning deletes the oldest files in the backups folder, so a test database must never share one with a real database.
function assertBackupsNotShared(dbPath: string, fileExists: (filePath: string) => boolean): void {
  const backups = backupDirFor(dbPath);
  const neighbour = path.join(path.dirname(backups), "data", "transactions.sqlite");
  if (fileExists(neighbour)) {
    throw new UnsafeTestLaunchError(
      `TEST_DB_PATH's auto-backups folder (${backups}) is shared with the database ${neighbour}; use a scratch folder.`,
    );
  }
}

export function resolveUserDataDir(inputs: UserDataInputs): UserDataLocation {
  const { env, homeDir, installedDataRoot, cwd, fileExists, packaged, platform } = inputs;
  const installedProfile = path.join(homeDir, INSTALLED_PROFILE_DIR_NAME);
  const dev = devPaths(cwd);
  const testDbPath = env.TEST_DB_PATH;
  // The override is honoured only beside TEST_DB_PATH, so the installed app's profile and its single-instance lock never move.
  if (!testDbPath) return { dir: packaged ? installedProfile : dev.profile, isolated: false };

  // A packaged copy started from its scratch folder must not guard that folder's backups/ against itself.
  const devGuard = !packaged || fileExists(dev.database) ? [dev.profile, dev.database, dev.backups] : [];
  const protectedPaths = [installedProfile, installedDataRoot, ...devGuard];
  const dbPath = realLocation(testDbPath);
  assertNotInDataFolder(dbPath);
  assertBackupsNotShared(dbPath, fileExists);
  assertOutside("TEST_DB_PATH", dbPath, protectedPaths, platform);
  assertOutside("TEST_DB_PATH's auto-backups folder", backupDirFor(dbPath), protectedPaths, platform);
  const dir = testProfileDir(env, testDbPath);
  assertOutside("userData", dir, protectedPaths, platform);
  return { dir, isolated: true };
}

export function allowsAutoUpdate(location: UserDataLocation, isPackaged: boolean): boolean {
  return isPackaged && !location.isolated;
}
