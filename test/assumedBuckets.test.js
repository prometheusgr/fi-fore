/**
 * Issue #758: a category's bucket comes from the user, a named default, or the
 * Wants fallback. Only the user's choice is not "assumed"; the interface has to
 * show the other two, and one action has to turn either into a choice.
 */

const { expect } = require("chai");
const BetterSqlite3 = require("better-sqlite3");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");
const { renderMonthMixView } = require("../dist/views/MonthMixView");

const NEW_CATEGORY_CSV = `Date,Description,Amount,Account,Category
2024-03-04,"Landlord",-1500.00,Checking,Rent
2024-03-05,"Supermarket",-120.00,Checking,Groceries
2024-03-06,"Big box store",-80.00,Checking,General Merchandise`;

describe("Assumed category buckets (#758)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("assumed-buckets"),
    );
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync(
      "DELETE FROM categories WHERE name NOT IN ('Income', 'Expense')",
    );
    await dbManager.runAsync("DELETE FROM effective_category_mappings");
  });

  async function categoryId(name) {
    const rows = await dbManager.allAsync(
      "SELECT id FROM categories WHERE name = ?",
      [name],
    );
    return rows.length ? Number(rows[0].id) : null;
  }

  async function bucketOf(name) {
    const rows = await dbManager.allAsync(
      `SELECT rc.name AS bucket, crm.assumed AS assumed
       FROM category_rule_mappings crm
       JOIN categories c ON c.id = crm.category_id
       JOIN rule_categories rc ON rc.id = crm.rule_category_id
       WHERE c.name = ?`,
      [name],
    );
    return rows.length ? { bucket: rows[0].bucket, assumed: Number(rows[0].assumed) === 1 } : null;
  }

  async function bucketId(name) {
    const rule = await services.budgetRuleService.getActiveBudgetRule();
    return Number(rule.categories.find((rc) => rc.name === name).id);
  }

  describe("the Wants fallback is a fixed constant", () => {
    it("falls back to Wants", () => {
      const { FALLBACK_BUCKET } = require("../dist/services/defaultCategoryBuckets");
      expect(FALLBACK_BUCKET).to.equal("Wants");
    });
  });

  describe("a category the import creates", () => {
    it("is stored as assumed when a named default picked its bucket", async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);

      expect(await bucketOf("Groceries")).to.deep.equal({
        bucket: "Needs",
        assumed: true,
      });
    });

    it("is mapped to Wants and stored as assumed when nothing matched", async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);

      expect(await bucketOf("General Merchandise")).to.deep.equal({
        bucket: "Wants",
        assumed: true,
      });
    });

    it("reports both as assumed on the import summary", async () => {
      const result = await services.transactionService.importTransactions(
        NEW_CATEGORY_CSV,
      );

      const byName = Object.fromEntries(
        result.newCategories.map((c) => [c.name, c]),
      );
      expect(byName["Groceries"]).to.include({ bucket: "Needs", assumed: true });
      expect(byName["General Merchandise"]).to.include({
        bucket: "Wants",
        assumed: true,
      });
    });

    it("counts fallback spend toward Wants without changing the ratio math", async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);

      const breakdown = await services.budgetRuleRepo.getMonthlyRuleBreakdown(
        "2024-03",
      );
      const wants = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );
      const needs = breakdown.rule_categories.find(
        (c) => c.rule_category_name === "Needs",
      );

      expect(breakdown.uncategorized_amount).to.equal(0);
      // Groceries inherits its parent's Needs mapping; the fallback row is the only Wants spend.
      expect(needs.actual_amount).to.equal(1620);
      expect(wants.actual_amount).to.equal(80);
    });
  });

  describe("confirming or changing", () => {
    beforeEach(async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);
    });

    it("clears assumed when the user confirms the bucket that was assumed", async () => {
      await services.budgetRuleService.setCategoryRuleMapping(
        await categoryId("Groceries"),
        await bucketId("Needs"),
      );

      expect(await bucketOf("Groceries")).to.deep.equal({
        bucket: "Needs",
        assumed: false,
      });
    });

    it("clears assumed when the user changes the bucket", async () => {
      await services.budgetRuleService.setCategoryRuleMapping(
        await categoryId("Groceries"),
        await bucketId("Wants"),
      );

      expect(await bucketOf("Groceries")).to.deep.equal({
        bucket: "Wants",
        assumed: false,
      });
    });

    it("leaves a user-chosen bucket unmarked when the import runs again", async () => {
      await services.budgetRuleService.setCategoryRuleMapping(
        await categoryId("Groceries"),
        await bucketId("Wants"),
      );

      await services.transactionService.importTransactions(
        `Date,Description,Amount,Account,Category
2024-04-02,"Supermarket",-30.00,Checking,Groceries`,
      );

      expect(await bucketOf("Groceries")).to.deep.equal({
        bucket: "Wants",
        assumed: false,
      });
    });

    it("clears assumed when the user saves the shown bucket on Categories (#2477)", async () => {
      const id = await categoryId("Groceries");
      const shown = (await services.budgetRuleService.getCategoryRuleMappings()).find((m) => Number(m.category_id) === id);
      await services.budgetRuleService.setCategoryBucket(id, Number(shown.rule_category_id));

      expect((await bucketOf("Groceries")).assumed).to.be.false;
    });
  });

  describe("a mapping that existed before this change", () => {
    it("is not assumed once the migration has run", async () => {
      const db = new BetterSqlite3(":memory:");
      const { MigrationRunner } = require("../dist/database/MigrationRunner");
      const path = require("node:path");
      const migrations = path.join(__dirname, "..", "src", "database", "migrations");
      await new MigrationRunner(db, migrations, true).runMigrations({
        targetVersion: 50,
      });
      db.prepare(
        "INSERT INTO categories (id, name, parent_id) VALUES (900, 'Legacy', NULL)",
      ).run();
      const wants = db
        .prepare(
          `SELECT rc.id FROM rule_categories rc JOIN budget_rules br ON br.id = rc.budget_rule_id
           WHERE br.is_active = true AND rc.name = 'Wants'`,
        )
        .get();
      db.prepare(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (900, ?)",
      ).run(wants.id);

      await new MigrationRunner(db, migrations, true).runMigrations();

      const row = db
        .prepare("SELECT assumed FROM category_rule_mappings WHERE category_id = 900")
        .get();
      expect(Number(row.assumed)).to.equal(0);
      db.close();
    });
  });

  describe("the transactions behind an assumed bucket", () => {
    it("are the rows of assumed categories in that bucket only", async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);
      await services.budgetRuleService.setCategoryRuleMapping(
        await categoryId("Groceries"),
        await bucketId("Needs"),
      );
      await dbManager.runAsync(
        `INSERT INTO transactions (date, description, amount, account_id, category)
         VALUES ('2024-03-07', 'Cinema', -25.00, (SELECT id FROM accounts WHERE name = 'Checking'), 'General Merchandise')`,
      );

      const result = await services.transactionService.getAllTransactions({
        limit: 50,
        offset: 0,
        filters: { bucketAssumed: "Wants" },
      });

      expect(result.transactions.map((t) => t.description)).to.have.members([
        "Big box store",
        "Cinema",
      ]);
    });
  });

  describe("the ratio view", () => {
    it("states how much of a bucket rests on assumed categories, without changing the ratio", async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);

      const mix = await services.budgetRuleService.getMonthMix("2024-03");
      const wants = mix.actual.ratios.find((r) => r.categoryName === "Wants");
      const plain = await services.budgetRuleService.getMonthlyRuleBreakdown(
        "2024-03",
      );
      const wantsBucket = plain.rule_categories.find(
        (c) => c.rule_category_name === "Wants",
      );

      // Rent is assumed too: the household never chose its bucket, its default did.
      expect(mix.assumed).to.deep.include({ bucket: "Wants", amount: 80 });
      expect(mix.assumed).to.deep.include({ bucket: "Needs", amount: 1620 });
      expect(wants.assumedAmount).to.equal(80);
      expect(mix.actual.actualAmounts.wants).to.equal(wantsBucket.actual_amount);
      expect(wants.actualPercentage).to.equal(wantsBucket.percentage_actual);
    });

    it("shows no assumed line once the bucket is confirmed", async () => {
      await services.transactionService.importTransactions(NEW_CATEGORY_CSV);
      for (const mapping of await services.budgetRuleService.getCategoryRuleMappings()) {
        if (Number(mapping.assumed) === 1) {
          await services.budgetRuleService.setCategoryBucket(Number(mapping.category_id), Number(mapping.rule_category_id));
        }
      }

      const mix = await services.budgetRuleService.getMonthMix("2024-03");
      const html = renderMonthMixView(mix);

      expect(mix.assumed).to.deep.equal([]);
      expect(html).to.include('data-testid="mix-actual"');
      expect(html).to.not.include('data-testid="mix-assumed-line"');
    });

    it("renders one dollar line with a Review link for the assumed bucket", () => {
      const html = renderMonthMixView({
        month: "2024-03",
        ruleActive: true,
        room: [],
        roomFromPlan: false,
        assumed: [{ bucket: "Wants", amount: 80 }],
        plan: null,
        actual: {
          period: "2024-03_2024-03",
          periodLabel: "Actual",
          averageIncome: 3000,
          monthsIncluded: 1,
          actualAmounts: { needs: 1500, wants: 200, savings: 1300 },
          ratios: [
            { categoryName: "Needs", targetPercentage: 50, actualPercentage: 50, variance: 0 },
            {
              categoryName: "Wants",
              targetPercentage: 30,
              actualPercentage: 6.7,
              variance: -23.3,
              assumedAmount: 80,
            },
            { categoryName: "Savings", targetPercentage: 20, actualPercentage: 43.3, variance: 23.3 },
          ],
        },
      });

      expect(html).to.include('data-testid="mix-assumed-line"');
      expect(html).to.include("$80.00 of $200.00 counts toward Wants");
      expect(html).to.include('data-testid="mix-assumed-review"');
      expect(html).to.include("bucketAssumed=Wants");
    });
  });
});
