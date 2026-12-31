const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

describe("package.json dependencies (#1707)", () => {
  it("drops dependencies nothing imports", () => {
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(all).to.not.have.any.keys("dotenv", "concurrently");
  });

  it("keeps script-only and build-only packages out of the shipped dependencies", () => {
    expect(pkg.dependencies).to.not.have.any.keys("axios", "chart.js");
    expect(pkg.devDependencies).to.include.keys("axios", "chart.js");
  });

  it("serves the chart.js the build copies from node_modules, not a tracked copy", () => {
    const vendored = fs.readFileSync(path.join(root, "node_modules", "chart.js", "dist", "chart.umd.min.js"));
    const served = fs.readFileSync(path.join(root, "public", "chart.js"));
    expect(served.equals(vendored)).to.equal(true);
    const tracked = execFileSync("git", ["ls-files", "public/chart.js"], { cwd: root, encoding: "utf8" });
    expect(tracked.trim()).to.equal("");
  });
});

describe("updater pins (#2075)", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
  const exact = /^\d+\.\d+\.\d+$/;

  it("pins electron-updater to the exact version the lock resolves", () => {
    const pinned = pkg.dependencies["electron-updater"];
    expect(pinned).to.match(exact);
    expect(lock.packages["node_modules/electron-updater"].version).to.equal(pinned);
  });

  it("pins builder-util-runtime to the version electron-updater uses", () => {
    const pinned = pkg.devDependencies["builder-util-runtime"];
    expect(pinned).to.match(exact);
    const used = lock.packages["node_modules/electron-updater"].dependencies["builder-util-runtime"];
    expect(used).to.equal(pinned);
    expect(lock.packages["node_modules/builder-util-runtime"].version).to.equal(pinned);
  });
});
