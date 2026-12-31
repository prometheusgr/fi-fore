const { expect } = require("chai");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  resolveAddonEnvironment,
} = require("../../dist/config/homeAssistantAddon");

/**
 * Home Assistant add-on entry configuration (#125). The Supervisor writes the
 * user's add-on options to /data/options.json; this resolves them into the
 * env contract server-production.ts already enforces.
 */
describe("resolveAddonEnvironment", () => {
  let dataDir;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-ha-addon-"));
  });

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  function writeOptions(options) {
    fs.writeFileSync(path.join(dataDir, "options.json"), JSON.stringify(options));
  }

  it("points FIFORE_DATA_DIR at the Supervisor-managed data directory", () => {
    writeOptions({});
    expect(resolveAddonEnvironment(dataDir).FIFORE_DATA_DIR).to.equal(dataDir);
  });

  it("uses the session_secret option when the user set one", () => {
    writeOptions({ session_secret: "user-chosen-secret" });

    const env = resolveAddonEnvironment(dataDir);

    expect(env.FIFORE_SESSION_SECRET).to.equal("user-chosen-secret");
    expect(fs.existsSync(path.join(dataDir, "session_secret"))).to.equal(false);
  });

  it("generates a random secret when the option is blank and reuses it on restart", () => {
    writeOptions({ session_secret: "" });

    const first = resolveAddonEnvironment(dataDir).FIFORE_SESSION_SECRET;
    const second = resolveAddonEnvironment(dataDir).FIFORE_SESSION_SECRET;

    expect(first).to.match(/^[0-9a-f]{64}$/);
    expect(second).to.equal(first);
  });

  it("does not share a generated secret between installs", () => {
    writeOptions({});
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-ha-addon-"));
    try {
      fs.writeFileSync(path.join(otherDir, "options.json"), "{}");
      expect(resolveAddonEnvironment(dataDir).FIFORE_SESSION_SECRET).to.not.equal(
        resolveAddonEnvironment(otherDir).FIFORE_SESSION_SECRET,
      );
    } finally {
      fs.rmSync(otherDir, { recursive: true, force: true });
    }
  });

  it("persists the generated secret readable only by its owner", function () {
    if (process.platform === "win32") this.skip();
    writeOptions({});

    resolveAddonEnvironment(dataDir);

    const mode = fs.statSync(path.join(dataDir, "session_secret")).mode & 0o777;
    expect(mode).to.equal(0o600);
  });

  it("regenerates the secret when a previous start left an empty secret file", () => {
    writeOptions({});
    fs.writeFileSync(path.join(dataDir, "session_secret"), "");

    expect(resolveAddonEnvironment(dataDir).FIFORE_SESSION_SECRET).to.match(
      /^[0-9a-f]{64}$/,
    );
  });

  it("treats a missing options.json as no options set", () => {
    expect(resolveAddonEnvironment(dataDir).FIFORE_SESSION_SECRET).to.match(
      /^[0-9a-f]{64}$/,
    );
  });

  it("fails with a clear message when options.json is malformed", () => {
    fs.writeFileSync(path.join(dataDir, "options.json"), "{not json");

    expect(() => resolveAddonEnvironment(dataDir)).to.throw(/options\.json/);
  });

  it("fails with a clear message when options.json is not an object", () => {
    fs.writeFileSync(path.join(dataDir, "options.json"), "null");

    expect(() => resolveAddonEnvironment(dataDir)).to.throw(/options\.json/);
  });
});
