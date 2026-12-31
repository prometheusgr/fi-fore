const { expect } = require("chai");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const pkg = require("../package.json");
const installedElectron = require("electron/package.json").version;

const major = (range) => Number(range.replace(/^\D*/, "").split(".")[0]);

const PROBE_SECRET = "https://probe:not-a-real-token@example.invalid/simplefin";

// Runs in Electron's main process: a sync-API ciphertext (how Electron 44 saved secrets) must read back through the async API.
const PROBE = `
const { app, safeStorage } = require("electron");
app.setPath("userData", process.env.FIFORE_PROBE_USER_DATA);
app.whenReady().then(async () => {
  const secret = ${JSON.stringify(PROBE_SECRET)};
  const out = { available: await safeStorage.isAsyncEncryptionAvailable() };
  if (typeof safeStorage.encryptString === "function") {
    out.legacy = (await safeStorage.decryptStringAsync(safeStorage.encryptString(secret))).result === secret;
  }
  out.fresh = (await safeStorage.decryptStringAsync(await safeStorage.encryptStringAsync(secret))).result === secret;
  process.stdout.write(JSON.stringify(out));
  app.quit();
});
`;

describe("Electron runtime (#1878)", () => {
  it("is major 45 or later, a line supported past Electron 44's end of life on 2027-03-02", () => {
    expect(major(pkg.devDependencies.electron)).to.be.at.least(45);
    expect(major(installedElectron)).to.be.at.least(45);
  });

  it("reads a sync-API safeStorage secret through the async API (real DPAPI, Windows only)", function () {
    // Linux CI has no keyring or display for Chromium; macOS needs a signed app for a consistent Keychain entry.
    if (process.platform !== "win32") this.skip();
    this.timeout(60000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-safestorage-"));
    try {
      const script = path.join(dir, "probe.js");
      fs.writeFileSync(script, PROBE);
      const env = { ...process.env, FIFORE_PROBE_USER_DATA: path.join(dir, "userData") };
      delete env.ELECTRON_RUN_AS_NODE;
      const out = execFileSync(require("electron"), [script], { env, timeout: 50000 }).toString();
      expect(JSON.parse(out)).to.deep.equal({ available: true, legacy: true, fresh: true });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
