// #1724: a migration can wait for the household's data; it stays pending, the app opens, and later ones still run.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { expect } = require("chai");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const GATED = [
  "-- migration: blocked-while=SELECT 1 FROM item WHERE ready = 0 LIMIT 1",
  "-- migration: blocked-reason=Some items are not ready yet.",
  "ALTER TABLE item DROP COLUMN ready;",
].join("\n");

describe("MigrationRunner blocked-while directive (#1724)", function () {
  let dir;
  let db;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-blocked-"));
    fs.writeFileSync(path.join(dir, "001_items.sql"), "CREATE TABLE item (id INTEGER PRIMARY KEY, ready INTEGER);");
    fs.writeFileSync(path.join(dir, "002_drop_ready.sql"), GATED);
    fs.writeFileSync(path.join(dir, "003_notes.sql"), "CREATE TABLE note (id INTEGER PRIMARY KEY);");
    db = new BetterSqlite3(":memory:");
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const migrate = () => new MigrationRunner(db, dir, true).runMigrations();
  const applied = () => db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version);
  const columns = () => db.prepare("PRAGMA table_info(item)").all().map((c) => c.name);

  it("applies the migration when its condition finds nothing", async () => {
    const result = await migrate();

    expect(result.success).to.equal(true);
    expect(result.blocked).to.deep.equal([]);
    expect(applied()).to.deep.equal([1, 2, 3]);
    expect(columns()).to.deep.equal(["id"]);
  });

  it("leaves it pending with its reason, changes nothing it would have, and still runs later migrations", async () => {
    await new MigrationRunner(db, dir, true).runMigrations({ targetVersion: 1 });
    db.exec("INSERT INTO item (id, ready) VALUES (1, 0)");

    const result = await migrate();

    expect(result.success).to.equal(true);
    expect(result.blocked).to.deep.equal([{ version: 2, name: "drop ready", reason: "Some items are not ready yet." }]);
    expect(applied()).to.deep.equal([1, 3]);
    expect(columns()).to.deep.equal(["id", "ready"]);
  });

  it("applies it on a later run once the condition clears", async () => {
    await new MigrationRunner(db, dir, true).runMigrations({ targetVersion: 1 });
    db.exec("INSERT INTO item (id, ready) VALUES (1, 0)");
    await migrate();

    db.exec("UPDATE item SET ready = 1");
    const result = await migrate();

    expect(result.blocked).to.deep.equal([]);
    expect(applied()).to.deep.equal([1, 2, 3]);
    expect(columns()).to.deep.equal(["id"]);
  });
});
