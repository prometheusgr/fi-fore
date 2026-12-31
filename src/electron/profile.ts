import fs from "node:fs";
import path from "node:path";
import { app, dialog } from "electron";
import { INSTALLED_APP_DIR_NAME } from "../config/installedAppDir";
import { resolveUserDataDir, USER_DATA_DIR_ENV, UserDataLocation } from "./userDataPath";

function exitWhenRunAsNode(): void {
  if (typeof app?.getPath === "function") return;
  console.error("Refusing to start: Electron is running as plain Node. Unset ELECTRON_RUN_AS_NODE (VS Code terminals set it).");
  process.exit(1);
}

function resolveOrExit(): UserDataLocation {
  exitWhenRunAsNode();
  try {
    return resolveUserDataDir({
      env: process.env,
      homeDir: app.getPath("home"),
      installedDataRoot: path.join(app.getPath("appData"), INSTALLED_APP_DIR_NAME),
      cwd: process.cwd(),
      fileExists: (filePath) => fs.existsSync(filePath),
      packaged: app.isPackaged,
      platform: process.platform,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Refusing to start:", message);
    dialog.showErrorBox("fi-fore cannot start", message);
    return process.exit(1);
  }
}

// main.ts imports this first: `./server` opens the database at import, and userData must be set before anything reads it.
export const profile = resolveOrExit();

app.setPath("userData", profile.dir);
console.log(`userData: ${profile.dir}${profile.isolated ? " (isolated test launch)" : ""}`);

// Keyed on userData, so a test copy on its own folder runs beside the installed app.
if (!app.requestSingleInstanceLock()) {
  console.log(`Another fi-fore is running on ${profile.dir}; handing over to it. Set ${USER_DATA_DIR_ENV} for a separate copy.`);
  process.exit(0);
}
