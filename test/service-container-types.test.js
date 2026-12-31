const { expect } = require("chai");
const path = require("path");
const { spawnSync } = require("child_process");

describe("ServiceContainer key-derived types", function () {
  this.timeout(120000);

  it("derives get() return type from the key and rejects mismatches", () => {
    const root = path.join(__dirname, "..");
    const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
    const result = spawnSync(
      process.execPath,
      [tsc, "-p", "tsconfig.typecheck.json"],
      { cwd: root, encoding: "utf8" },
    );
    expect(result.stdout + result.stderr).to.equal("");
    expect(result.status).to.equal(0);
  });
});
