import BetterSqlite3 from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { MigrationRunner, MigrationResult } from "./MigrationRunner";
import { PathUtils } from "../utils/pathUtils";
import { seedStarterCategories } from "./starterCategories";
import { StatementCache } from "./StatementCache";

export interface StartupDiagnostics {
  dbPath: string;
  walPath: string;
  walExists: boolean;
  pendingRestorePath: string;
  pendingRestoreExists: boolean;
  autoBackupDir: string;
  latestAutoBackupPath: string | null;
  latestAutoBackupTime: string | null;
}

export interface AutomaticBackupResult {
  created: boolean;
  backupPath?: string;
  message: string;
}

export interface RestoreBackupResult {
  pendingPath: string;
  restoredFrom: string;
}

export interface ArchiveWalResult {
  archived: boolean;
  archivedPath?: string;
  message: string;
}

type SqlParam = string | number | boolean | null | Buffer;

/** Household ids become directory names on disk — keep them to a safe, predictable charset. */
const HOUSEHOLD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** Conservative cap well under Windows' legacy 260-char MAX_PATH once joined with the rest of the path. */
const HOUSEHOLD_ID_MAX_LENGTH = 100;
/** Reserved on Windows regardless of extension — illegal as a file or directory name. */
const WINDOWS_RESERVED_NAMES = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

/** Directory names the household tree uses for its own bookkeeping, which a household id must never shadow */
const RESERVED_HOUSEHOLD_DIRECTORY_NAMES = new Set(["backups", "auto"]);

/** File absent means a brand-new household; a migration could not tell this one from an existing database. */
function isNewDatabaseFile(dbPath: string): boolean {
  return !fs.existsSync(dbPath);
}

function assertValidHouseholdId(householdId: unknown): asserts householdId is string {
  if (
    typeof householdId !== "string" ||
    householdId.length > HOUSEHOLD_ID_MAX_LENGTH ||
    !HOUSEHOLD_ID_PATTERN.test(householdId) ||
    WINDOWS_RESERVED_NAMES.has(householdId.toUpperCase()) ||
    RESERVED_HOUSEHOLD_DIRECTORY_NAMES.has(householdId.toLowerCase())
  ) {
    throw new Error(`Invalid household id: ${JSON.stringify(householdId)}`);
  }
}

// Numbers every connection the process opens, so a reopened file never repeats an earlier change stamp.
let connectionsOpened = 0;

export class DatabaseManager {
  /** Sane default cap on concurrently-open household connections in one process. */
  public static readonly DEFAULT_HOUSEHOLD_INSTANCE_CAP = 50;

  private static instance: DatabaseManager | null = null;
  private static readonly testInstances: Map<string, DatabaseManager> = new Map();
  // Insertion order doubles as recency order: getInstanceForHousehold() moves
  // an id to the end on every access, so the first key is always the LRU one.
  private static readonly householdInstances: Map<string, DatabaseManager> = new Map();
  // Keyed by the real database's path: each household's sample sits beside its own file. LRU order, same cap (#1571).
  private static readonly sampleInstances: Map<string, DatabaseManager> = new Map();
  private static householdInstanceCap = DatabaseManager.DEFAULT_HOUSEHOLD_INSTANCE_CAP;
  /**
   * In-flight eviction closes. Eviction removes a registry entry only after
   * close() resolves, so callers that need to observe the settled registry
   * (tests, shutdown) await these via settlePendingEvictions().
   */
  private static pendingEvictions: Set<Promise<void>> = new Set();

  private db: BetterSqlite3.Database | null = null;
  private connectionNumber = 0;
  private readonly statements = new StatementCache();
  private readonly dbPath: string;
  private readonly householdId: string | null;
  /**
   * Operations that have started and not yet finished on this instance.
   * Eviction must never close a connection while this is above zero:
   * repositories cache their DatabaseManager for their whole lifetime, so an
   * instance sitting at the LRU end of the map can still be mid-query — or
   * mid-transaction, where closing the handle makes both COMMIT and its
   * fallback ROLLBACK throw while the pending write survives.
   */
  private inFlightOperations: number = 0;
  /**
   * True from the moment a restore starts draining in-flight operations
   * until the swap finishes. Guards against a second restore request for the
   * same household racing the first — both would otherwise wait on
   * inFlightOperations independently, close() each other's freshly-reopened
   * connection, and could interleave their pending-restore file writes.
   */
  private isRestoring: boolean = false;
  /**
   * Migrations applied the last time this instance opened its connection —
   * i.e. this run, not the total ever applied to the file. Deploy-time
   * orchestration reports this so the number actually changes when a new
   * migration lands.
   */
  private lastRunMigrationsApplied: number = 0;
  private lastRunMigrationsBlocked: MigrationResult["blocked"] = [];
  private storesTransactionAccountNames = false;
  private isClosing: boolean = false;
  private isInitializing: boolean = false;
  private hasInitializedSuccessfully: boolean = false;
  private readonly isTestInstance: boolean;
  private migrationRunner: MigrationRunner | null = null;

  private constructor(options?: {
    dbPath?: string;
    isTestInstance?: boolean;
    householdId?: string;
  }) {
    const dbPath = options?.dbPath;
    this.isTestInstance = options?.isTestInstance ?? !!dbPath;
    this.householdId = options?.householdId ?? null;

    if (dbPath) {
      this.dbPath = dbPath;
    } else {
      const testDbPath = process.env.TEST_DB_PATH;
      const nodeEnv = process.env.NODE_ENV;

      if (!testDbPath && (nodeEnv === "test" || nodeEnv === "e2e")) {
        throw new Error(
          "TEST_DB_PATH must be set in test/e2e to avoid using the production database.",
        );
      }

      this.dbPath = testDbPath || PathUtils.getDatabasePath();
    }

    const dataDir = path.dirname(this.dbPath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!this.isTestInstance) {
      const pendingPath = this.dbPath + ".pending-restore";
      if (fs.existsSync(pendingPath)) {
        try {
          if (fs.existsSync(this.dbPath)) fs.unlinkSync(this.dbPath);
          fs.renameSync(pendingPath, this.dbPath);
          console.log("Applied pending restore from", pendingPath);
        } catch (err) {
          console.error("Failed to apply pending restore:", err);
        }
      }

    }
  }

  public static getInstance(): DatabaseManager {
    if (!DatabaseManager.instance) {
      DatabaseManager.instance = new DatabaseManager({ isTestInstance: false });
    }
    return DatabaseManager.instance;
  }

  /** Like getInstance(), but returns null instead of constructing one if none exists yet. */
  public static getOpenInstance(): DatabaseManager | null {
    return DatabaseManager.instance;
  }

  /** Highest migration version this build ships. Throws if the migrations directory is unreadable. */
  public static getLatestMigrationVersion(): number {
    return MigrationRunner.latestVersionIn(PathUtils.getMigrationsPath());
  }

  /** Validate a backup without modifying the live database or the backup file. */
  public static validateBackupFile(sourcePath: string): void {
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Backup file not found: ${sourcePath}`);
    }

    const backupDb = new BetterSqlite3(sourcePath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      const integrity = backupDb.pragma("integrity_check", { simple: true }) as string;
      if (integrity !== "ok") throw new Error("SQLite integrity check failed");

      const migrationErrors = new MigrationRunner(
        backupDb,
        PathUtils.getMigrationsPath(),
        true,
      ).validateAppliedMigrations();
      if (migrationErrors.length > 0) {
        throw new Error(
          `Backup migration validation failed: ${migrationErrors.join("; ")}`,
        );
      }
    } finally {
      backupDb.close();
    }
  }

  public static getTestInstance(dbPath: string): DatabaseManager {
    if (!DatabaseManager.testInstances.has(dbPath)) {
      DatabaseManager.testInstances.set(
        dbPath,
        new DatabaseManager({ dbPath, isTestInstance: true }),
      );
    }
    const instance = DatabaseManager.testInstances.get(dbPath);
    if (!instance) throw new Error(`Failed to create test instance for path: ${dbPath}`);
    return instance;
  }

  public isTest(): boolean {
    return this.isTestInstance;
  }

  public static clearTestInstance(dbPath: string): void {
    DatabaseManager.testInstances.delete(dbPath);
  }

  /**
   * Resolve a household id to its own dedicated SQLite file and return a
   * (lazily-opened) DatabaseManager for it. Multiple households can be open
   * concurrently in one process without cross-talk. Does not affect the
   * desktop singleton returned by getInstance().
   */
  public static getInstanceForHousehold(householdId: unknown): DatabaseManager {
    assertValidHouseholdId(householdId);
    // Filesystems this app targets (NTFS, default APFS/HFS+) resolve directory
    // names case-insensitively — normalize so two differently-cased ids for
    // the same household can never open two independent connections to one
    // underlying file.
    const key = householdId.toLowerCase();

    const existing = DatabaseManager.householdInstances.get(key);
    if (existing) {
      // Re-insert to mark as most-recently-used (Map preserves insertion order).
      DatabaseManager.householdInstances.delete(key);
      DatabaseManager.householdInstances.set(key, existing);
      return existing;
    }

    const dbPath = DatabaseManager.getHouseholdDatabasePath(key);
    // Pass the normalized key, not the raw id: the backup directory must
    // match the registry key, or two differently-cased ids for the same
    // household would back up into two separate directories.
    const instance = new DatabaseManager({ dbPath, isTestInstance: false, householdId: key });
    DatabaseManager.householdInstances.set(key, instance);
    DatabaseManager.evictLeastRecentlyUsedHouseholdsIfNeeded();
    return instance;
  }

  /** The sample household's database beside `real`'s file; never the same file as `real` */
  public static getSampleInstanceFor(real: DatabaseManager): DatabaseManager {
    const samplePath = DatabaseManager.samplePathFor(real.dbPath);
    const existing = DatabaseManager.sampleInstances.get(samplePath);
    if (existing) {
      DatabaseManager.sampleInstances.delete(samplePath);
      DatabaseManager.sampleInstances.set(samplePath, existing);
      return existing;
    }
    const instance = new DatabaseManager({ dbPath: samplePath, isTestInstance: real.isTestInstance });
    DatabaseManager.sampleInstances.set(samplePath, instance);
    DatabaseManager.evictLeastRecentlyUsedIfNeeded(DatabaseManager.sampleInstances, "sample");
    return instance;
  }

  /** Close the sample beside `real` but keep its file; a busy one stays open, as eviction leaves it (#1571) */
  public static async releaseSampleInstanceFor(real: DatabaseManager): Promise<void> {
    const samplePath = DatabaseManager.samplePathFor(real.dbPath);
    const instance = DatabaseManager.sampleInstances.get(samplePath);
    if (!instance || instance.hasInFlightOperations() || instance.isRestoreInProgress()) return;
    await DatabaseManager.closeAndUnregister(DatabaseManager.sampleInstances, samplePath, instance, "sample");
  }

  /** Paths of the sample databases currently registered (open or reopenable on next use). */
  public static getOpenSamplePaths(): string[] {
    return Array.from(DatabaseManager.sampleInstances.keys());
  }

  /** Close the sample beside `real` and delete its file, so the next open starts fresh */
  public static async discardSampleInstanceFor(real: DatabaseManager): Promise<void> {
    const samplePath = DatabaseManager.samplePathFor(real.dbPath);
    const instance = DatabaseManager.sampleInstances.get(samplePath);
    DatabaseManager.sampleInstances.delete(samplePath);
    if (instance) await instance.close();
    for (const suffix of ["", "-wal", "-shm"]) {
      fs.rmSync(samplePath + suffix, { force: true });
    }
  }

  private static samplePathFor(realPath: string): string {
    const parsed = path.parse(realPath);
    return path.join(parsed.dir, `${parsed.name}.sample${parsed.ext || ".sqlite"}`);
  }

  /** Configure the cap on concurrently-open household instances (default: DEFAULT_HOUSEHOLD_INSTANCE_CAP). */
  public static setHouseholdInstanceCap(cap: number): void {
    if (!Number.isInteger(cap) || cap <= 0) {
      throw new Error(`Household instance cap must be a positive integer, got: ${cap}`);
    }
    DatabaseManager.householdInstanceCap = cap;
    DatabaseManager.evictLeastRecentlyUsedHouseholdsIfNeeded();
  }

  /**
   * Moves a household to the most-recently-used end of the registry. Called on
   * actual query use, not only on registry lookup.
   */
  private static touchHouseholdRecency(householdId: string): void {
    const instance = DatabaseManager.householdInstances.get(householdId);
    if (!instance) return;
    DatabaseManager.householdInstances.delete(householdId);
    DatabaseManager.householdInstances.set(householdId, instance);
  }

  /**
   * Closes least-recently-used households until the registry is back within
   * the cap, skipping any instance with work in flight.
   *
   * Skipping busy instances is what keeps eviction safe: repositories cache
   * their DatabaseManager for their whole lifetime, so the LRU entry may still
   * be mid-query. Closing it mid-transaction is worse than an error — the
   * COMMIT and its fallback ROLLBACK both throw while the pending write
   * survives, so a transaction that reports failure still leaves rows behind.
   *
   * The registry entry is removed only AFTER close() resolves, so a concurrent
   * resolve cannot build a second manager against the same SQLite file while
   * the first is still closing. Eviction uses an ordinary close(), never the
   * permanent close() the shutdown paths use: an evicted household must reopen
   * transparently on its next access.
   *
   * If every instance over the cap is busy the registry stays temporarily
   * above it — a bounded, self-correcting overshoot, and a far better outcome
   * than corrupting a live transaction to honor the cap on the exact tick it
   * was exceeded.
   */
  private static evictLeastRecentlyUsedHouseholdsIfNeeded(): void {
    DatabaseManager.evictLeastRecentlyUsedIfNeeded(DatabaseManager.householdInstances, "household");
    DatabaseManager.evictLeastRecentlyUsedIfNeeded(DatabaseManager.sampleInstances, "sample");
  }

  private static evictLeastRecentlyUsedIfNeeded(registry: Map<string, DatabaseManager>, label: string): void {
    const overBy = registry.size - DatabaseManager.householdInstanceCap;
    if (overBy <= 0) return;

    const victims: string[] = [];
    for (const [id, instance] of registry) {
      if (victims.length >= overBy) break;
      if (instance.hasInFlightOperations()) continue;
      // A restore in progress owns this instance's close()/file-swap
      // sequence. Evicting it here would call close() a second time
      // concurrently and, once eviction's finally() drops the registry
      // entry, let a fresh request construct a brand-new connection to
      // dbPath while the restore is still overwriting that same file.
      if (instance.isRestoreInProgress()) continue;
      victims.push(id);
    }

    for (const id of victims) {
      const instance = registry.get(id);
      if (instance) void DatabaseManager.closeAndUnregister(registry, id, instance, label);
    }
  }

  private static closeAndUnregister(
    registry: Map<string, DatabaseManager>,
    id: string,
    instance: DatabaseManager,
    label: string,
  ): Promise<void> {
    const eviction = instance
      .close()
      .catch((err) => {
        console.error(`Error closing evicted ${label} database (${id}):`, err);
      })
      .finally(() => {
        // Only drop the entry once the handle is actually released, and only
        // if this is still the same instance — a resolve during the close
        // may have legitimately replaced it.
        if (registry.get(id) === instance) {
          registry.delete(id);
        }
      });
    DatabaseManager.pendingEvictions.add(eviction);
    void eviction.finally(() => DatabaseManager.pendingEvictions.delete(eviction));
    return eviction;
  }

  /**
   * Resolves once every in-flight eviction has finished closing and has been
   * removed from the registry. Eviction is asynchronous — the entry is dropped
   * only after close() resolves — so callers that need to observe a settled
   * registry await this first.
   */
  public static async settlePendingEvictions(): Promise<void> {
    while (DatabaseManager.pendingEvictions.size > 0) {
      await Promise.allSettled([...DatabaseManager.pendingEvictions]);
    }
  }

  private static getHouseholdDatabasePath(householdId: string): string {
    return path.join(DatabaseManager.getHouseholdsRootDirectory(), householdId, "transactions.sqlite");
  }

  /**
   * Root directory holding every household's data directory. Resolved through
   * getEffectiveDataPath(), NOT PathUtils directly, so it honors the
   * TEST_DB_PATH/NODE_ENV guard — otherwise tests would enumerate and migrate
   * households in the real production data directory.
   */
  public static getHouseholdsRootDirectory(): string {
    return path.join(path.dirname(DatabaseManager.getEffectiveDataPath()), "households");
  }

  /**
   * List every household id known on disk (i.e. that has a data directory
   * under the households root), regardless of whether it currently has an
   * open in-process instance. Used by deploy-time migration orchestration.
   *
   * Applies the FULL id validation, not just the character pattern: the
   * households root also holds `backups/`, which getAutoBackupDirectory()
   * creates on the first normal shutdown. It matches the pattern but is a
   * reserved id, so a pattern-only filter listed it and every caller that
   * resolved the result threw.
   *
   * Ids are normalized to lowercase to match how getInstanceForHousehold()
   * resolves them. Returning a raw directory name like `LegacyMixed` would
   * resolve to `.../legacymixed/`, which aliases harmlessly on NTFS but on a
   * case-sensitive filesystem migrates a brand-new empty database while
   * leaving the real one untouched — and reports success.
   */
  public static listKnownHouseholdIds(): string[] {
    const householdsRoot = DatabaseManager.getHouseholdsRootDirectory();
    if (!fs.existsSync(householdsRoot)) return [];

    const ids = new Set<string>();
    for (const entry of fs.readdirSync(householdsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!DatabaseManager.isValidHouseholdId(entry.name)) continue;
      ids.add(entry.name.toLowerCase());
    }
    return [...ids];
  }

  /**
   * True when this household already has a data directory, i.e. it has been
   * provisioned. Unlike listKnownHouseholdIds(), this stats the one directory
   * it was asked about rather than enumerating the whole households root, so
   * it is safe to call on every request: request-time household resolution
   * does exactly one existence check regardless of how many households exist.
   *
   * Applies the same full id validation as getInstanceForHousehold(), so a
   * reserved or malformed id reports false rather than probing the filesystem.
   */
  public static isProvisionedHousehold(householdId: unknown): boolean {
    if (!DatabaseManager.isValidHouseholdId(householdId)) return false;
    const key = (householdId as string).toLowerCase();
    try {
      return fs
        .statSync(path.join(DatabaseManager.getHouseholdsRootDirectory(), key))
        .isDirectory();
    } catch {
      // Missing (ENOENT) or unreadable — either way, not usable.
      return false;
    }
  }

  /** True when `householdId` would be accepted by getInstanceForHousehold(). */
  public static isValidHouseholdId(householdId: unknown): boolean {
    try {
      assertValidHouseholdId(householdId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resolves the same base data path getInstance()'s singleton would use —
   * including the TEST_DB_PATH/NODE_ENV guard — WITHOUT constructing a
   * DatabaseManager. Household paths must honor this too, otherwise tests
   * silently write real household databases into the production data
   * directory (the exact hazard this guard exists to prevent for the
   * singleton).
   */
  private static getEffectiveDataPath(): string {
    const testDbPath = process.env.TEST_DB_PATH;
    const nodeEnv = process.env.NODE_ENV;

    if (!testDbPath && (nodeEnv === "test" || nodeEnv === "e2e")) {
      throw new Error(
        "TEST_DB_PATH must be set in test/e2e to avoid using the production database.",
      );
    }

    return testDbPath || PathUtils.getDatabasePath();
  }

  /**
   * Closes the household's connection (if open) before removing it from the
   * registry. Uses the instance's own close() (not a raw db.close()) so db/
   * migrationRunner are correctly nulled — a surviving reference to the
   * removed instance then transparently reopens on its next query instead of
   * throwing "connection is not open" against a stale handle.
   */
  public static clearHouseholdInstance(householdId: unknown): void {
    assertValidHouseholdId(householdId);
    const key = householdId.toLowerCase();
    const instance = DatabaseManager.householdInstances.get(key);
    DatabaseManager.householdInstances.delete(key);
    if (instance) {
      instance.close().catch((err) => {
        console.error(`Error closing database for household ${key}:`, err);
      });
    }
  }

  /**
   * Ids currently registered in the household instance map. Note this
   * reflects registration, not live connection state — an id stays listed
   * even if its underlying connection was closed (e.g. by clearHouseholdInstance's
   * caller re-fetching it, or between requests) as long as it hasn't been
   * removed from the registry.
   */
  public static getOpenHouseholdIds(): string[] {
    return Array.from(DatabaseManager.householdInstances.keys());
  }

  /**
   * Tear down a household's entire on-disk footprint and cached instance:
   * closes and evicts any open `DatabaseManager` (via `clearHouseholdInstance`)
   * then deletes its data directory.
   *
   * The one caller today is `AuthService.bootstrapFirstHousehold()`'s
   * rollback (#204): if
   * `provisionHouseholdDatabase()` fails partway (a migration throws after
   * the directory and SQLite file already exist, or after the instance was
   * cached), the registry row alone is not enough to undo — this is what
   * actually reclaims the directory and the stale cache entry, rather than
   * leaking one household-shaped directory per failed setup attempt.
   *
   * A no-op, not an error, when the household was never provisioned (nothing
   * on disk yet) — the common case, since most setup failures happen before
   * any file is written.
   */
  public static removeHouseholdOnDisk(householdId: unknown): void {
    assertValidHouseholdId(householdId);
    const key = householdId.toLowerCase();
    DatabaseManager.clearHouseholdInstance(key);

    const directory = path.join(
      DatabaseManager.getHouseholdsRootDirectory(),
      key,
    );
    fs.rmSync(directory, { recursive: true, force: true });
  }

  private initError: Error | null = null;

  private async ensureDatabase(): Promise<BetterSqlite3.Database> {
    if (this.isClosing) throw new Error("Database is closing, cannot perform operations");

    if (this.initError) throw this.initError;

    while (this.isInitializing) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    if (this.initError) throw this.initError;

    if (!this.db) {
      this.isInitializing = true;
      let isNewDatabase = false;
      try {
        console.log(`Initializing database at ${this.dbPath}`);

        // Asked before the open, which creates the file.
        isNewDatabase = isNewDatabaseFile(this.dbPath);

        // The constructor made it, but a parallel test's cleanup can remove it before the first open.
        fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
        this.db = new BetterSqlite3(this.dbPath);
        this.connectionNumber = ++connectionsOpened;
        this.db.pragma("journal_mode = WAL");
        this.db.pragma("foreign_keys = ON");

        console.log("Database connection established");

        this.migrationRunner = new MigrationRunner(
          this.db,
          PathUtils.getMigrationsPath(),
          this.isTestInstance,
        );

        const result = await this.migrationRunner.runMigrations();
        this.lastRunMigrationsApplied = result.migrationsApplied;
        this.lastRunMigrationsBlocked = result.blocked;
        this.storesTransactionAccountNames =
          this.db.prepare("SELECT 1 FROM pragma_table_info('transactions') WHERE name = 'account'").get() !== undefined;
        if (!result.success) {
          throw new Error(`Database migrations failed: ${result.errors.length} errors`);
        }

        const status = await this.migrationRunner.getStatus();
        console.log(`Database schema version: ${status.currentVersion}`);

        // Only a new file gets starter categories (#757), written to the handle: this object still can't query.
        if (isNewDatabase) {
          seedStarterCategories(this.db);
        }

        this.hasInitializedSuccessfully = true;
        console.log("Database initialized");
      } catch (error) {
        if (this.db) {
          try { this.db.close(); } catch (_) { /* ignore cleanup errors */ }
          this.db = null;
          this.statements.clear();
        }
        // A half-built new file would read as "not new" next launch and never be seeded.
        if (isNewDatabase) this.removeDatabaseFiles();
        this.initError = error instanceof Error ? error : new Error(String(error));
        throw error;
      } finally {
        this.isInitializing = false;
      }
    }

    if (!this.db) throw new Error("Database initialization failed");
    return this.db;
  }

  public async waitUntilReady(timeoutMs: number = 5000): Promise<void> {
    this.initError = null;
    const startTime = Date.now();
    const pollInterval = 50;

    while (Date.now() - startTime < timeoutMs) {
      if (this.isInitializing) {
        await new Promise((resolve) => setTimeout(resolve, pollInterval));
        continue;
      }
      try {
        await this.ensureDatabase();
        await this.allAsync("SELECT 1 as test");
        return;
      } catch (error) {
        console.error("Database not ready:", error instanceof Error ? error.message : error);
        if (this.initError) {
          throw this.initError;
        }
        await new Promise((resolve) => setTimeout(resolve, pollInterval));
      }
    }

    throw new Error(`Database failed to become ready within ${timeoutMs}ms`);
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  public getAutoBackupDirectory(): string {
    const dataDir = path.dirname(this.dbPath);
    const baseBackupDir = path.resolve(dataDir, "..", "backups", "auto");
    if (this.householdId) {
      return path.join(baseBackupDir, this.householdId);
    }
    return baseBackupDir;
  }

  public getStartupDiagnostics(): StartupDiagnostics {
    const walPath = `${this.dbPath}-wal`;
    const pendingRestorePath = `${this.dbPath}.pending-restore`;
    const autoBackupDir = this.getAutoBackupDirectory();

    let latestAutoBackupPath: string | null = null;
    let latestAutoBackupTime: string | null = null;

    if (fs.existsSync(autoBackupDir)) {
      const backupFiles = fs
        .readdirSync(autoBackupDir)
        .filter((file) => file.endsWith(".sqlite"))
        .map((file) => ({
          p: path.join(autoBackupDir, file),
          mtime: fs.statSync(path.join(autoBackupDir, file)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime);

      if (backupFiles.length > 0) {
        latestAutoBackupPath = backupFiles[0].p;
        // eslint-disable-next-line no-restricted-syntax -- stored instant surfaced to callers, not a displayed day
        latestAutoBackupTime = new Date(backupFiles[0].mtime).toISOString();
      }
    }

    return {
      dbPath: this.dbPath,
      walPath,
      walExists: fs.existsSync(walPath),
      pendingRestorePath,
      pendingRestoreExists: fs.existsSync(pendingRestorePath),
      autoBackupDir,
      latestAutoBackupPath,
      latestAutoBackupTime,
    };
  }

  public async createAutomaticBackup(retain: number = 20): Promise<AutomaticBackupResult> {
    if (this.isTestInstance) {
      return { created: false, message: "Skipped backup for test instance" };
    }

    if (!this.hasInitializedSuccessfully) {
      return {
        created: false,
        message: "Skipped automatic backup because database was not opened successfully in this session",
      };
    }

    if (!fs.existsSync(this.dbPath)) {
      return {
        created: false,
        message: "Skipped automatic backup because database file does not exist yet",
      };
    }

    const backupDir = this.getAutoBackupDirectory();
    fs.mkdirSync(backupDir, { recursive: true });

    // eslint-disable-next-line no-restricted-syntax -- UTC filename stamp avoids DST collisions
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = path.join(backupDir, `auto-close-${timestamp}.sqlite`);

    if (this.db) {
      await this.db.backup(backupPath);
    } else {
      fs.copyFileSync(this.dbPath, backupPath);
    }

    this.pruneAutoBackups(retain);

    return {
      created: true,
      backupPath,
      message: "Created automatic backup",
    };
  }

  public async restoreLatestAutoBackup(): Promise<RestoreBackupResult> {
    const backupDir = this.getAutoBackupDirectory();
    if (!fs.existsSync(backupDir)) {
      throw new Error(`No backup directory found: ${backupDir}`);
    }

    const backups = fs
      .readdirSync(backupDir)
      .filter((file) => file.endsWith(".sqlite"))
      .map((file) => ({
        p: path.join(backupDir, file),
        mtime: fs.statSync(path.join(backupDir, file)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime)
      .map(({ p }) => p);

    if (backups.length === 0) {
      throw new Error("No automatic backup files were found");
    }

    return this.restoreFromBackup(backups[0]);
  }

  /**
   * Restore this database from a backup file.
   *
   * With `applyImmediately` (server mode), the restored data must be visible
   * to the very next request against this household with no process restart
   * — that's the whole point of #112. That requires:
   *
   * - Rejecting a second concurrent restore outright rather than racing it
   *   (see `isRestoring`).
   * - Waiting out any query/transaction already in flight on this connection
   *   before closing it, the same guarantee eviction gives
   *   (`evictLeastRecentlyUsedHouseholdsIfNeeded`) — closing mid-transaction
   *   makes COMMIT and its fallback ROLLBACK both throw while the pending
   *   write survives.
   * - Clearing any leftover WAL/SHM files before the swap. A stale WAL still
   *   sitting next to the restored file holds frames from the database that
   *   existed before the restore; the next open would replay them over the
   *   backup's data and silently undo the restore.
   *
   * The instance is left closed but otherwise intact: the next
   * `ensureDatabase()` call (from any subsequent request for this household)
   * transparently reopens against the swapped-in file, same as it would
   * after an ordinary eviction.
   */
  public async restoreFromBackup(
    sourcePath: string,
    options: { applyImmediately?: boolean } = {},
  ): Promise<RestoreBackupResult> {
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Backup file not found: ${sourcePath}`);
    }

    if (this.isRestoring) {
      throw new Error("A restore is already in progress for this database.");
    }

    DatabaseManager.validateBackupFile(sourcePath);

    this.isRestoring = true;
    // Blocks new operations from starting (ensureDatabase() throws while
    // isClosing) for the whole drain-and-swap window, not just during
    // close() itself — otherwise a request arriving after the drain check
    // but before the file swap could open a fresh connection to the
    // half-restored file.
    this.isClosing = true;
    try {
      await this.waitForInFlightOperations();
      // close() itself flips isClosing false in its own finally once the
      // handle is released — reassert it so the guard covers the file swap
      // below too, not just the close.
      await this.close();
      this.isClosing = true;

      const pendingPath = `${this.dbPath}.pending-restore`;
      DatabaseManager.safeDeleteFile(pendingPath);
      // Staged and validated before anything about the live file is touched,
      // so a failure up to this point leaves the live database exactly as it
      // was — untouched, with a normal restart still able to try again.
      fs.copyFileSync(sourcePath, pendingPath);

      if (options.applyImmediately) {
        // Stale WAL/SHM frames belong to the pre-restore database; leaving
        // them next to the swapped-in file would let the next open replay
        // them over the backup's data and silently undo the restore. They
        // are deleted only now, immediately before the swap they would
        // otherwise corrupt — not earlier, so a failure before this point
        // still leaves a fully recoverable live database.
        DatabaseManager.safeDeleteFile(`${this.dbPath}-wal`);
        DatabaseManager.safeDeleteFile(`${this.dbPath}-shm`);
        // Copy to a same-directory temp file and rename it in, rather than
        // copying straight over dbPath: fs.rename is atomic on the same
        // volume, so a mid-copy failure (disk full, AV lock) leaves dbPath
        // untouched instead of a half-written file with its WAL already gone.
        const swapTempPath = `${this.dbPath}.restore-swap-tmp`;
        DatabaseManager.safeDeleteFile(swapTempPath);
        fs.copyFileSync(pendingPath, swapTempPath);
        fs.renameSync(swapTempPath, this.dbPath);
        DatabaseManager.safeDeleteFile(pendingPath);
      }

      return { pendingPath, restoredFrom: sourcePath };
    } finally {
      this.isRestoring = false;
      this.isClosing = false;
    }
  }

  /**
   * Polls until no operation is mid-flight on this instance, or gives up
   * after `timeoutMs`. A bound is required here, unlike eviction's plain skip
   * of busy instances: eviction just leaves a busy household connected and
   * tries again later, but a restore that waited forever would leave
   * isRestoring/isClosing stuck true — permanently blocking every later
   * request for this household with "Database is closing" — if a stalled
   * operation's promise never settles.
   */
  private async waitForInFlightOperations(
    timeoutMs: number = 30000,
    pollIntervalMs: number = 10,
  ): Promise<void> {
    const startTime = Date.now();
    while (this.hasInFlightOperations()) {
      if (Date.now() - startTime >= timeoutMs) {
        throw new Error(
          `Timed out after ${timeoutMs}ms waiting for in-flight operations to finish before restore.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  public async archiveWalAndRemove(): Promise<ArchiveWalResult> {
    const walPath = `${this.dbPath}-wal`;
    if (!fs.existsSync(walPath)) {
      return { archived: false, message: "WAL file does not exist" };
    }

    const incidentsDir = path.join(this.getAutoBackupDirectory(), "incidents");
    fs.mkdirSync(incidentsDir, { recursive: true });

    // eslint-disable-next-line no-restricted-syntax -- UTC filename stamp avoids DST collisions
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const archivedPath = path.join(incidentsDir, `wal-incident-${timestamp}.wal`);

    fs.copyFileSync(walPath, archivedPath);
    fs.unlinkSync(walPath);

    return {
      archived: true,
      archivedPath,
      message: "Archived WAL and removed active WAL file",
    };
  }

  /**
   * Create a backup of the open database at the given destination path.
   * Uses better-sqlite3's Online Backup API — safe while the database is open.
   */
  public async backup(destPath: string): Promise<void> {
    const db = await this.ensureDatabase();
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    await db.backup(destPath);
  }

  private pruneAutoBackups(retain: number): void {
    if (retain <= 0) return;
    const backupDir = this.getAutoBackupDirectory();
    if (!fs.existsSync(backupDir)) return;

    const backups = fs
      .readdirSync(backupDir)
      .filter((file) => file.endsWith(".sqlite"))
      .map((file) => ({
        p: path.join(backupDir, file),
        mtime: fs.statSync(path.join(backupDir, file)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime)
      .map(({ p }) => p);

    backups.slice(retain).forEach((backupPath) => {
      DatabaseManager.safeDeleteFile(backupPath);
    });
  }

  private static safeDeleteFile(filePath: string): void {
    if (!fs.existsSync(filePath)) return;
    try { fs.unlinkSync(filePath); } catch (error) {
      console.warn(`Failed to delete file ${filePath}:`, error);
    }
  }

  /** Migrations left pending when this instance last opened, waiting for the household's data (#1724). */
  public getLastRunMigrationsBlocked(): MigrationResult["blocked"] {
    return this.lastRunMigrationsBlocked;
  }

  /** Whether transactions still carry the stored account name: migration 076 drops it once no row needs it (#1724). */
  public async storesAccountNames(): Promise<boolean> {
    await this.ensureDatabase();
    return this.storesTransactionAccountNames;
  }

  /** Migrations applied when this instance last opened its connection. */
  public getLastRunMigrationsApplied(): number {
    return this.lastRunMigrationsApplied;
  }

  public async getMigrationRunner(): Promise<MigrationRunner> {
    await this.ensureDatabase();
    if (!this.migrationRunner) throw new Error("Migration runner not initialized");
    return this.migrationRunner;
  }

  /** Convert boolean params to 0/1 — better-sqlite3 does not accept booleans. */
  private static coerce(params: SqlParam[]): (string | number | bigint | Buffer | null)[] {
    return params.map((p) => (typeof p === "boolean" ? (p ? 1 : 0) : p));
  }

  /**
   * Marks this instance busy for the duration of `operation`, so eviction
   * skips it, and refreshes its recency. Recency has to be touched on actual
   * use rather than only on registry lookup: a household resolved once and
   * then queried constantly would otherwise sit at the LRU end and be chosen
   * as the victim precisely because it is the busiest.
   */
  private async trackOperation<T>(operation: () => Promise<T>): Promise<T> {
    this.inFlightOperations++;
    if (this.householdId) DatabaseManager.touchHouseholdRecency(this.householdId);
    try {
      return await operation();
    } finally {
      this.inFlightOperations--;
    }
  }

  /** True while any operation is running on this instance. */
  private hasInFlightOperations(): boolean {
    return this.inFlightOperations > 0;
  }

  /** True from the start of a restore's drain wait until its file swap finishes. */
  private isRestoreInProgress(): boolean {
    return this.isRestoring;
  }

  /** Moves on this connection's row writes, another's commits and a reopen (DDL runs only at open); null mid-transaction, where a read may yet be rolled back */
  public async changeStamp(): Promise<string | null> {
    return this.trackOperation(async () => {
      const db = await this.ensureDatabase();
      if (db.inTransaction) return null;
      const { version, changes } = this.statements
        .prepare(db, "SELECT data_version AS version, total_changes() AS changes FROM pragma_data_version")
        .get() as { version: number; changes: number };
      return `${this.connectionNumber}:${version}:${changes}`;
    });
  }

  /** Resolves to the number of rows the statement changed. */
  public async runAsync(sql: string, params?: SqlParam[]): Promise<number> {
    return this.trackOperation(async () => {
      const db = await this.ensureDatabase();
      return this.statements.prepare(db, sql).run(...DatabaseManager.coerce(params ?? [])).changes;
    });
  }

  public async allAsync<T = Record<string, unknown>>(
    sql: string,
    params?: SqlParam[],
  ): Promise<T[]> {
    return this.trackOperation(async () => {
      const db = await this.ensureDatabase();
      return this.statements.prepare(db, sql).all(...DatabaseManager.coerce(params ?? [])) as T[];
    });
  }

  public async getAsync<T = Record<string, unknown>>(
    sql: string,
    params?: SqlParam[],
  ): Promise<T | null> {
    return this.trackOperation(async () => {
      const db = await this.ensureDatabase();
      return (this.statements.prepare(db, sql).get(...DatabaseManager.coerce(params ?? [])) as T) ?? null;
    });
  }

  public async executeTransaction<T>(
    operations: (manager: DatabaseManager) => Promise<T>,
  ): Promise<T> {
    return this.trackOperation(() => this.executeTransactionInner(operations));
  }

  private readonly transactionScope = new AsyncLocalStorage<true>();

  private async executeTransactionInner<T>(
    operations: (manager: DatabaseManager) => Promise<T>,
  ): Promise<T> {
    const db = await this.ensureDatabase();
    // Only a call made inside an open transaction's own async flow joins it; a concurrent caller still fails at BEGIN
    if (this.transactionScope.getStore()) return operations(this);
    this.statements.prepare(db, "BEGIN").run();
    try {
      const result = await this.transactionScope.run(true, () => operations(this));
      this.statements.prepare(db, "COMMIT").run();
      return result;
    } catch (error) {
      try { this.statements.prepare(db, "ROLLBACK").run(); } catch (e) {
        console.error("Error during rollback:", e);
      }
      throw error;
    }
  }

  private removeDatabaseFiles(): void {
    for (const suffix of ["", "-wal", "-shm"]) {
      try { fs.rmSync(this.dbPath + suffix, { force: true }); } catch (_) { /* best effort */ }
    }
  }

  public async executeWithRetry<T>(
    operation: () => Promise<T>,
    maxRetries: number = 3,
    delayMs: number = 100,
  ): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error as Error;
        const isTransient =
          lastError.message.includes("database is locked") ||
          lastError.message.includes("SQLITE_BUSY") ||
          lastError.message.includes("cannot commit");

        if (!isTransient || attempt === maxRetries) throw error;

        const delay = delayMs * Math.pow(2, attempt - 1);
        console.warn(`Database operation failed (attempt ${attempt}/${maxRetries}), retrying in ${delay}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  public async getStats(): Promise<{
    totalTransactions: number;
    dbSizeMB: number;
    schemaVersion: number;
  }> {
    const countResult = await this.allAsync<{ count: number }>(
      "SELECT COUNT(*) as count FROM transactions",
    );

    let dbSizeMB = 0;
    try {
      const stats = fs.statSync(this.dbPath);
      dbSizeMB = stats.size / (1024 * 1024);
    } catch (err) {
      console.warn("Could not get database file size:", err);
    }

    let schemaVersion = 0;
    if (this.migrationRunner) {
      schemaVersion = await this.migrationRunner.getCurrentVersion();
    }

    return {
      totalTransactions: countResult[0]?.count || 0,
      dbSizeMB: Math.round(dbSizeMB * 100) / 100,
      schemaVersion,
    };
  }

  public async close(): Promise<void> {
    if (this.db) {
      this.isClosing = true;
      console.log("Closing database connection...");
      try {
        this.db.close();
        console.log("Database closed successfully");
      } catch (err) {
        console.error("Error closing database:", err);
        throw err;
      } finally {
        this.db = null;
        this.statements.clear();
        this.migrationRunner = null;
        this.isClosing = false;
      }
    }
  }

  /**
   * Close every open connection this process holds — the desktop singleton
   * (if open) and every open per-household connection — so process shutdown
   * flushes and closes all of them, not just one. Used by shutdown hooks
   * (SIGINT/SIGTERM/will-quit). A failure closing one connection does not
   * prevent the others from being closed.
   *
   * Purges the registries as it closes each connection (like resetInstance()
   * does for the singleton), so a caller that still holds a reference cannot
   * silently trigger ensureDatabase() to reopen the file after shutdown
   * believed everything was flushed and closed.
   */
  public static async closeAll(): Promise<void> {
    // Let any in-flight eviction finish first, so its deferred registry
    // removal cannot race the purge below and resurrect an entry.
    await DatabaseManager.settlePendingEvictions();

    const managers: DatabaseManager[] = [];
    if (DatabaseManager.instance) {
      managers.push(DatabaseManager.instance);
      DatabaseManager.instance = null;
    }
    for (const id of DatabaseManager.householdInstances.keys()) {
      const manager = DatabaseManager.householdInstances.get(id);
      if (manager) managers.push(manager);
    }
    DatabaseManager.householdInstances.clear();
    managers.push(...DatabaseManager.sampleInstances.values());
    DatabaseManager.sampleInstances.clear();

    for (const manager of managers) {
      try {
        await manager.close();
      } catch (err) {
        console.error(`Error closing database at ${manager.dbPath}:`, err);
      }
    }
  }

  public static resetInstance(): void {
    if (DatabaseManager.instance?.db) {
      try { DatabaseManager.instance.db.close(); } catch (err) {
        console.error("Error closing database during reset:", err);
      }
    }
    DatabaseManager.instance = null;
  }

  public static resetInstanceToPath(newPath: string): DatabaseManager {
    DatabaseManager.instance = null;
    DatabaseManager.instance = new DatabaseManager({
      dbPath: newPath,
      isTestInstance: false,
    });
    return DatabaseManager.instance;
  }
}

export const getDatabase = () => DatabaseManager.getInstance();
