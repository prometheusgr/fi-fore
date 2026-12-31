const { expect } = require("chai");
const {
  SAVINGS_BUCKET,
  SAVINGS_BUCKET_COLOR,
  bucketKey,
  defaultBucketFor,
} = require("../dist/services/defaultCategoryBuckets");
const { activeRuleBucketIds } = require("../dist/database/starterCategories");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("The 20% bucket is named Savings (#1506)", function () {
  this.timeout(15000);

  it("files the starter investing categories under Savings", () => {
    expect(SAVINGS_BUCKET).to.equal("Savings");
    expect(defaultBucketFor("Retirement Contributions")).to.equal("Savings");
    expect(defaultBucketFor("Investments")).to.equal("Savings");
    expect(defaultBucketFor("Savings")).to.equal("Savings");
  });

  it("still finds a rule's bucket stored under the Invest name, as a restored backup has it", () => {
    expect(bucketKey("Invest")).to.equal("savings");
    expect(bucketKey(" Savings ")).to.equal("savings");
    expect(bucketKey(" Needs ")).to.equal("needs");
    const ids = activeRuleBucketIds([{ id: 7, name: "Invest", budget_rule_id: 1 }]);
    expect(ids.get(bucketKey(SAVINGS_BUCKET))).to.equal(7);
  });

  describe("the default rule", () => {
    let dbManager;
    let services;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("savings-bucket-name"));
      services = createTestServices(dbManager);
      await dbManager.waitUntilReady();
    });

    after(async () => {
      if (dbManager) await dbManager.close();
    });

    it("is seeded with Savings in its one color", async () => {
      const rule = await services.budgetRuleService.getActiveBudgetRule();
      const savings = rule.categories.find((category) => category.name === SAVINGS_BUCKET);

      expect(rule.categories.map((category) => category.name)).not.to.include("Invest");
      expect(savings.color_code ?? savings.colorCode).to.equal(SAVINGS_BUCKET_COLOR);
      expect(rule.description).to.equal("50% needs, 30% wants, 20% savings");
    });

    it("is created by the service with Savings in the same color", async () => {
      await dbManager.runAsync("DELETE FROM category_rule_mappings");
      await dbManager.runAsync("DELETE FROM rule_categories");
      await dbManager.runAsync("DELETE FROM budget_rules");
      await services.budgetRuleService.createDefault503020Rule();
      const rule = await services.budgetRuleService.getActiveBudgetRule();
      const savings = rule.categories.find((category) => category.name === SAVINGS_BUCKET);

      expect(rule.description).not.to.match(/invest/i);
      expect(savings.color_code ?? savings.colorCode).to.equal(SAVINGS_BUCKET_COLOR);
    });
  });
});
