import BetterSqlite3 from "better-sqlite3";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";

export interface Migration {
  version: number;
  name: string;
  filename: string;
  checksum: string;
  sql: string;
}

export interface MigrationRecord {
  version: number;
  name: string;
  checksum: string;
  applied_at: string;
  execution_time_ms: number;
}

export interface MigrationOptions {
  targetVersion?: number;
  dryRun?: boolean;
  continueOnError?: boolean;
}

export interface MigrationResult {
  success: boolean;
  migrationsApplied: number;
  migrationsSkipped: number;
  errors: Array<{ version: number; name: string; error: string }>;
  /** Migrations left pending because their blocked-while query found a row; a later run retries them. */
  blocked: Array<{ version: number; name: string; reason: string }>;
  duration: number;
}

// Opt-in for table rebuilds: DROP TABLE on a parent would otherwise fire ON DELETE CASCADE on its children (#471).
const FOREIGN_KEYS_OFF_DIRECTIVE = /^--\s*migration:\s*foreign_keys=off\s*$/m;
// Waits for the household's data (#1724); later migrations still run, so none may depend on a gated one.
const BLOCKED_WHILE_DIRECTIVE = /^--\s*migration:\s*blocked-while=(.+)$/m;
const BLOCKED_REASON_DIRECTIVE = /^--\s*migration:\s*blocked-reason=(.+)$/m;
// Released migrations whose comments, never their SQL, were reworded later (#2292): their first checksums, LF then CRLF.
const REWORDED_CHECKSUMS: Record<number, string[]> = {
  10: [
    "7b5cb0b09a634b89f24066e235994c637c53892c6a06493b5378061751b0ae27",
    "d918e95d89cfe576aa3ce1da6f2ffdf51e515777433a3ff23ec948e359406325",
  ],
};

export class MigrationRunner {
  private db: BetterSqlite3.Database;
  private migrationsDir: string;
  private isTestMode: boolean;

  constructor(
    db: BetterSqlite3.Database,
    migrationsDir?: string,
    isTestMode: boolean = false,
  ) {
    this.db = db;
    this.isTestMode = isTestMode;
    this.migrationsDir = migrationsDir || path.join(__dirname, "migrations");
  }

  // Throws when the directory can't be read: 0 would mean "no migrations", a wrong schema version (#2638).
  static latestVersionIn(migrationsDir: string): number {
    let files: string[];
    try {
      files = fs.readdirSync(migrationsDir);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Migrations directory could not be read: ${migrationsDir} (${reason})`);
    }
    const versions = files
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .map((f) => parseInt(f.substring(0, 3), 10));
    return versions.length === 0 ? 0 : Math.max(...versions);
  }

  private ensureMigrationsTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        execution_time_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_schema_migrations_applied_at
        ON schema_migrations(applied_at);
    `);
  }

  private discoverMigrations(): Migration[] {
    if (!fs.existsSync(this.migrationsDir)) {
      throw new Error(`Migrations directory not found: ${this.migrationsDir}`);
    }

    const files = fs
      .readdirSync(this.migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    const migrations: Migration[] = [];

    for (const filename of files) {
      const match = filename.match(/^(\d+)_(.+)\.sql$/);
      if (!match) {
        console.warn(`Skipping invalid migration filename: ${filename}`);
        continue;
      }

      const version = parseInt(match[1], 10);
      const name = match[2].replace(/_/g, " ");
      const filepath = path.join(this.migrationsDir, filename);
      const sql = fs.readFileSync(filepath, "utf-8");
      const checksum = this.calculateChecksum(sql);

      migrations.push({ version, name, filename, checksum, sql });
    }

    const versions = migrations.map((m) => m.version);
    const duplicates = versions.filter((v, i) => versions.indexOf(v) !== i);
    if (duplicates.length > 0) {
      throw new Error(`Duplicate migration versions found: ${duplicates.join(", ")}`);
    }

    return migrations;
  }

  private getAppliedMigrations(): MigrationRecord[] {
    return this.db
      .prepare("SELECT * FROM schema_migrations ORDER BY version ASC")
      .all() as MigrationRecord[];
  }

  /** Validate applied migration files without changing the database. */
  public validateAppliedMigrations(): string[] {
    const allMigrations = this.discoverMigrations();
    const appliedMigrations = this.getAppliedMigrations();
    const errors: string[] = [];

    for (const applied of appliedMigrations) {
      const migration = allMigrations.find((candidate) => candidate.version === applied.version);
      if (!migration) {
        errors.push(`Migration ${applied.version} (${applied.name}) is missing`);
      } else if (!this.checksumMatches(migration, applied.checksum)) {
        errors.push(`Migration ${applied.version} (${applied.name}) checksum does not match`);
      }
    }

    return errors;
  }

  private calculateChecksum(sql: string): string {
    return crypto.createHash("sha256").update(sql.trim()).digest("hex");
  }

  // Checkouts differ in line endings (Windows CRLF); a stored checksum from either must match.
  private checksumMatches(migration: Migration, stored: string): boolean {
    if (migration.checksum === stored) return true;
    if (REWORDED_CHECKSUMS[migration.version]?.includes(stored)) return true;
    const lf = migration.sql.replace(/\r\n/g, "\n");
    return [lf, lf.replace(/\n/g, "\r\n")].some((sql) => this.calculateChecksum(sql) === stored);
  }

  private executeMigration(migration: Migration): number {
    if (!FOREIGN_KEYS_OFF_DIRECTIVE.test(migration.sql)) return this.applyMigration(migration);

    // PRAGMA foreign_keys is a no-op inside a transaction, so it must be switched outside one.
    const previous = this.db.pragma("foreign_keys", { simple: true });
    this.db.pragma("foreign_keys = OFF");
    try {
      return this.applyMigration(migration, () => this.assertNoForeignKeyViolations());
    } finally {
      this.db.pragma(`foreign_keys = ${previous ? "ON" : "OFF"}`);
    }
  }

  private blockedReason(migration: Migration): string | null {
    const query = migration.sql.match(BLOCKED_WHILE_DIRECTIVE)?.[1].trim();
    if (!query || this.db.prepare(query).get() === undefined) return null;
    return migration.sql.match(BLOCKED_REASON_DIRECTIVE)?.[1].trim() ?? "Its blocked-while query found a row.";
  }

  private assertNoForeignKeyViolations(): void {
    const violations = this.db.pragma("foreign_key_check") as Array<{ table: string }>;
    if (violations.length > 0) {
      const tables = [...new Set(violations.map((v) => v.table))].join(", ");
      throw new Error(`foreign key check failed: ${violations.length} dangling row(s) in ${tables}`);
    }
  }

  private applyMigration(migration: Migration, verify: () => void = () => {}): number {
    const startTime = Date.now();

    const run = this.db.transaction(() => {
      this.db.exec(migration.sql);
      verify();
      const executionTime = Date.now() - startTime;
      this.db
        .prepare(
          `INSERT INTO schema_migrations (version, name, checksum, execution_time_ms)
           VALUES (?, ?, ?, ?)`,
        )
        .run(migration.version, migration.name, migration.checksum, executionTime);
      return executionTime;
    });

    return run() as number;
  }

  public async runMigrations(options: MigrationOptions = {}): Promise<MigrationResult> {
    const startTime = Date.now();
    const result: MigrationResult = {
      success: true,
      migrationsApplied: 0,
      migrationsSkipped: 0,
      errors: [],
      blocked: [],
      duration: 0,
    };

    try {
      this.ensureMigrationsTable();

      const allMigrations = this.discoverMigrations();
      const appliedMigrations = this.getAppliedMigrations();
      const appliedVersions = new Set(appliedMigrations.map((m) => m.version));

      console.log(`Found ${allMigrations.length} migration files`);
      console.log(`${appliedMigrations.length} migrations already applied`);

      for (const applied of appliedMigrations) {
        const migration = allMigrations.find((m) => m.version === applied.version);

        if (!migration) {
          const error = `Migration ${applied.version} (${applied.name}) was applied but file is missing`;
          console.error(error);
          result.errors.push({ version: applied.version, name: applied.name, error });
          result.success = false;
          if (!options.continueOnError) throw new Error(error);
          continue;
        }

        if (!this.checksumMatches(migration, applied.checksum)) {
          const error = `Migration ${applied.version} (${applied.name}) has been modified after being applied!`;
          console.error(error);
          result.errors.push({ version: applied.version, name: applied.name, error });
          result.success = false;
          if (!options.continueOnError) throw new Error(error);
        }
      }

      const pendingMigrations = allMigrations.filter((m) => {
        if (appliedVersions.has(m.version)) return false;
        if (options.targetVersion && m.version > options.targetVersion) return false;
        return true;
      });

      if (pendingMigrations.length === 0) {
        console.log("No pending migrations to run");
        result.duration = Date.now() - startTime;
        return result;
      }

      console.log(`Running ${pendingMigrations.length} pending migrations...`);

      for (const migration of pendingMigrations) {
        if (options.dryRun) {
          console.log(`[DRY RUN] Would apply migration ${migration.version}: ${migration.name}`);
          result.migrationsSkipped++;
          continue;
        }

        const reason = this.blockedReason(migration);
        if (reason !== null) {
          console.warn(`Migration ${migration.version} (${migration.name}) waits: ${reason}`);
          result.blocked.push({ version: migration.version, name: migration.name, reason });
          continue;
        }

        try {
          console.log(`Applying migration ${migration.version}: ${migration.name}...`);
          const executionTime = this.executeMigration(migration);
          console.log(`  ✓ Completed in ${executionTime}ms`);
          result.migrationsApplied++;
        } catch (error: unknown) {
          const errorMsg = error instanceof Error ? error.message : String(error);
          console.error(`  ✗ Failed: ${errorMsg}`);
          result.errors.push({ version: migration.version, name: migration.name, error: errorMsg });
          result.success = false;
          if (!options.continueOnError) throw error;
        }
      }

      result.duration = Date.now() - startTime;

      if (result.success) {
        console.log(`✓ All migrations completed successfully in ${result.duration}ms`);
      } else {
        console.error(`✗ Migrations completed with errors (${result.errors.length} failed)`);
      }

      return result;
    } catch (error: unknown) {
      result.success = false;
      result.duration = Date.now() - startTime;
      console.error("Migration failed:", error);
      throw error;
    }
  }

  public async getCurrentVersion(): Promise<number> {
    try {
      this.ensureMigrationsTable();
      const applied = this.getAppliedMigrations();
      if (applied.length === 0) return 0;
      return Math.max(...applied.map((m) => m.version));
    } catch (error) {
      console.error("Error getting current version:", error);
      return 0;
    }
  }

  public async getStatus(): Promise<{
    currentVersion: number;
    pendingMigrations: number;
    appliedMigrations: MigrationRecord[];
  }> {
    this.ensureMigrationsTable();
    const allMigrations = this.discoverMigrations();
    const appliedMigrations = this.getAppliedMigrations();
    const currentVersion =
      appliedMigrations.length > 0
        ? Math.max(...appliedMigrations.map((m) => m.version))
        : 0;
    const pendingMigrations = allMigrations.filter(
      (m) => !appliedMigrations.find((a) => a.version === m.version),
    ).length;

    return { currentVersion, pendingMigrations, appliedMigrations };
  }
}
