// #471: a migration that rebuilds a parent table can opt out of FK enforcement so ON DELETE CASCADE does not wipe its children.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { expect } = require("chai");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const PARENT_AND_CHILD = `
  CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT);
  CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE);
  INSERT INTO parent (id, name) VALUES (1, 'kept');
  INSERT INTO child (id, parent_id) VALUES (10, 1);
`;

const REBUILD_PARENT = `
  CREATE TABLE parent_new (id INTEGER PRIMARY KEY, name TEXT, extra TEXT);
  INSERT INTO parent_new (id, name) SELECT id, name FROM parent;
  DROP TABLE parent;
  ALTER TABLE parent_new RENAME TO parent;
`;

describe("MigrationRunner foreign-keys-off directive (#471)", function () {
  let dir;
  let db;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-fk-off-"));
    fs.writeFileSync(path.join(dir, "001_parent_and_child.sql"), PARENT_AND_CHILD);
    db = new BetterSqlite3(":memory:");
    db.pragma("foreign_keys = ON");
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const migrate = () => new MigrationRunner(db, dir, true).runMigrations();
  const childIds = () => db.prepare("SELECT id FROM child").all().map((r) => r.id);
  const foreignKeysOn = () => db.pragma("foreign_keys", { simple: true });

  it("cascade-deletes children when a rebuild runs with foreign keys on", async () => {
    fs.writeFileSync(path.join(dir, "002_rebuild_parent.sql"), REBUILD_PARENT);

    await migrate();

    expect(childIds()).to.deep.equal([]);
  });

  it("keeps children when the rebuild declares foreign keys off", async () => {
    fs.writeFileSync(
      path.join(dir, "002_rebuild_parent.sql"),
      `-- migration: foreign_keys=off\n${REBUILD_PARENT}`,
    );

    await migrate();

    expect(childIds()).to.deep.equal([10]);
    expect(foreignKeysOn()).to.equal(1);
  });

  it("rolls back and restores foreign keys when the rebuild leaves a dangling reference", async () => {
    fs.writeFileSync(
      path.join(dir, "002_drop_parent_row.sql"),
      "-- migration: foreign_keys=off\nDELETE FROM parent WHERE id = 1;",
    );

    let failure;
    try {
      await migrate();
    } catch (err) {
      failure = err;
    }

    expect(failure).to.be.an("error");
    expect(failure.message).to.include("foreign key check failed");
    expect(db.prepare("SELECT id FROM parent").all()).to.deep.equal([{ id: 1 }]);
    expect(db.prepare("SELECT version FROM schema_migrations").all()).to.deep.equal([{ version: 1 }]);
    expect(foreignKeysOn()).to.equal(1);
  });
});
