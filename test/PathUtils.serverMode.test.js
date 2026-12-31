/**
 * PathUtils server-mode data directory branch (#110)
 *
 * PathUtils previously only branched on Electron packaged-vs-dev, both of
 * which call `app.getPath('userData')`. A server process has no Electron
 * `app` object at all — under plain `node`, `require("electron")` resolves
 * to the binary's path string, so `app.getPath` throws and the code fell
 * back to `process.cwd()/data`, a fixed path with no relation to any
 * server-appropriate, operator-configured data root.
 *
 * This adds a third branch, keyed on `Features.SERVER_MODE`, that resolves
 * the data directory from `FIFORE_DATA_DIR` instead of touching Electron at
 * all. Required, not defaulted — same reasoning as
 * `src/config/serverAuth.ts`'s `getSessionSecret()`: a silently-defaulted
 * data root risks a multi-household deploy writing into the wrong directory
 * (e.g. an ephemeral container filesystem) with no warning.
 *
 * Tests run against dist/ and toggle env vars, reloading the module from
 * require.cache each time, matching test/serverModeFailsClosed.test.js.
 */

const os = require("os");
const path = require("path");
const { expect } = require("chai");

describe("PathUtils server-mode data directory (#110)", () => {
  const DATA_DIR = path.resolve(os.tmpdir(), "srv", "fi-fore-data");
  const distPath = path.resolve(__dirname, "../dist/utils/pathUtils.js");
  const featuresPath = path.resolve(__dirname, "../dist/config/features.js");

  let previousServerMode;
  let previousDataDir;

  function reload() {
    delete require.cache[distPath];
    delete require.cache[featuresPath];
    return require("../dist/utils/pathUtils").PathUtils;
  }

  beforeEach(() => {
    previousServerMode = process.env.FIFORE_SERVER_MODE;
    previousDataDir = process.env.FIFORE_DATA_DIR;
  });

  afterEach(() => {
    if (previousServerMode === undefined) delete process.env.FIFORE_SERVER_MODE;
    else process.env.FIFORE_SERVER_MODE = previousServerMode;
    if (previousDataDir === undefined) delete process.env.FIFORE_DATA_DIR;
    else process.env.FIFORE_DATA_DIR = previousDataDir;
    reload();
  });

  it("resolves the database path under FIFORE_DATA_DIR when server mode is on", () => {
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = DATA_DIR;
    const PathUtils = reload();

    expect(PathUtils.getDatabasePath()).to.equal(
      path.join(DATA_DIR, "transactions.sqlite"),
    );
  });

  it("throws a clear error when server mode is on but FIFORE_DATA_DIR is unset", () => {
    process.env.FIFORE_SERVER_MODE = "true";
    delete process.env.FIFORE_DATA_DIR;
    const PathUtils = reload();

    expect(() => PathUtils.getDatabasePath()).to.throw(/FIFORE_DATA_DIR/);
  });

  it("rejects a relative FIFORE_DATA_DIR rather than resolving it against cwd", () => {
    // A relative value would land the households root under whatever
    // directory the process started in — the silent wrong-directory failure
    // requiring this variable exists to prevent.
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = "data-relative";
    const PathUtils = reload();

    expect(() => PathUtils.getDatabasePath()).to.throw(/absolute path/i);
  });

  it("never touches Electron's app.getPath in server mode", () => {
    // Regression guard: server mode must resolve without requiring a real
    // Electron `app` object at all, which a plain `node` process never has.
    process.env.FIFORE_SERVER_MODE = "true";
    process.env.FIFORE_DATA_DIR = DATA_DIR;
    const PathUtils = reload();

    expect(() => PathUtils.getDatabasePath()).to.not.throw();
  });

  it("leaves the Electron dev branch unchanged when server mode is off", () => {
    delete process.env.FIFORE_SERVER_MODE;
    delete process.env.FIFORE_DATA_DIR;
    const PathUtils = reload();

    expect(PathUtils.getDatabasePath()).to.equal(
      path.join(process.cwd(), "data", "transactions.sqlite"),
    );
  });
});
