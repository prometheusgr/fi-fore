const path = require("path");
const { expect } = require("chai");
const {
  resolveUserDataDir,
  allowsAutoUpdate,
  UnsafeTestLaunchError,
} = require("../dist/electron/userDataPath");

const HOME = path.resolve("/home/owner");
const INSTALLED_PROFILE = path.join(HOME, ".fi-fore");
const INSTALLED_DATA_ROOT = path.resolve("/appdata/fi-fore");
const SCRATCH = path.resolve("/scratch/run-1");
const REPO = path.resolve("/src/fi-fore");

const DEV_DB = path.join(REPO, "data", "transactions.sqlite");

function resolve(env, { platform = process.platform, packaged = true, cwd = REPO, existing = [DEV_DB] } = {}) {
  return resolveUserDataDir({
    env,
    homeDir: HOME,
    installedDataRoot: INSTALLED_DATA_ROOT,
    cwd,
    fileExists: (p) => existing.some((e) => e.localeCompare(p, undefined, { sensitivity: "accent" }) === 0),
    packaged,
    platform,
  });
}

function isUnder(child, parent) {
  const rel = path.relative(parent.toLowerCase(), child.toLowerCase());
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

describe("Electron userData resolution (#1896)", () => {
  it("keeps the installed app on ~/.fi-fore when no test variable is set", () => {
    expect(resolve({})).to.deep.equal({ dir: INSTALLED_PROFILE, isolated: false });
  });

  it("gives a dev launch its own profile beside the dev database, so it never contends for the installed app's lock", () => {
    expect(resolve({}, { packaged: false })).to.deep.equal({
      dir: path.join(REPO, "data", "dev-user-data"),
      isolated: false,
    });
  });

  it("ignores FIFORE_USER_DATA_DIR without TEST_DB_PATH, so the installed profile and its lock never move", () => {
    const location = resolve({ FIFORE_USER_DATA_DIR: path.join(SCRATCH, "profile") });
    expect(location).to.deep.equal({ dir: INSTALLED_PROFILE, isolated: false });
  });

  it("moves userData beside the test database when TEST_DB_PATH is set", () => {
    const location = resolve({ TEST_DB_PATH: path.join(SCRATCH, "test.sqlite") });
    expect(location).to.deep.equal({
      dir: path.join(SCRATCH, "fi-fore-user-data"),
      isolated: true,
    });
  });

  it("lets an explicit FIFORE_USER_DATA_DIR win over the automatic folder", () => {
    const override = path.resolve("/elsewhere/profile");
    const location = resolve({
      TEST_DB_PATH: path.join(SCRATCH, "test.sqlite"),
      FIFORE_USER_DATA_DIR: override,
    });
    expect(location).to.deep.equal({ dir: override, isolated: true });
  });

  it("refuses a relative FIFORE_USER_DATA_DIR", () => {
    expect(() =>
      resolve({ TEST_DB_PATH: path.join(SCRATCH, "test.sqlite"), FIFORE_USER_DATA_DIR: "profile" }),
    ).to.throw(UnsafeTestLaunchError, /absolute/);
  });

  describe("a TEST_DB_PATH launch never resolves a path under the installed app's folders", () => {
    const unsafe = [
      ["TEST_DB_PATH inside ~/.fi-fore", { TEST_DB_PATH: path.join(INSTALLED_PROFILE, "scratch", "test.sqlite") }],
      ["TEST_DB_PATH inside the installed data root", { TEST_DB_PATH: path.join(INSTALLED_DATA_ROOT, "scratch", "transactions.sqlite") }],
      ["override equal to ~/.fi-fore", { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: INSTALLED_PROFILE }],
      ["override inside ~/.fi-fore", { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: path.join(INSTALLED_PROFILE, "x") }],
      ["override inside the installed data root", { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: path.join(INSTALLED_DATA_ROOT, "x") }],
      ["override above ~/.fi-fore", { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: HOME }],
      ["override in a ..-named folder inside ~/.fi-fore", { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: path.join(INSTALLED_PROFILE, "..profile") }],
    ];

    for (const [name, env] of unsafe) {
      it(`refuses ${name}`, () => {
        expect(() => resolve(env)).to.throw(UnsafeTestLaunchError);
      });
    }

    const unsafeInDev = [
      ["TEST_DB_PATH on the dev database", { TEST_DB_PATH: path.join(REPO, "data", "transactions.sqlite") }],
      ["override on the dev profile", { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: path.join(REPO, "data", "dev-user-data") }],
    ];

    for (const [name, env] of unsafeInDev) {
      it(`refuses ${name} in a dev launch`, () => {
        expect(() => resolve(env, { packaged: false })).to.throw(UnsafeTestLaunchError);
      });

      it(`refuses ${name} in a packaged launch started from the repo`, () => {
        expect(() => resolve(env, { packaged: true })).to.throw(UnsafeTestLaunchError);
      });
    }

    it("compares case-insensitively on Windows", () => {
      const env = {
        TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"),
        FIFORE_USER_DATA_DIR: INSTALLED_PROFILE.toUpperCase(),
      };
      expect(() => resolve(env, { platform: "win32" })).to.throw(UnsafeTestLaunchError);
      expect(() => resolve(env, { platform: "darwin" })).to.throw(UnsafeTestLaunchError);
    });

    it("refuses a test database whose auto-backups would share the dev database's backup folder", () => {
      const env = { TEST_DB_PATH: path.join(REPO, "data", "critique.sqlite") };
      expect(() => resolve(env, { packaged: false })).to.throw(UnsafeTestLaunchError, /backups/);
    });

    it("refuses any repo folder whose auto-backups land in the dev backup folder", () => {
      const env = { TEST_DB_PATH: path.join(REPO, "scratch", "t.sqlite") };
      expect(() => resolve(env, { packaged: false })).to.throw(UnsafeTestLaunchError, /backups/);
    });


    it("refuses another checkout's dev database, even from a worktree without one", () => {
      const env = { TEST_DB_PATH: path.resolve("/src/fi-fore-main/data/transactions.sqlite") };
      expect(() => resolve(env, { packaged: false, existing: [] })).to.throw(UnsafeTestLaunchError, /data/);
    });

    it("refuses any test database in a data folder, whose backups it would share", () => {
      const env = { TEST_DB_PATH: path.resolve("/src/fi-fore-main/data/scratch.sqlite") };
      expect(() => resolve(env, { existing: [] })).to.throw(UnsafeTestLaunchError, /data/);
    });

    it("guards the dev profile in a dev launch before any dev database exists", () => {
      const env = { TEST_DB_PATH: path.join(SCRATCH, "t.sqlite"), FIFORE_USER_DATA_DIR: path.join(REPO, "data", "dev-user-data") };
      expect(() => resolve(env, { packaged: false, existing: [] })).to.throw(UnsafeTestLaunchError);
    });

    it("refuses a test database whose auto-backups would share another checkout's backup folder", () => {
      const otherCheckout = path.resolve("/src/fi-fore-main");
      const env = { TEST_DB_PATH: path.join(otherCheckout, "scratch", "t.sqlite") };
      const existing = [path.join(otherCheckout, "data", "transactions.sqlite")];
      expect(() => resolve(env, { cwd: SCRATCH, existing })).to.throw(UnsafeTestLaunchError, /backups/);
    });

    it("allows a scratch folder as cwd when it holds no dev database", () => {
      const env = { TEST_DB_PATH: path.join(SCRATCH, "db", "t.sqlite") };
      const location = resolve(env, { cwd: SCRATCH, existing: [] });
      expect(location).to.deep.equal({ dir: path.join(SCRATCH, "db", "fi-fore-user-data"), isolated: true });
    });

    it("allows a sibling folder that only shares the name prefix", () => {
      const sibling = path.join(HOME, ".fi-fore-test");
      const location = resolve({ TEST_DB_PATH: path.join(sibling, "t.sqlite") });
      expect(location.dir).to.equal(path.join(sibling, "fi-fore-user-data"));
    });

    it("yields a profile outside both installed folders for any accepted launch", () => {
      const location = resolve({ TEST_DB_PATH: path.join(SCRATCH, "nested", "t.sqlite") });
      expect(isUnder(location.dir, INSTALLED_PROFILE)).to.equal(false);
      expect(isUnder(location.dir, INSTALLED_DATA_ROOT)).to.equal(false);
    });
  });

  describe("auto-update", () => {
    it("checks for updates only in the packaged installed app", () => {
      expect(allowsAutoUpdate({ dir: INSTALLED_PROFILE, isolated: false }, true)).to.equal(true);
      expect(allowsAutoUpdate({ dir: SCRATCH, isolated: true }, true)).to.equal(false);
      expect(allowsAutoUpdate({ dir: INSTALLED_PROFILE, isolated: false }, false)).to.equal(false);
    });
  });
});

describe("Test-launch folder guard follows links to the real folder (#1928)", () => {
  const fs = require("fs");
  const os = require("os");
  const { execSync } = require("child_process");
  let base;
  let home;
  let installedProfile;
  let dataRoot;
  let scratch;

  function realResolve(env, platform = process.platform) {
    return resolveUserDataDir({
      env,
      homeDir: home,
      installedDataRoot: dataRoot,
      cwd: path.join(base, "repo"),
      fileExists: (p) => fs.existsSync(p),
      packaged: true,
      platform,
    });
  }

  function link(target, name) {
    const linkPath = path.join(scratch, name);
    try {
      fs.symlinkSync(target, linkPath, "junction");
    } catch (error) {
      if (["EPERM", "EACCES", "ENOSYS", "EOPNOTSUPP"].includes(error.code)) return null;
      throw error;
    }
    return linkPath;
  }

  beforeEach(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "fifore-1928-")));
    home = path.join(base, "home");
    installedProfile = path.join(home, ".fi-fore");
    dataRoot = path.join(base, "appdata", "fi-fore");
    scratch = path.join(base, "scratch");
    for (const dir of [installedProfile, path.join(dataRoot, "data"), scratch]) fs.mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("starts from a plain scratch folder", () => {
    const location = realResolve({ TEST_DB_PATH: path.join(scratch, "test.sqlite") });
    expect(location.isolated).to.equal(true);
  });

  it("refuses FIFORE_USER_DATA_DIR set to a link that points at the installed profile", function () {
    const linked = link(installedProfile, "profile-link");
    if (!linked) this.skip();
    expect(() =>
      realResolve({ TEST_DB_PATH: path.join(scratch, "test.sqlite"), FIFORE_USER_DATA_DIR: linked }),
    ).to.throw(UnsafeTestLaunchError, /userData/);
  });

  it("refuses a userData folder that does not exist yet beneath such a link", function () {
    const linked = link(installedProfile, "profile-link");
    if (!linked) this.skip();
    expect(() =>
      realResolve({
        TEST_DB_PATH: path.join(scratch, "test.sqlite"),
        FIFORE_USER_DATA_DIR: path.join(linked, "not-yet", "profile"),
      }),
    ).to.throw(UnsafeTestLaunchError, /userData/);
  });

  it("refuses a TEST_DB_PATH that sits in a link to the installed data root", function () {
    const linked = link(dataRoot, "data-link");
    if (!linked) this.skip();
    expect(() => realResolve({ TEST_DB_PATH: path.join(linked, "test.sqlite") })).to.throw(UnsafeTestLaunchError);
  });

  it("refuses a TEST_DB_PATH that sits in a link to the installed data folder", function () {
    const linked = link(path.join(dataRoot, "data"), "db-link");
    if (!linked) this.skip();
    expect(() => realResolve({ TEST_DB_PATH: path.join(linked, "test.sqlite") })).to.throw(UnsafeTestLaunchError);
  });

  it("refuses an 8.3 short spelling of the installed profile", function () {
    if (process.platform !== "win32") this.skip();
    const short = execSync(`for %I in ("${installedProfile}") do @echo %~sI`, { encoding: "utf8", shell: "cmd.exe" }).trim();
    if (!short || short.toLowerCase() === installedProfile.toLowerCase()) this.skip();
    expect(() =>
      realResolve({ TEST_DB_PATH: path.join(scratch, "test.sqlite"), FIFORE_USER_DATA_DIR: short }),
    ).to.throw(UnsafeTestLaunchError, /userData/);
  });
});
