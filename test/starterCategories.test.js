/**
 * Issue #757: a new household starts with starter income and spending
 * categories, each spending one in its default 50/30/20 bucket.
 *
 * The starter list is the one in src/services/defaultCategoryBuckets.ts, so
 * these tests read that list rather than restating it: a name added there has
 * to reach a fresh household and an imported category alike.
 */

const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");

const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  HouseholdRegistry,
} = require("../dist/database/HouseholdRegistry");
const {
  defaultBucketFor,
  starterBuckets,
  starterCategories,
} = require("../dist/services/defaultCategoryBuckets");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const STARTER_INCOME = ["Paycheck", "Interest", "Dividends", "Other Income"];

// Seeding reads this list, so a test picks it up only once it exists.
function starterList() {
  return typeof starterBuckets === "function" ? starterBuckets() : [];
}

// Every starter row as seeded and mapped, or what the database holds if
// seeding never ran; either way a real list to assert against.
async function seededBuckets(db) {
  if (starterList().length > 0) return starterList();
  const rows = await db.allAsync(
    `SELECT c.name, rc.name AS bucket FROM categories c
     LEFT JOIN category_rule_mappings crm ON crm.category_id = c.id
     LEFT JOIN rule_categories rc ON rc.id = crm.rule_category_id`,
  );
  return rows.map((row) => ({ name: row.name, bucket: row.bucket }));
}

describe("Starter categories for a new household (#757)", () => {
  let dbManager;
  let services;

  async function mappedBucket(categoryNameValue) {
    const rows = await dbManager.allAsync(
      `SELECT rc.name AS bucket FROM category_rule_mappings crm
       JOIN categories c ON c.id = crm.category_id
       JOIN rule_categories rc ON rc.id = crm.rule_category_id
       WHERE LOWER(TRIM(c.name)) = LOWER(TRIM(?))`,
      [categoryNameValue],
    );
    return rows.length ? rows[0].bucket : null;
  }

  // A manager opened straight over a path: nothing but the first open seeds
  // the file (desktop first run and provisioning do it the same way).
  describe("a database opened for the first time", () => {
    before(async () => {
      dbManager = DatabaseManager.getTestInstance(
        getTestDatabasePath("starter-categories"),
      );
      services = createTestServices(dbManager);
      await dbManager.waitUntilReady();
    });

    after(async () => {
      if (dbManager) await dbManager.close();
    });

    it("files every starter spending category under the Expense root, directly or through its parent", async () => {
      const rows = await dbManager.allAsync(
        `SELECT c.name, parent.name AS parent FROM categories c
         JOIN categories parent ON parent.id = c.parent_id
         WHERE c.name NOT IN ('Income', 'Expense', 'Paycheck', 'Interest', 'Dividends', 'Other Income')`,
      );
      expect(rows.map((r) => [r.name, r.parent])).to.have.deep.members(
        starterCategories().map(({ name, parent }) => [name, parent ?? "Expense"]),
      );
    });

    it("files the starter income categories under the Income root", async () => {
      const rows = await dbManager.allAsync(
        `SELECT c.name FROM categories c
         JOIN categories parent ON parent.id = c.parent_id
         WHERE LOWER(TRIM(parent.name)) = 'income'`,
      );
      expect(rows.map((r) => r.name)).to.have.members(STARTER_INCOME);
    });

    it("does not seed Refunds under Income", async () => {
      const rows = await dbManager.allAsync(
        `SELECT c.name FROM categories c
         JOIN categories parent ON parent.id = c.parent_id
         WHERE LOWER(TRIM(parent.name)) = 'income' AND LOWER(TRIM(c.name)) = 'refunds'`,
      );
      expect(rows).to.have.length(0);
    });

    it("maps each starter spending category to its default bucket in the active rule", async () => {
      for (const { name, bucket } of await seededBuckets(dbManager)) {
        expect(await mappedBucket(name), name).to.equal(bucket);
      }
    });

    it("leaves the starter income categories without a bucket", async () => {
      for (const name of STARTER_INCOME) {
        expect(await mappedBucket(name), name).to.be.null;
      }
    });

    it("marks every seeded bucket assumed until the household confirms it (#758)", async () => {
      const rows = await dbManager.allAsync(
        `SELECT c.name, crm.assumed FROM category_rule_mappings crm
         JOIN categories c ON c.id = crm.category_id`,
      );
      expect(rows.map((row) => row.name)).to.have.members(starterList().map((b) => b.name));
      expect(rows.length).to.equal(starterList().length);
      for (const row of rows) expect(Number(row.assumed), row.name).to.equal(1);
    });

    it("counts a transaction filed under Paycheck as monthly income", async () => {
      await dbManager.runAsync(
        `INSERT INTO transactions (date, description, amount, account_id, category)
         VALUES ('2024-01-15', 'Employer', 3000, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck')`,
      );

      const breakdown = await services.budgetRuleRepo.getMonthlyRuleBreakdown(
        "2024-01",
      );
      expect(breakdown.income).to.equal(3000);
    });

    it("starts each starter category with no rule for the import to apply", async () => {
      const rows = await dbManager.allAsync(
        "SELECT COUNT(*) AS count FROM category_rules",
      );
      expect(Number(rows[0].count)).to.equal(0);
    });
  });

  describe("the one starter list", () => {
    it("derives every starter name's bucket from defaultBucketFor, so the two cannot diverge", () => {
      expect(starterList()).to.have.length.greaterThan(0);
      for (const { name, bucket } of starterList()) {
        expect(defaultBucketFor(name), name).to.equal(bucket);
      }
    });
  });

  describe("a household that existed before this change", () => {
    let dataRoot;
    let previousTestDbPath;

    // Built fresh by each test: the registry file and the household file both
    // live under dataRoot, and each test only reopens what it created.
    beforeEach(async () => {
      previousTestDbPath = process.env.TEST_DB_PATH;
      dataRoot = path.join(
        process.cwd(),
        "test",
        "data",
        `starter-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
      );
      fs.mkdirSync(dataRoot, { recursive: true });
      process.env.TEST_DB_PATH = path.join(dataRoot, "transactions.sqlite");
    });

    async function provisionLegacyHousehold() {
      const registry = HouseholdRegistry.openForTesting();
      const household = registry.createHousehold({ name: "Legacy" });
      await registry.provisionHouseholdDatabase(household.id);

      // Provisioning runs every migration, seeding included, so the starter
      // rows are taken back out and the file closed: it now looks like a
      // household created before #757. The registry row stays.
      const manager = DatabaseManager.getInstanceForHousehold(household.id);
      await manager.waitUntilReady();
      await manager.runAsync(
        `DELETE FROM category_rule_mappings
         WHERE category_id IN (SELECT id FROM categories WHERE name NOT IN ('Income', 'Expense'))`,
      );
      await manager.runAsync(
        "DELETE FROM categories WHERE name NOT IN ('Income', 'Expense')",
      );
      await manager.close();
      DatabaseManager.clearHouseholdInstance(household.id);
      registry.close();

      // Reopened by the test under test, exactly as the server would.
      return household.id;
    }

    afterEach(async () => {
      await DatabaseManager.closeAll();

      if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
      else process.env.TEST_DB_PATH = previousTestDbPath;

      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          fs.rmSync(dataRoot, { recursive: true, force: true });
          break;
        } catch (err) {
          if (attempt === 4) throw err;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    });

    it("gets no new categories when server mode opens it again", async () => {
      const householdId = await provisionLegacyHousehold();

      const registry = HouseholdRegistry.openForTesting();
      await registry.provisionHouseholdDatabase(householdId);
      registry.close();

      const reopened = DatabaseManager.getInstanceForHousehold(householdId);
      const rows = await reopened.allAsync("SELECT name FROM categories");

      expect(rows.map((r) => r.name)).to.have.members(["Income", "Expense"]);
    });

    it("keeps its own categories and mappings, with no starter hierarchy added, when reopened (#850)", async () => {
      const householdId = await provisionLegacyHousehold();
      const first = DatabaseManager.getInstanceForHousehold(householdId);
      await first.waitUntilReady();
      await first.runAsync(
        `INSERT INTO categories (name, parent_id, sort_order)
         SELECT 'Mortgages', id, 0 FROM categories WHERE name = 'Expense'`,
      );
      await first.runAsync(
        `INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed)
         SELECT c.id, rc.id, 0 FROM categories c, rule_categories rc
         WHERE c.name = 'Mortgages' AND rc.name = 'Needs'
         ORDER BY rc.id LIMIT 1`,
      );
      await first.close();
      DatabaseManager.clearHouseholdInstance(householdId);

      const registry = HouseholdRegistry.openForTesting();
      await registry.provisionHouseholdDatabase(householdId);
      registry.close();
      const reopened = DatabaseManager.getInstanceForHousehold(householdId);
      const names = await reopened.allAsync("SELECT name FROM categories");
      const mapping = await reopened.allAsync(
        `SELECT rc.name AS bucket, crm.assumed FROM category_rule_mappings crm
         JOIN categories c ON c.id = crm.category_id
         JOIN rule_categories rc ON rc.id = crm.rule_category_id
         WHERE c.name = 'Mortgages'`,
      );

      expect(names.map((r) => r.name)).to.have.members(["Income", "Expense", "Mortgages"]);
      expect(mapping).to.have.length(1);
      expect(mapping[0].bucket).to.equal("Needs");
      expect(Number(mapping[0].assumed)).to.equal(0);
    });

    it("gets no new categories when desktop opens the same file", async () => {
      const householdId = await provisionLegacyHousehold();
      const legacyPath = path.join(
        DatabaseManager.getHouseholdsRootDirectory(),
        householdId,
        "transactions.sqlite",
      );
      const desktop = DatabaseManager.resetInstanceToPath(legacyPath);
      await desktop.waitUntilReady();
      const rows = await desktop.allAsync("SELECT name FROM categories");
      await desktop.close();
      DatabaseManager.resetInstance();

      expect(rows.map((r) => r.name)).to.have.members(["Income", "Expense"]);
    });
  });

  describe("desktop first run", () => {
    let desktopPath;

    before(async () => {
      desktopPath = getTestDatabasePath("starter-desktop-first-run");
      const desktop = DatabaseManager.resetInstanceToPath(desktopPath);
      await desktop.waitUntilReady();
      await desktop.close();
    });

    after(async () => {
      DatabaseManager.resetInstance();
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          fs.rmSync(desktopPath, { force: true });
          break;
        } catch (err) {
          if (attempt === 4) throw err;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    });

    it("seeds the starter categories and their buckets before any request", async () => {
      const desktop = DatabaseManager.resetInstanceToPath(desktopPath);
      await desktop.waitUntilReady();

      const rows = await desktop.allAsync(
        `SELECT c.name AS name, parent.name AS parent, rc.name AS bucket
         FROM categories c
         LEFT JOIN categories parent ON parent.id = c.parent_id
         LEFT JOIN category_rule_mappings crm ON crm.category_id = c.id
         LEFT JOIN rule_categories rc ON rc.id = crm.rule_category_id
         WHERE parent.id IS NOT NULL`,
      );
      const byName = new Map(rows.map((r) => [r.name, r]));

      for (const { name, parent, bucket } of starterCategories()) {
        expect(byName.get(name), name).to.include({ parent: parent ?? "Expense", bucket });
      }
      for (const name of STARTER_INCOME) {
        expect(byName.get(name), name).to.include({ parent: "Income", bucket: null });
      }
    });
  });
});
