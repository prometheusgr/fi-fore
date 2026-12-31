/**
 * #2046 / #2128: Days rows show each transaction's bucket. The month query carries only the
 * override and the account default (no joins, #1708); the service names the effective bucket.
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("BudgetRuleService.labelBuckets (#2046)", () => {
  let services;
  let service;
  let dbManager;
  let bucket;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("row-buckets"));
    services = createTestServices(dbManager);
    service = services.budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of ["transactions", "accounts", "category_rule_mappings", "rule_categories", "budget_rules", "categories"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    const id = await service.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await service.setActiveBudgetRule(id);
    const rule = await service.getActiveBudgetRule();
    bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await dbManager.runAsync("INSERT INTO categories (id, name) VALUES (1, 'Groceries'), (2, 'Fun')");
    await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, ${bucket("Needs")})`);
  });

  const row = (overrides) => ({ transaction_id: 1, category: "Groceries", ...overrides });

  it("names the category's bucket", async () => {
    const [t] = await service.labelBuckets([row()]);

    expect(t.effective_rule_category_name).to.equal("Needs");
    expect(t.effective_rule_category_id).to.equal(bucket("Needs"));
  });

  it("prefers the account's default over the category", async () => {
    const [t] = await service.labelBuckets([row({ account_default_rule_category_id: bucket("Savings") })]);

    expect(t.effective_rule_category_name).to.equal("Savings");
  });

  it("prefers the transaction's override over both", async () => {
    const [t] = await service.labelBuckets([
      row({ rule_category_override_id: bucket("Wants"), account_default_rule_category_id: bucket("Savings") }),
    ]);

    expect(t.effective_rule_category_name).to.equal("Wants");
    expect(t.effective_rule_category_id).to.equal(bucket("Wants"));
  });

  it("says where the bucket comes from: override, account or category (#2424)", async () => {
    const [category, account, override] = await service.labelBuckets([
      row(),
      row({ account_default_rule_category_id: bucket("Savings") }),
      row({ rule_category_override_id: bucket("Wants") }),
    ]);

    expect(category.effective_rule_category_source).to.equal("category");
    expect(account.effective_rule_category_source).to.equal("account");
    expect(override.effective_rule_category_source).to.equal("override");
    expect(category.effective_rule_category_assumed).to.equal(false);
  });

  it("marks a bucket assumed when fi-fore guessed the category's mapping, own or its parent's (#2424)", async () => {
    await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (3, 'Organic', 1)");
    await dbManager.runAsync("UPDATE category_rule_mappings SET assumed = 1 WHERE category_id = 1");
    const [own, inherited, account] = await service.labelBuckets([
      row(),
      row({ category: "Organic" }),
      row({ account_default_rule_category_id: bucket("Savings") }),
    ]);

    expect(own.effective_rule_category_assumed).to.equal(true);
    expect(inherited.effective_rule_category_assumed).to.equal(true);
    expect(inherited.effective_rule_category_name).to.equal("Needs");
    expect(account.effective_rule_category_assumed).to.equal(false);
  });

  it("names each category's bucket by id as its rows read it, none for an unmapped one (#2424)", async () => {
    await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (3, 'Organic', 1)");

    expect(await service.bucketNamesByCategoryId()).to.deep.equal({ 1: "Needs", 2: null, 3: "Needs" });
  });

  describe("bucketPickerContext (#2424)", () => {
    it("scopes to the category, its bucket chosen and named as the default", async () => {
      const context = await service.bucketPickerContext({ category: "Groceries" });

      expect(context.scope).to.deep.equal({
        category: "Groceries",
        categoryBucket: { id: bucket("Needs"), name: "Needs", assumed: false },
      });
      expect(context.current).to.equal(String(bucket("Needs")));
      expect(context.defaultBucket).to.equal("Needs");
      expect(context.accountBucket).to.equal(undefined);
      expect(context.buckets.map((b) => b.name)).to.deep.equal(["Needs", "Wants", "Savings"]);
    });

    it("chooses the override when the charge has one", async () => {
      const context = await service.bucketPickerContext({ category: "Groceries", rule_category_override_id: bucket("Wants") });

      expect(context.current).to.equal(String(bucket("Wants")));
      expect(context.defaultBucket).to.equal("Needs");
    });

    it("names the account's bucket as the default when the account sets one", async () => {
      const context = await service.bucketPickerContext({
        category: "Groceries",
        account_default_rule_category_id: bucket("Savings"),
      });

      expect(context.accountBucket).to.equal("Savings");
      expect(context.defaultBucket).to.equal("Savings");
      expect(context.scope.categoryBucket.name).to.equal("Needs");
    });

    it("scopes to a category with no bucket yet", async () => {
      const context = await service.bucketPickerContext({ category: "Fun" });

      expect(context.scope).to.deep.equal({ category: "Fun", categoryBucket: null });
      expect(context.current).to.equal("");
    });

    it("offers no scope on an uncategorized or income charge", async () => {
      await dbManager.runAsync("INSERT INTO categories (id, name) VALUES (5, 'Income')");
      await dbManager.runAsync("INSERT INTO categories (id, name, parent_id) VALUES (6, 'Salary', 5)");
      for (const category of ["", "Uncategorized", "Salary", "Not a category"]) {
        expect((await service.bucketPickerContext({ category })).scope, category).to.equal(undefined);
      }
    });
  });

  it("leaves a transaction with no bucket unnamed", async () => {
    const [t] = await service.labelBuckets([row({ category: "Fun" })]);

    expect(t.effective_rule_category_name).to.equal(undefined);
    expect(t.effective_rule_category_id).to.equal(undefined);
  });

  it("names a plan item's bucket from its category, as a bank row's (#2353)", async () => {
    const [mapped, unmapped] = await service.labelPlanBuckets([
      { forecast_id: 1, category: "Groceries" },
      { forecast_id: 2, category: "Fun" },
    ]);
    const [bank] = await service.labelBuckets([row()]);

    expect(mapped.effective_rule_category_name).to.equal("Needs");
    expect(mapped.effective_rule_category_name).to.equal(bank.effective_rule_category_name);
    expect(unmapped.effective_rule_category_name).to.equal(undefined);
  });

  it("carries a custom bucket's stored color on bank rows and plan items (#2364)", async () => {
    const id = await service.createBudgetRule("Custom", "", [
      { name: "Needs", percentage: 50 },
      { name: "Hobbies fund", percentage: 50, colorCode: "#112233" },
    ]);
    await service.setActiveBudgetRule(id);
    const hobbies = (await service.getActiveBudgetRule()).categories.find((c) => c.name === "Hobbies fund").id;
    await dbManager.runAsync(`INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, ${hobbies})`);

    const [t] = await service.labelBuckets([row({ category: "Fun" })]);
    const [p] = await service.labelPlanBuckets([{ forecast_id: 1, category: "Fun" }]);

    expect(t.effective_rule_category_color).to.equal("#112233");
    expect(p.effective_rule_category_color).to.equal("#112233");
  });

  it("lists the active rule's buckets for the picker", async () => {
    expect((await service.getBucketOptions()).map((b) => b.name)).to.deep.equal(["Needs", "Wants", "Savings"]);
  });

  it("carries the override and account default on the month's transactions", async () => {
    await dbManager.runAsync(
      `INSERT INTO accounts (id, name, account_type, default_rule_category_id) VALUES (5, 'Checking', 'cash', ${bucket("Savings")})`,
    );
    await dbManager.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category, rule_category_override_id)
       VALUES ('2026-11-03', 5, 'Shop', -10, 'Groceries', ${bucket("Wants")})`,
    );
    const { transactions } = await services.transactionRepo.getMonthlyData("2026-11");

    expect(transactions[0].rule_category_override_id).to.equal(bucket("Wants"));
    expect(transactions[0].account_default_rule_category_id).to.equal(bucket("Savings"));
  });
});
