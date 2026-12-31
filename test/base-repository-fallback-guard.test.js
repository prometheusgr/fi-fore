/**
 * BaseRepository — silent-singleton-fallback guard tests (Issue #99)
 *
 * Every repository falls back to DatabaseManager.getInstance() if no
 * instance is passed in. In a multi-tenant server process, a call site that
 * forgets to thread a household's DatabaseManager through would silently
 * read/write the wrong household's data instead of failing loudly.
 */

const { expect } = require("chai");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { BaseRepository } = require("../dist/repositories/BaseRepository");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { StatementBalanceRepository } = require("../dist/repositories/StatementBalanceRepository");

class ConcreteRepository extends BaseRepository {}

describe("BaseRepository constructor fallback guard", function () {
  /**
   * process.versions is process-global and mocha runs with --parallel, where
   * several spec FILES share one worker. Restore it (and TEST_DB_PATH) inside
   * each test's own finally rather than in afterEach, so a throwing assertion
   * can never leave a fake electron version visible to a sibling file.
   */
  function withElectronVersion(version, fn) {
    const hadElectron = "electron" in process.versions;
    const original = process.versions.electron;
    const originalTestDbPath = process.env.TEST_DB_PATH;
    if (version === undefined) {
      delete process.versions.electron;
    } else {
      process.versions.electron = version;
    }
    try {
      return fn();
    } finally {
      if (hadElectron) {
        process.versions.electron = original;
      } else {
        delete process.versions.electron;
      }
      if (originalTestDbPath === undefined) {
        delete process.env.TEST_DB_PATH;
      } else {
        process.env.TEST_DB_PATH = originalTestDbPath;
      }
    }
  }

  it("uses the provided DatabaseManager instance when given one", function () {
    const testDbPath = path.join(__dirname, "data", `fallback-guard-${Date.now()}.sqlite`);
    const manager = DatabaseManager.getTestInstance(testDbPath);
    try {
      const repo = new ConcreteRepository(manager);
      expect(repo.db).to.equal(manager);
    } finally {
      DatabaseManager.clearTestInstance(testDbPath);
    }
  });

  it("throws instead of silently defaulting to the singleton in server mode", function () {
    withElectronVersion(undefined, () => {
      // Asserts on the guard's specific wording, not a loose /DatabaseManager/
      // that any unrelated DatabaseManager error would also satisfy.
      expect(() => new ConcreteRepository()).to.throw(
        /requires an explicit DatabaseManager in server mode/i,
      );
    });
  });

  it("guards StatementBalanceRepository too, which used to copy the helpers instead (#1633)", function () {
    withElectronVersion(undefined, () => {
      expect(StatementBalanceRepository.prototype).to.be.instanceOf(BaseRepository);
      expect(() => new StatementBalanceRepository()).to.throw(
        /requires an explicit DatabaseManager in server mode/i,
      );
    });
  });

  it("keeps today's default-to-singleton behavior unchanged in desktop/Electron mode", function () {
    withElectronVersion("30.0.0", () => {
      process.env.TEST_DB_PATH = path.join(
        __dirname,
        "data",
        `fallback-guard-desktop-${Date.now()}.sqlite`,
      );
      try {
        const repo = new ConcreteRepository();
        expect(repo.db).to.equal(DatabaseManager.getInstance());
      } finally {
        DatabaseManager.resetInstance();
      }
    });
  });
});

/**
 * The guard must not break the single-tenant standalone server, which
 * initializes the container with no dbManager. Before this test existed the
 * branch was green locally while `node dist/server-standalone.js` — and every
 * Playwright e2e spec, which spawns that binary — died at startup.
 */
describe("ServiceContainer.initialize() without an explicit DatabaseManager", function () {
  const originalTestDbPath = process.env.TEST_DB_PATH;

  afterEach(function () {
    if (originalTestDbPath === undefined) {
      delete process.env.TEST_DB_PATH;
    } else {
      process.env.TEST_DB_PATH = originalTestDbPath;
    }
    DatabaseManager.resetInstance();
  });

  it("still yields working repositories rather than throwing", function () {
    process.env.TEST_DB_PATH = path.join(__dirname, "data", `container-default-${Date.now()}.sqlite`);

    const container = new ServiceContainer();
    container.initialize();

    const repo = container.get("userPreferenceRepository");
    expect(repo).to.exist;
    expect(repo.db).to.equal(DatabaseManager.getInstance());
  });
});
