/**
 * Issue #850: a new household starts with the agreed two-level starter tree
 * (docs/STARTER_CATEGORIES.md); an existing one is left alone, and a bank's
 * unambiguous name files under the starter leaf.
 */

const { expect } = require("chai");

const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  defaultBucketFor,
  starterAliasTarget,
  starterBuckets,
  starterCategories,
} = require("../dist/services/defaultCategoryBuckets");
const { categoryNameKey } = require("../dist/utils/categoryNameKey");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const TREE = {
  Home: {
    bucket: null,
    leaves: {
      "Home Mortgage": "Needs",
      Rent: "Needs",
      "Home Maintenance": "Needs",
      "Home Insurance": "Needs",
      Utilities: "Needs",
      HOA: "Needs",
      "Home Improvement": "Wants",
    },
  },
  Food: {
    bucket: null,
    leaves: { Groceries: "Needs", Restaurants: "Wants", "Meal Delivery": "Wants" },
  },
  Medical: {
    bucket: "Needs",
    leaves: { Prescriptions: "Needs", "Health Insurance": "Needs", "Medical Care": "Needs" },
  },
  Entertainment: { bucket: "Wants", leaves: { Hobbies: "Wants", Media: "Wants" } },
  Transportation: {
    bucket: "Needs",
    leaves: { Automotive: "Needs", "Gasoline/Fuel": "Needs" },
  },
  Family: { bucket: "Needs", leaves: { Childcare: "Needs", Education: "Needs" } },
  Shopping: {
    bucket: "Wants",
    leaves: { "Clothing/Shoes": "Wants", Electronics: "Wants", Gifts: "Wants" },
  },
  "Bills & Subscriptions": {
    bucket: null,
    leaves: { Telephone: "Needs", "Dues & Subscriptions": "Wants", "Online Services": "Wants" },
  },
};

const TOP_LEVEL_LEAVES = {
  Insurance: "Needs",
  Loans: "Needs",
  Taxes: "Needs",
  "Personal Care": "Wants",
  Travel: "Wants",
  "Charitable Giving": "Wants",
  Investments: "Savings",
  "Retirement Contributions": "Savings",
  Savings: "Savings",
};

describe("Starter category hierarchy (#850)", function () {
  this.timeout(15000);

  describe("the tree constant", () => {
    it("has unique names ignoring case and spaces, since defaultBucketFor is a flat lookup", () => {
      const keys = starterCategories().map(({ name }) => categoryNameKey(name));
      expect(new Set(keys).size).to.equal(keys.length);
    });

    it("derives defaultBucketFor and starterBuckets from the same rows", () => {
      expect(starterBuckets().length).to.be.greaterThan(0);
      for (const { name, bucket } of starterBuckets()) {
        expect(defaultBucketFor(name), name).to.equal(bucket);
      }
      expect(defaultBucketFor("  home mortgage ")).to.equal("Needs");
      expect(defaultBucketFor("Food")).to.equal(null);
    });

    it("targets only unambiguous bank names with an alias", () => {
      expect(starterAliasTarget("Mortgages")).to.equal("Home Mortgage");
      expect(starterAliasTarget(" healthcare/medical ")).to.equal("Medical Care");
      expect(starterAliasTarget("Child/Dependent")).to.equal("Childcare");
      for (const ambiguous of ["Insurance", "Entertainment", "Home"]) {
        expect(starterAliasTarget(ambiguous), ambiguous).to.equal(null);
      }
    });
  });

  describe("a new database", () => {
    let dbManager;
    let services;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("starter-hierarchy"));
      services = createTestServices(dbManager);
      await dbManager.waitUntilReady();
    });

    after(async () => {
      if (dbManager) await dbManager.close();
    });

    async function seeded() {
      const rows = await dbManager.allAsync(
        `SELECT c.name, parent.name AS parent, rc.name AS bucket, crm.assumed
         FROM categories c
         LEFT JOIN categories parent ON parent.id = c.parent_id
         LEFT JOIN category_rule_mappings crm ON crm.category_id = c.id
         LEFT JOIN rule_categories rc ON rc.id = crm.rule_category_id`,
      );
      return new Map(rows.map((row) => [row.name, row]));
    }

    it("files parents and top-level leaves under Expense and each leaf under its parent", async () => {
      const byName = await seeded();
      for (const [parent, { leaves }] of Object.entries(TREE)) {
        expect(byName.get(parent), parent).to.include({ parent: "Expense" });
        for (const leaf of Object.keys(leaves)) {
          expect(byName.get(leaf), leaf).to.include({ parent });
        }
      }
      for (const leaf of Object.keys(TOP_LEVEL_LEAVES)) {
        expect(byName.get(leaf), leaf).to.include({ parent: "Expense" });
      }
    });

    it("maps each leaf to its bucket, assumed", async () => {
      const byName = await seeded();
      const leaves = [
        ...Object.values(TREE).flatMap(({ leaves: l }) => Object.entries(l)),
        ...Object.entries(TOP_LEVEL_LEAVES),
      ];
      for (const [name, bucket] of leaves) {
        expect(byName.get(name), name).to.include({ bucket });
        expect(Number(byName.get(name).assumed), name).to.equal(1);
      }
    });

    it("gives a parent a bucket only when all its children share it", async () => {
      const byName = await seeded();
      for (const [parent, { bucket }] of Object.entries(TREE)) {
        expect(byName.get(parent).bucket, parent).to.equal(bucket);
        if (bucket) expect(Number(byName.get(parent).assumed), parent).to.equal(1);
      }
    });

    it("seeds nothing outside the tree, the renamed flat names included", async () => {
      const byName = await seeded();
      for (const gone of ["Mortgages", "Healthcare/Medical", "Child/Dependent"]) {
        expect(byName.has(gone), gone).to.equal(false);
      }
    });

    it("counts Food's leaves by bucket and a mixed or uniform parent as the mapping says", async () => {
      const rows = [
        ["Groceries", -100],
        ["Restaurants", -30],
        ["Food", -20],
        ["Entertainment", -10],
      ];
      for (const [category, amount] of rows) {
        await dbManager.runAsync(
          `INSERT INTO transactions (date, description, amount, account_id, category)
           VALUES ('2024-01-10', ?, ?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?)`,
          [`t ${category}`, amount, category],
        );
      }
      await dbManager.runAsync(
        `INSERT INTO transactions (date, description, amount, account_id, category)
         VALUES ('2024-01-01', 'Employer', 3000, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Paycheck')`,
      );

      const breakdown = await services.budgetRuleRepo.getMonthlyRuleBreakdown("2024-01");
      const actual = (name) =>
        breakdown.rule_categories.find((rc) => rc.rule_category_name === name).actual_amount;

      expect(actual("Needs")).to.equal(100);
      // Restaurants, Food (mixed, no bucket) and Entertainment (parent mapped to Wants)
      expect(actual("Wants")).to.equal(60);
      expect(breakdown.uncategorized_amount).to.equal(20);
    });
  });

  describe("import aliases", () => {
    let dbManager;
    let services;

    const csvFor = (category) => `Date,Description,Amount,Account,Category
2024-02-05,"Bank loan co",-900.00,Checking,${category}`;

    beforeEach(async () => {
      dbManager = DatabaseManager.getTestInstance(
        getTestDatabasePath(`starter-alias-${Date.now()}-${Math.random().toString(36).slice(2)}`),
      );
      services = createTestServices(dbManager);
      await dbManager.waitUntilReady();
    });

    afterEach(async () => {
      if (dbManager) await dbManager.close();
    });

    const stored = () =>
      dbManager.allAsync("SELECT category, original_category FROM transactions");
    const categoryNames = async () =>
      (await dbManager.allAsync("SELECT name FROM categories")).map((r) => r.name);

    it("files a bank's Mortgages under Home Mortgage on a new household, keeping the bank's text", async () => {
      const result = await services.transactionService.importTransactions(csvFor("Mortgages"));

      expect(result.success).to.equal(true);
      expect(await stored()).to.deep.equal([
        { category: "Home Mortgage", original_category: "Mortgages" },
      ]);
      expect(await categoryNames()).to.not.include("Mortgages");
      expect(result.newCategories.map((c) => c.name)).to.not.include("Mortgages");
    });

    it("files Healthcare/Medical under Medical Care and Child/Dependent under Childcare", async () => {
      await services.transactionService.importTransactions(csvFor("Healthcare/Medical"));
      await services.transactionService.importTransactions(
        csvFor("Child/Dependent").replace("2024-02-05", "2024-02-06"),
      );

      const rows = await stored();
      expect(rows.map((r) => r.category)).to.have.members(["Medical Care", "Childcare"]);
    });

    it("files under the household's own Mortgages when it already has one", async () => {
      await dbManager.runAsync(
        `INSERT INTO categories (name, parent_id, sort_order)
         SELECT 'Mortgages', id, 0 FROM categories WHERE name = 'Expense'`,
      );

      await services.transactionService.importTransactions(csvFor("Mortgages"));

      expect(await stored()).to.deep.equal([
        { category: "Mortgages", original_category: "Mortgages" },
      ]);
    });

    it("creates the bank's category when the starter leaf is gone", async () => {
      await dbManager.runAsync("DELETE FROM category_rule_mappings");
      await dbManager.runAsync("DELETE FROM categories WHERE name = 'Home Mortgage'");

      await services.transactionService.importTransactions(csvFor("Mortgages"));

      expect(await stored()).to.deep.equal([
        { category: "Mortgages", original_category: "Mortgages" },
      ]);
      expect(await categoryNames()).to.include("Mortgages");
    });

    it("does not redirect an ambiguous name", async () => {
      await services.transactionService.importTransactions(csvFor("Home"));
      expect(await stored()).to.deep.equal([{ category: "Home", original_category: "Home" }]);
    });

    it("leaves the import preview from listing an aliased name as new", async () => {
      const preview = await services.transactionService.previewImport(csvFor("Mortgages"));
      expect(preview.summary.newCategories).to.not.include("Mortgages");
    });
  });
});
