const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("latest migration version lookup (#2638)", function () {
  let dir;

  beforeEach(function () {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-migrations-"));
  });

  afterEach(function () {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("throws when the migrations directory cannot be read instead of returning 0", function () {
    const missing = path.join(dir, "does-not-exist");
    expect(() => MigrationRunner.latestVersionIn(missing)).to.throw(/Migrations directory/);
  });

  it("returns 0 for a readable directory with no migrations", function () {
    fs.writeFileSync(path.join(dir, "notes.txt"), "not a migration");
    expect(MigrationRunner.latestVersionIn(dir)).to.equal(0);
  });

  it("returns the highest NNN_ version, ignoring other files", function () {
    fs.writeFileSync(path.join(dir, "001_first.sql"), "");
    fs.writeFileSync(path.join(dir, "012_twelfth.sql"), "");
    fs.writeFileSync(path.join(dir, "007_seventh.sql"), "");
    fs.writeFileSync(path.join(dir, "readme.md"), "");
    expect(MigrationRunner.latestVersionIn(dir)).to.equal(12);
  });

  it("exposes the packaged migrations' latest version on DatabaseManager", function () {
    expect(DatabaseManager.getLatestMigrationVersion()).to.be.a("number").and.greaterThan(0);
  });
});
