/**
 * Household registry — the account-level store behind Epic 03 (#106).
 *
 * These tests pin the seam Epic 02 left open: the registry mints a household
 * id, and that id must be one `createHouseholdContextMiddleware()` will accept
 * and resolve to a database. A registry that minted ids the middleware rejects
 * would pass its own unit tests and still be unable to log anyone in.
 */

const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");

const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  HouseholdRegistry,
} = require("../dist/database/HouseholdRegistry");

describe("HouseholdRegistry", () => {
  let registry;
  let dataRoot;
  let previousTestDbPath;

  beforeEach(() => {
    // Point the whole data tree at a scratch directory: the registry resolves
    // its own path from the same TEST_DB_PATH guard DatabaseManager uses, so
    // overriding this isolates the registry file AND the households root.
    previousTestDbPath = process.env.TEST_DB_PATH;
    dataRoot = path.join(
      process.cwd(),
      "test",
      "data",
      `registry-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
    );
    fs.mkdirSync(dataRoot, { recursive: true });
    process.env.TEST_DB_PATH = path.join(dataRoot, "transactions.sqlite");

    registry = HouseholdRegistry.openForTesting();
  });

  afterEach(async () => {
    if (registry) registry.close();
    // A provisioned household's DatabaseManager stays open in
    // DatabaseManager's own LRU cache (by design — see householdContext.ts),
    // not something registry.close() can reach. closeAll() releases every
    // per-household connection this test opened, including its Windows file
    // locks, before the directory removal below.
    await DatabaseManager.closeAll();

    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;

    // clean-test-databases.js only sweeps top-level test/data/test-*.sqlite
    // files, not subdirectories or .sqlite files, so this scratch directory
    // is never picked up by that script — remove it here or it accumulates
    // across every test run. Retry with a short delay: Windows can hold a
    // file handle briefly after close() resolves.
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.rmSync(dataRoot, { recursive: true, force: true });
        break;
      } catch (err) {
        if (attempt === 4) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  describe("creating a household", () => {
    it("mints an id the household middleware will accept", () => {
      const household = registry.createHousehold({ name: "Test Household" });

      expect(DatabaseManager.isValidHouseholdId(household.id)).to.equal(true);
    });

    it("stores the display name separately from the id, so a rename does not move data", () => {
      const household = registry.createHousehold({ name: "The Smiths" });

      registry.renameHousehold(household.id, "The Smith-Joneses");

      const reloaded = registry.getHouseholdById(household.id);
      expect(reloaded.id).to.equal(household.id);
      expect(reloaded.name).to.equal("The Smith-Joneses");
    });

    it("mints a distinct id per household", () => {
      const a = registry.createHousehold({ name: "A" });
      const b = registry.createHousehold({ name: "B" });

      expect(a.id).to.not.equal(b.id);
    });

    it("mints ids that are already lowercase, matching how the middleware normalizes them", () => {
      // getInstanceForHousehold() lowercases before resolving a directory. An
      // id that is not already lowercase would be stored one way in the
      // registry and resolved another, so a case-sensitive filesystem would
      // open a different database than the one the registry names.
      const household = registry.createHousehold({ name: "Test" });

      expect(household.id).to.equal(household.id.toLowerCase());
    });
  });

  describe("members", () => {
    it("finds the household a member belongs to by email — the login lookup", () => {
      const household = registry.createHousehold({ name: "Test Household" });
      registry.addMember(household.id, {
        email: "someone@example.com",
        displayName: "Someone",
      });

      const found = registry.findMemberByEmail("someone@example.com");

      expect(found.householdId).to.equal(household.id);
    });

    it("matches a member's email case-insensitively", () => {
      const household = registry.createHousehold({ name: "Test Household" });
      registry.addMember(household.id, {
        email: "Someone@Example.com",
        displayName: "Someone",
      });

      const found = registry.findMemberByEmail("someone@EXAMPLE.com");

      expect(found).to.not.equal(null);
      expect(found.householdId).to.equal(household.id);
    });

    it("returns null for an unknown email rather than throwing", () => {
      expect(registry.findMemberByEmail("nobody@example.com")).to.equal(null);
    });

    it("refuses to register one email twice", () => {
      const a = registry.createHousehold({ name: "A" });
      const b = registry.createHousehold({ name: "B" });
      registry.addMember(a.id, {
        email: "shared@example.com",
        displayName: "Shared",
      });

      // One email resolves to exactly one household, or login has to guess.
      // v1's framing is one household per person; lifting that means a real
      // household-picker flow, not a silently ambiguous lookup.
      expect(() =>
        registry.addMember(b.id, {
          email: "shared@example.com",
          displayName: "Shared",
        }),
      ).to.throw(/already/i);
    });

    it("refuses to add a member to a household that does not exist", () => {
      expect(() =>
        registry.addMember("nosuchhousehold", {
          email: "someone@example.com",
          displayName: "Someone",
        }),
      ).to.throw();
    });

    it("lists every member of a household", () => {
      const household = registry.createHousehold({ name: "Test Household" });
      registry.addMember(household.id, {
        email: "first@example.com",
        displayName: "First",
      });
      registry.addMember(household.id, {
        email: "second@example.com",
        displayName: "Second",
      });

      const members = registry.listMembers(household.id);

      expect(members.map((m) => m.email).sort()).to.deep.equal([
        "first@example.com",
        "second@example.com",
      ]);
    });

    it("gives every member of a household full access — no per-member permissions in v1", () => {
      const household = registry.createHousehold({ name: "Test Household" });
      registry.addMember(household.id, {
        email: "someone@example.com",
        displayName: "Someone",
      });

      const [member] = registry.listMembers(household.id);

      // Pinned as a test so that adding a permissions column later is a
      // deliberate decision with a failing test, not a silent drift.
      expect(member).to.not.have.property("permissions");
      expect(member).to.not.have.property("role");
    });
  });

  describe("the registry is not a household database", () => {
    it("stores the registry outside the households root", () => {
      // A registry file inside data/households/ would be enumerated by
      // listKnownHouseholdIds() and, worse, sit where a household id could
      // collide with it. path.relative(), not a string prefix check: a
      // prefix match would wrongly pass a sibling directory that merely
      // shares the households root as a string prefix (e.g. "households-2").
      const registryPath = HouseholdRegistry.getRegistryPath();
      const householdsRoot = DatabaseManager.getHouseholdsRootDirectory();
      const relative = path.relative(householdsRoot, registryPath);

      expect(relative.startsWith("..")).to.equal(true);
    });

    it("keeps its own migration lineage, separate from the per-household schema", () => {
      // The per-household lineage is at 035+. The registry starts its own at
      // 001; sharing a lineage would run finance migrations against the
      // registry and member migrations against every household.
      expect(registry.getSchemaVersion()).to.be.a("number");
      expect(registry.getSchemaVersion()).to.be.greaterThan(0);
    });
  });

  describe("provisioning", () => {
    it("a newly created household resolves through the middleware's provisioning check", async () => {
      // The end-to-end contract this whole epic rests on: registry creates it,
      // middleware accepts it. If these two disagree, a user can log in and
      // then get a 404 for their own household.
      const household = registry.createHousehold({ name: "Test Household" });

      await registry.provisionHouseholdDatabase(household.id);

      expect(DatabaseManager.isProvisionedHousehold(household.id)).to.equal(
        true,
      );
    });

    it("actually creates the household's finance database, not just its directory", async () => {
      // isProvisionedHousehold() only stats for a directory. Provisioning
      // must also open the SQLite file and run every finance migration, or a
      // login against this household would resolve and then fail on the
      // first query against an empty database.
      const household = registry.createHousehold({ name: "Test Household" });

      await registry.provisionHouseholdDatabase(household.id);

      const dbManager = DatabaseManager.getInstanceForHousehold(household.id);
      const tables = await dbManager.allAsync(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'accounts'",
      );
      expect(tables.length).to.equal(1);
    });
  });
});
