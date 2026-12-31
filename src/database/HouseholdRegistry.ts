/**
 * Household registry — the account-level store for Epic 03 (#106).
 *
 * Answers the one question login has to answer before any household database
 * is touched: *which household does this person belong to?* Everything else in
 * the app is per-household finance data; this is the one store that spans
 * households.
 *
 * Why its own database, not migration 036 of the per-household schema:
 * `src/database/migrations/` runs against every household's own
 * `transactions.sqlite`. Member records there would be replicated into every
 * household file, and login would have to open and scan every household on
 * disk to resolve an email. Here the same lookup is one indexed query against
 * one file.
 *
 * Layout:
 *
 *   data/
 *     registry.sqlite              <- this file (households, members)
 *     households/
 *       <household id>/transactions.sqlite
 *
 * The registry deliberately sits OUTSIDE `data/households/`, which
 * `listKnownHouseholdIds()` enumerates as household directories.
 *
 * See `docs/HOUSEHOLD_MEMBER_MODEL.md` for the design this implements.
 */

import BetterSqlite3 from "better-sqlite3";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { DatabaseManager } from "./DatabaseManager";

/** A household: the data and billing unit, one SQLite file of finance data. */
export interface Household {
  id: string;
  name: string;
  createdAt: string;
}

/** A member: a person who can log in and reach exactly one household's data */
export interface HouseholdMember {
  id: number;
  householdId: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface CreateHouseholdInput {
  name: string;
}

export interface AddMemberInput {
  email: string;
  displayName: string;
}

/**
 * Length of a minted household id, in base32 characters.
 *
 * A deliberate fixed constant, not a setting: it is tied to the id format
 * stored as a primary key and used as a directory name, so changing it is a
 * migration, not a preference. 26 characters of the 32-character alphabet is
 * 130 bits — collision-free without a uniqueness retry loop, and comfortably
 * inside DatabaseManager's 100-character household id limit.
 */
const HOUSEHOLD_ID_LENGTH = 26;

/**
 * Lowercase base32, digits first. Lowercase because
 * `getInstanceForHousehold()` lowercases every id before resolving it to a
 * directory: minting a mixed-case id would store one string in the registry
 * and open a different path on a case-sensitive filesystem. Digits-first so
 * the first character is never one that could collide with a reserved name.
 */
const HOUSEHOLD_ID_ALPHABET = "0123456789abcdefghijklmnopqrstuv";

/** Registry database filename, beside the households root. Schema-tied, not tunable. */
const REGISTRY_FILENAME = "registry.sqlite";

export class HouseholdRegistry {
  private db: BetterSqlite3.Database;
  private schemaVersion: number;

  private constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new BetterSqlite3(dbPath);
    // Members cascade from their household; without this SQLite ignores the
    // REFERENCES clause entirely and a bad household_id inserts cleanly.
    this.db.pragma("foreign_keys = ON");
    this.schemaVersion = this.runMigrations();
  }

  /** Open the registry for this deployment, creating and migrating it if needed */
  public static open(): HouseholdRegistry {
    return new HouseholdRegistry(HouseholdRegistry.getRegistryPath());
  }

  /**
   * Open the registry the same way `open()` does, for tests that have pointed
   * `TEST_DB_PATH` at a scratch directory. Asserts that guard is actually in
   * place — `open()` would otherwise happily create and migrate the real
   * production registry from inside a test run.
   */
  public static openForTesting(): HouseholdRegistry {
    if (!process.env.TEST_DB_PATH) {
      throw new Error(
        "HouseholdRegistry.openForTesting() requires TEST_DB_PATH to be set; " +
          "without it this would open the production registry.",
      );
    }
    return new HouseholdRegistry(HouseholdRegistry.getRegistryPath());
  }

  /**
   * Absolute path to the registry database.
   *
   * Resolved as a sibling of the households root so it honors the same
   * TEST_DB_PATH/NODE_ENV guard: a test must never open the production
   * registry and mint households into it.
   */
  public static getRegistryPath(): string {
    const householdsRoot = DatabaseManager.getHouseholdsRootDirectory();
    return path.join(path.dirname(householdsRoot), REGISTRY_FILENAME);
  }

  /** The registry's own schema version, independent of the per-household lineage. */
  public getSchemaVersion(): number {
    return this.schemaVersion;
  }

  public close(): void {
    this.db.close();
  }

  /** The raw better-sqlite3 handle, for tables this class does not own methods for */
  public getRawDatabase(): BetterSqlite3.Database {
    return this.db;
  }

  /** Create a household and mint its id */
  public createHousehold(input: CreateHouseholdInput): Household {
    const name = input.name?.trim();
    if (!name) {
      throw new Error("Household name is required.");
    }

    const id = HouseholdRegistry.mintHouseholdId();

    this.db
      .prepare("INSERT INTO households (id, name) VALUES (?, ?)")
      .run(id, name);

    return this.getHouseholdById(id) as Household;
  }

  public getHouseholdById(householdId: string): Household | null {
    const row = this.db
      .prepare("SELECT id, name, created_at FROM households WHERE id = ?")
      .get(householdId) as
      | { id: string; name: string; created_at: string }
      | undefined;

    return row
      ? { id: row.id, name: row.name, createdAt: row.created_at }
      : null;
  }

  /**
   * Rename a household. Touches only the display name — the id, and therefore
   * the data directory, is untouched by design.
   */
  public renameHousehold(householdId: string, name: string): void {
    const trimmed = name?.trim();
    if (!trimmed) {
      throw new Error("Household name is required.");
    }

    const result = this.db
      .prepare("UPDATE households SET name = ? WHERE id = ?")
      .run(trimmed, householdId);

    if (result.changes === 0) {
      throw new Error(`No such household: ${JSON.stringify(householdId)}`);
    }
  }

  /**
   * Delete a household and, via `ON DELETE CASCADE`, every member,
   * credential, and session under it.
   *
   * Registry-row-only: it does not touch the household's finance database on
   * disk. The one production caller (`AuthService.bootstrapFirstHousehold()`'s
   * rollback, #204) pairs this with `DatabaseManager.removeHouseholdOnDisk()`
   * first — a failed `provisionHouseholdDatabase()` can leave a data
   * directory and a cached instance behind even though the setup attempt as
   * a whole failed, so the registry row is only half of what needs undoing.
   * A household with real finance data getting a delete-and-purge UI is a
   * distinct, unbuilt feature, not this method's job.
   */
  public deleteHousehold(householdId: string): void {
    this.db.prepare("DELETE FROM households WHERE id = ?").run(householdId);
  }

  public listHouseholds(): Household[] {
    const rows = this.db
      .prepare("SELECT id, name, created_at FROM households ORDER BY created_at")
      .all() as Array<{ id: string; name: string; created_at: string }>;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
    }));
  }

  /** Add a member to a household */
  public addMember(
    householdId: string,
    input: AddMemberInput,
  ): HouseholdMember {
    const email = input.email?.trim().toLowerCase();
    const displayName = input.displayName?.trim();
    if (!email) throw new Error("Member email is required.");
    if (!displayName) throw new Error("Member display name is required.");

    if (!this.getHouseholdById(householdId)) {
      // Checked explicitly rather than relying on the foreign key, so the
      // error names the actual problem instead of surfacing SQLITE_CONSTRAINT.
      throw new Error(`No such household: ${JSON.stringify(householdId)}`);
    }

    const existing = this.findMemberByEmail(email);
    if (existing) {
      throw new Error(`That email is already registered to a household.`);
    }

    const result = this.db
      .prepare(
        "INSERT INTO household_members (household_id, email, display_name) VALUES (?, ?, ?)",
      )
      .run(householdId, email, displayName);

    return this.getMemberById(Number(result.lastInsertRowid)) as HouseholdMember;
  }

  /**
   * The login lookup: email in, household out.
   *
   * Case-insensitive because email addresses are; emails are stored lowercase
   * so this stays a plain indexed equality match rather than a scan.
   */
  public findMemberByEmail(email: string): HouseholdMember | null {
    const normalized = email?.trim().toLowerCase();
    if (!normalized) return null;

    const row = this.db
      .prepare(
        "SELECT id, household_id, email, display_name, created_at FROM household_members WHERE email = ?",
      )
      .get(normalized) as MemberRow | undefined;

    return row ? toMember(row) : null;
  }

  public getMemberById(memberId: number): HouseholdMember | null {
    const row = this.db
      .prepare(
        "SELECT id, household_id, email, display_name, created_at FROM household_members WHERE id = ?",
      )
      .get(memberId) as MemberRow | undefined;

    return row ? toMember(row) : null;
  }

  public listMembers(householdId: string): HouseholdMember[] {
    const rows = this.db
      .prepare(
        "SELECT id, household_id, email, display_name, created_at FROM household_members WHERE household_id = ? ORDER BY created_at",
      )
      .all(householdId) as MemberRow[];

    return rows.map(toMember);
  }

  public removeMember(memberId: number): void {
    this.db.prepare("DELETE FROM household_members WHERE id = ?").run(memberId);
  }

  /**
   * Create the household's own finance database, running the per-household
   * migrations against it.
   *
   * Separate from `createHousehold()` on purpose. The registry row is the
   * cheap, transactional part; provisioning runs every finance migration and
   * touches the filesystem. Keeping them separate means a failed provision
   * leaves a household row that can be retried, rather than a half-created
   * household whose registry row was rolled back but whose directory exists.
   *
   * After this resolves, `DatabaseManager.isProvisionedHousehold(id)` is true,
   * which is exactly the check `createHouseholdContextMiddleware()` makes.
   *
   * Bulk-provisioning many households back to back parks each one in
   * `DatabaseManager`'s LRU cache (capped at `DEFAULT_HOUSEHOLD_INSTANCE_CAP`),
   * which can evict connections actively serving requests. Out of scope for
   * this single-household API; tracked in #168 if a bulk path is ever needed.
   */
  public async provisionHouseholdDatabase(householdId: string): Promise<void> {
    if (!this.getHouseholdById(householdId)) {
      throw new Error(`No such household: ${JSON.stringify(householdId)}`);
    }

    // getInstanceForHousehold() only constructs the DatabaseManager and mkdirs
    // its directory synchronously — the SQLite file is opened and migrations
    // run lazily, inside the async ensureDatabase(), which waitUntilReady()
    // drives to completion. Without awaiting this, provisioning would report
    // success on an empty directory with no transactions.sqlite and no
    // schema: isProvisionedHousehold() only stats for the directory, so a
    // login against that household would resolve, then fail on the first
    // query. Resolution-time code must never call this for an unknown id,
    // which is why the middleware checks isProvisionedHousehold() first —
    // here it is exactly what we want.
    const dbManager = DatabaseManager.getInstanceForHousehold(householdId);
    await dbManager.waitUntilReady();
  }

  /**
   * Mint an opaque household id.
   *
   * Uses rejection-free sampling over a 32-character alphabet: each byte's low
   * 5 bits index the alphabet directly, so the distribution stays uniform
   * without a retry loop.
   */
  private static mintHouseholdId(): string {
    const bytes = crypto.randomBytes(HOUSEHOLD_ID_LENGTH);
    let id = "";
    for (let i = 0; i < HOUSEHOLD_ID_LENGTH; i++) {
      id += HOUSEHOLD_ID_ALPHABET[bytes[i] & 31];
    }
    return id;
  }

  /**
   * Apply the registry's own migrations, in order, recording each.
   *
   * A small dedicated runner rather than `MigrationRunner`: that class is
   * async and carries checksum/status machinery aimed at the per-household
   * finance schema's long lineage. The registry opens synchronously during
   * request-independent startup and has one table pair, so this stays a dozen
   * lines and keeps `open()` synchronous.
   */
  private runMigrations(): number {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS registry_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const migrationsDir = HouseholdRegistry.getMigrationsDirectory();
    const files = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith(".sql"))
      .sort();

    const applied = new Set(
      (
        this.db
          .prepare("SELECT version FROM registry_migrations")
          .all() as Array<{ version: number }>
      ).map((row) => row.version),
    );

    let latest = 0;
    for (const file of files) {
      const version = Number.parseInt(file.slice(0, 3), 10);
      if (Number.isNaN(version)) {
        throw new Error(`Registry migration has no version prefix: ${file}`);
      }

      if (applied.has(version)) {
        latest = Math.max(latest, version);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      // One transaction per migration: a failure leaves the registry at the
      // last complete version rather than half-applied. `latest` is only
      // advanced once this transaction actually commits — bumping it before
      // running the migration would report a version as the schema version
      // even when the migration that defines it just threw.
      this.db.transaction(() => {
        this.db.exec(sql);
        this.db
          .prepare(
            "INSERT INTO registry_migrations (version, name) VALUES (?, ?)",
          )
          .run(version, file);
      })();
      latest = Math.max(latest, version);
    }

    return latest;
  }

  private static getMigrationsDirectory(): string {
    return path.join(__dirname, "registry-migrations");
  }
}

interface MemberRow {
  id: number;
  household_id: string;
  email: string;
  display_name: string;
  created_at: string;
}

function toMember(row: MemberRow): HouseholdMember {
  return {
    id: row.id,
    householdId: row.household_id,
    email: row.email,
    displayName: row.display_name,
    createdAt: row.created_at,
  };
}
