/**
 * The production server entry point (#109).
 *
 * Distinct from both the Electron main-process startup (src/main.ts) and the
 * test-only Playwright harness (src/server-standalone.ts), which each boot
 * the same Express app in single-household desktop shape. This one sets
 * FIFORE_SERVER_MODE=true before importing ./server, which is what turns on
 * the registry, login/session, household-resolution middleware and #161's
 * fail-closed service resolution.
 *
 * Spawned as a real child process rather than require()d: the whole point of
 * the file is what it does at module load, before and during importing
 * ./server, and that ordering is not observable from inside this process
 * (which has already loaded those modules).
 */

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { expect } = require("chai");

const ENTRY = path.resolve(__dirname, "../dist/server-production.js");

describe("production server entry point (#109)", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `server-production-${process.pid}-${Date.now()}`,
  );

  before(() => {
    fs.mkdirSync(sandbox, { recursive: true });
  });

  after(() => {
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  /**
   * Runs the entry point with a scrubbed environment and resolves with its
   * exit code and output. PORT is randomized so a successful boot does not
   * collide with anything else on the machine.
   */
  function runEntrypoint(env, { killAfterMs = 4000 } = {}) {
    return new Promise((resolve) => {
      const child = execFile(
        process.execPath,
        [ENTRY],
        {
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            NODE_ENV: "production",
            PORT: String(30000 + Math.floor(Math.random() * 20000)),
            ...env,
          },
          timeout: killAfterMs + 2000,
        },
        (error, stdout, stderr) => {
          resolve({
            code: error && typeof error.code === "number" ? error.code : 0,
            stdout: stdout || "",
            stderr: stderr || "",
            killed: Boolean(error && error.killed),
          });
        },
      );

      // A successful boot listens forever; stop it once it has printed enough
      // to assert on.
      const timer = setTimeout(() => child.kill(), killAfterMs);
      child.on("exit", () => clearTimeout(timer));
    });
  }

  it("refuses to start without FIFORE_SESSION_SECRET", async () => {
    const { code, stderr } = await runEntrypoint({
      FIFORE_DATA_DIR: sandbox,
    });

    expect(code).to.equal(1);
    expect(stderr).to.match(/FIFORE_SESSION_SECRET/);
  });

  it("refuses to start without FIFORE_DATA_DIR", async () => {
    const { code, stderr } = await runEntrypoint({
      FIFORE_SESSION_SECRET: "secret-for-test-only",
    });

    expect(code).to.equal(1);
    expect(stderr).to.match(/FIFORE_DATA_DIR/);
  });

  it("names both missing variables at once rather than one at a time", async () => {
    const { code, stderr } = await runEntrypoint({});

    expect(code).to.equal(1);
    expect(stderr).to.match(/FIFORE_SESSION_SECRET/);
    expect(stderr).to.match(/FIFORE_DATA_DIR/);
  });

  it("refuses a relative FIFORE_DATA_DIR with a message, not a boot stack trace", async () => {
    const { code, stderr } = await runEntrypoint({
      FIFORE_SESSION_SECRET: "secret-for-test-only",
      FIFORE_DATA_DIR: "./relative-data",
    });

    expect(code).to.equal(1);
    expect(stderr).to.match(/absolute path/i);
    // The preflight's whole job: answer "what do I need to set?" rather than
    // throwing from inside HouseholdRegistry.open() mid-boot.
    expect(stderr).to.not.match(/at HouseholdRegistry/);
  });

  it("boots in multi-household server mode when fully configured", async () => {
    const { stdout } = await runEntrypoint({
      FIFORE_SESSION_SECRET: "secret-for-test-only",
      FIFORE_DATA_DIR: sandbox,
    });

    // The signals that distinguish this entry point from `npm run server`:
    // login/session wiring and household-resolution middleware, neither of
    // which the standalone harness or the Electron path ever print.
    expect(stdout).to.match(/Server-mode login\/session initialized/);
    expect(stdout).to.match(/Household-resolution middleware wired/);
    expect(stdout).to.match(/multi-household/);
  });

  it("creates its registry under FIFORE_DATA_DIR, not the project data dir", async () => {
    const dataDir = path.join(sandbox, "isolated-root");
    fs.mkdirSync(dataDir, { recursive: true });

    await runEntrypoint({
      FIFORE_SESSION_SECRET: "secret-for-test-only",
      FIFORE_DATA_DIR: dataDir,
    });

    // HouseholdRegistry puts registry.sqlite beside the households root,
    // which DatabaseManager derives from the configured data directory.
    expect(fs.existsSync(path.join(dataDir, "registry.sqlite"))).to.equal(true);
  });
});
