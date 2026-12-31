// #1446: dist migrations absent from src are removed, so renumbered migrations cannot collide.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { expect } = require("chai");

const SCRIPT = path.join(__dirname, "..", "scripts", "copy-migrations.js");

describe("copy-migrations prunes stale dist files (#1446)", function () {
  let cwd;

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-copy-mig-"));
    for (const lineage of ["migrations", "registry-migrations"]) {
      fs.mkdirSync(path.join(cwd, "src", "database", lineage), { recursive: true });
      fs.mkdirSync(path.join(cwd, "dist", "database", lineage), { recursive: true });
      fs.writeFileSync(path.join(cwd, "src", "database", lineage, "001_keep.sql"), "SELECT 1;");
      fs.writeFileSync(path.join(cwd, "dist", "database", lineage, "001_stale.sql"), "SELECT 2;");
      fs.writeFileSync(path.join(cwd, "dist", "database", lineage, "notes.txt"), "not sql");
    }
  });

  afterEach(() => fs.rmSync(cwd, { recursive: true, force: true }));

  it("removes dist .sql files that are not in src and keeps the rest", () => {
    execFileSync("node", [SCRIPT], { cwd });
    for (const lineage of ["migrations", "registry-migrations"]) {
      const files = fs.readdirSync(path.join(cwd, "dist", "database", lineage)).sort();
      expect(files).to.deep.equal(["001_keep.sql", "notes.txt"]);
    }
  });
});
