import path from "node:path";
import { app } from "electron";
import { Features } from "../config/features";
import { INSTALLED_APP_DIR_NAME } from "../config/installedAppDir";

/**
 * Environment variable carrying the server-mode data root. Required, not
 * defaulted, when `Features.SERVER_MODE` is on — same reasoning as
 * `getSessionSecret()` in `src/config/serverAuth.ts`: a silently-defaulted
 * data root risks a multi-household deploy writing into the wrong directory
 * (e.g. an ephemeral container filesystem) with no warning. Security over
 * Convenience.
 */
const SERVER_DATA_DIR_ENV_VAR = "FIFORE_DATA_DIR";

/**
 * Resolves paths correctly for development, production (packaged Electron),
 * and server-mode (no Electron app object at all) environments.
 */
export class PathUtils {
  private static isPackaged: boolean | null = null;

  /** Check if app is running in packaged mode */
  private static getIsPackaged(): boolean {
    if (PathUtils.isPackaged === null) {
      try {
        PathUtils.isPackaged = app.isPackaged;
      } catch {
        // If electron app is not available (e.g., in tests), assume development
        PathUtils.isPackaged = false;
      }
    }
    return PathUtils.isPackaged;
  }

  /** Get path to public directory */
  static getPublicPath(): string {
    if (PathUtils.getIsPackaged()) {
      // In production, public is inside the asar
      return path.join(process.resourcesPath, "app.asar", "public");
    }
    // In development, go up from dist to project root
    return path.join(__dirname, "..", "..", "public");
  }

  /** Get path to migrations directory */
  static getMigrationsPath(): string {
    if (PathUtils.getIsPackaged()) {
      // In production, migrations are in extraResources
      return path.join(process.resourcesPath, "migrations");
    }
    // In development, relative to dist/database
    return path.join(__dirname, "..", "database", "migrations");
  }

  // Server mode first: a server process has no Electron app, so the packaged branch would land on cwd.
  static getDatabasePath(): string {
    if (Features.SERVER_MODE) {
      return path.join(PathUtils.getServerDataDirectory(), "transactions.sqlite");
    }

    if (PathUtils.getIsPackaged()) {
      // Default userData, not the moved one (#1896); no cwd fallback, it would open an empty household (#1931).
      try {
        return path.join(app.getPath("appData"), INSTALLED_APP_DIR_NAME, "data", "transactions.sqlite");
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Cannot find fi-fore's data folder: ${reason}`);
      }
    }
    return path.join(process.cwd(), "data", "transactions.sqlite");
  }

  /** Resolve the server-mode data root, throwing if server mode is active and none is configured */
  private static getServerDataDirectory(): string {
    const dataDir = process.env[SERVER_DATA_DIR_ENV_VAR];
    if (!dataDir) {
      throw new Error(
        `${SERVER_DATA_DIR_ENV_VAR} must be set when running in server mode ` +
          "(FIFORE_SERVER_MODE=true). Set it to an absolute path for this " +
          "deployment's data directory, e.g. FIFORE_DATA_DIR=/var/lib/fi-fore.",
      );
    }
    // A relative value would resolve against whatever directory the process
    // happened to start in — the same silent wrong-directory failure that
    // requiring this variable at all exists to prevent, just one step later.
    if (!path.isAbsolute(dataDir)) {
      throw new Error(
        `${SERVER_DATA_DIR_ENV_VAR} must be an absolute path, got ` +
          `${JSON.stringify(dataDir)}. A relative path resolves against the ` +
          "process's working directory, which is not a stable location for a " +
          "deployment's data.",
      );
    }
    return dataDir;
  }

  /** Reset the isPackaged cache (for testing purposes) */
  static resetCache(): void {
    PathUtils.isPackaged = null;
  }
}
