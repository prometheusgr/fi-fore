// A database migrated from a CRLF checkout (Windows) must validate against the same migrations checked out with LF.

const fs = require("fs");
const os = require("os");
const path = require("path");
const nodeCrypto = require("crypto");
const { expect } = require("chai");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");

const SQL = "-- first\nCREATE TABLE t (id INTEGER PRIMARY KEY);\n";
const sha = (s) => nodeCrypto.createHash("sha256").update(s.trim()).digest("hex");
// What 010 hashed to as released, from an LF and a CRLF checkout.
const LF_010 = "7b5cb0b09a634b89f24066e235994c637c53892c6a06493b5378061751b0ae27";
const CRLF_010 = "d918e95d89cfe576aa3ce1da6f2ffdf51e515777433a3ff23ec948e359406325";

describe("MigrationRunner line-ending tolerance", function () {
  let dir;
  let db;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-eol-"));
    fs.writeFileSync(path.join(dir, "001_t.sql"), SQL);
    db = new BetterSqlite3(":memory:");
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const runner = () => new MigrationRunner(db, dir, true);

  async function applyWithStoredChecksum(checksum) {
    await runner().runMigrations();
    db.prepare(
      "UPDATE schema_migrations SET checksum = ? WHERE version = 1",
    ).run(checksum);
  }

  it("accepts a checksum recorded from CRLF content", async () => {
    await applyWithStoredChecksum(sha(SQL.replace(/\n/g, "\r\n")));
    expect(runner().validateAppliedMigrations()).to.deep.equal([]);
    const result = await runner().runMigrations();
    expect(result.success).to.equal(true);
  });

  it("opens a database that applied migration 010 before its comments were reworded (#2292)", () => {
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, execution_time_ms INTEGER)");
    const insert = db.prepare("INSERT OR REPLACE INTO schema_migrations (version, name, checksum, execution_time_ms) VALUES (?, 'fix forecast data corruption', ?, 1)");
    const shipped = new MigrationRunner(db, undefined, true);
    for (const checksum of [LF_010, CRLF_010]) {
      insert.run(10, checksum);
      expect(shipped.validateAppliedMigrations()).to.deep.equal([]);
      insert.run(10, sha("something else"));
      expect(shipped.validateAppliedMigrations()).to.have.lengthOf(1);
    }
  });

  it("still rejects a checksum for different content", async () => {
    await applyWithStoredChecksum(sha("something else"));
    expect(runner().validateAppliedMigrations()).to.have.lengthOf(1);
  });
});
