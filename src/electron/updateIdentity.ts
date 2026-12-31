import fs from "node:fs";
import path from "node:path";
import type { AppUpdater } from "electron-updater";

export const UPDATER_ID_FILE = ".updaterId";
// electron-updater's per-install staging id and the header it rides in; fi-fore runs no staged rollouts.
const STAGING_ID_HEADER = "x-user-staging-id";
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

interface UpdaterInternals {
  stagingUserIdPromise: { value: Promise<string> };
  computeFinalHeaders: (headers: Record<string, string>) => Record<string, string>;
  requestHeaders?: Record<string, string> | null;
}

export function removeLeftoverUpdaterId(userDataDir: string): void {
  try {
    fs.rmSync(path.join(userDataDir, UPDATER_ID_FILE), { force: true });
  } catch (err) {
    console.warn("Could not remove the old updater id file:", err);
  }
}

// Written against electron-updater 6.8.x; test/update-check-anonymous.test.js fails if an upgrade changes these internals.
export function makeInstallAnonymous(updater: AppUpdater, userDataDir: string): void {
  const internals = updater as unknown as UpdaterInternals;
  if (typeof internals.computeFinalHeaders !== "function" || !internals.stagingUserIdPromise) {
    throw new Error("electron-updater no longer has the staging-id internals; the update check must not run until this is revisited");
  }
  removeLeftoverUpdaterId(userDataDir);
  internals.stagingUserIdPromise = { value: Promise.resolve(NIL_UUID) };
  internals.computeFinalHeaders = (headers) => {
    const { [STAGING_ID_HEADER]: _dropped, ...rest } = headers;
    return Object.assign(rest, internals.requestHeaders);
  };
}
