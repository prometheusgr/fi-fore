const { expect } = require("chai");
const { spawnSync } = require("child_process");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const MOCHA = require.resolve("mocha/bin/mocha.js");
const PROBE = path.join("test", "fixtures", "node-env-probe.js");

function runBareMocha(extraArgs) {
  const env = { ...process.env };
  delete env.NODE_ENV;
  return spawnSync(process.execPath, [MOCHA, ...extraArgs, PROBE], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 60000,
  });
}

// server.ts self-starts on ports 3000-3010 unless NODE_ENV=test, and its listener keeps mocha alive.
describe("bare mocha runs set NODE_ENV=test (#2461)", function () {
  this.timeout(90000);

  it("in a serial run", () => {
    const result = runBareMocha([]);
    expect(result.status, result.stdout + result.stderr).to.equal(0);
  });

  it("in every parallel worker", () => {
    const result = runBareMocha(["--parallel", "--jobs", "1"]);
    expect(result.status, result.stdout + result.stderr).to.equal(0);
  });
});
