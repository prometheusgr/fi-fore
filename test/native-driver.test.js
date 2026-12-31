const { expect } = require("chai");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const pkg = require("../package.json");
const driverVersion = require("better-sqlite3/package.json").version;

const LOAD_AND_QUERY = [
  "const Database = require('better-sqlite3');",
  "const db = new Database(':memory:');",
  "process.stdout.write(String(db.prepare('select 41 + 1 as n').get().n));",
].join("");

describe("better-sqlite3 native driver (#1833)", () => {
  it("is major 13 or later, whose N-API prebuild loads in Node and Electron alike", () => {
    expect(Number(driverVersion.split(".")[0])).to.be.at.least(13);
  });

  it("installs without a per-ABI rebuild step", () => {
    expect(pkg.scripts.postinstall || "").to.not.match(/rebuild-native/);
    expect(fs.existsSync(path.join(ROOT, "scripts", "rebuild-native.js"))).to.equal(false);
  });

  it("loads the shipped prebuild, not a locally compiled binary", () => {
    const pkgDir = path.dirname(require.resolve("better-sqlite3/package.json"));
    expect(fs.existsSync(path.join(pkgDir, "build", "Release", "better_sqlite3.node"))).to.equal(false);
  });

  it("pins a node-gyp new enough for npm's implicit gyp step on lockfile installs (npm/cli#9837)", () => {
    expect(Number(pkg.devDependencies["node-gyp"].replace(/^\D*/, "").split(".")[0])).to.be.at.least(12);
  });

  it("unpacks the driver from the asar so its .node file can load in the packaged app", () => {
    expect(pkg.build.asarUnpack).to.include("**/node_modules/better-sqlite3/**/*");
    expect(pkg.build.npmRebuild).to.equal(false);
  });

  it("loads the same driver under Electron's runtime", function () {
    this.timeout(30000);
    const electronBin = require("electron");
    const out = execFileSync(electronBin, ["-e", LOAD_AND_QUERY], {
      cwd: ROOT,
      // Without this Electron starts Chromium, whose sandbox aborts on Linux CI runners.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      timeout: 25000,
    }).toString();
    expect(out).to.equal("42");
  });
});
