const { expect } = require("chai");
const { execFileSync } = require("child_process");
const path = require("path");

describe("repository hygiene", () => {
  it("tracks no DuckDB database files (82 GB of them broke the Windows release checkout)", () => {
    const tracked = execFileSync("git", ["ls-files", "*.duckdb", "*.duckdb.wal"], {
      cwd: path.join(__dirname, ".."),
      maxBuffer: 64 * 1024 * 1024,
    })
      .toString()
      .split("\n")
      .filter(Boolean);

    expect(tracked, `${tracked.length} tracked, e.g. ${tracked[0]}`).to.be.empty;
  });

  it("tracks no SQLite database or its side files, which a test run leaves behind (#2292)", () => {
    const patterns = ["*.sqlite", "*.sqlite-*", "*.sqlite.wal", "*.db", "*.db-*"];
    const tracked = execFileSync("git", ["ls-files", ...patterns], { cwd: path.join(__dirname, "..") }).toString().split("\n").filter(Boolean);

    expect(tracked).to.deep.equal([]);
  });
});
