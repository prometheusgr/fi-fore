const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("CategoryRuleService uncategorized merchants (#769)", () => {
  let dbManager;
  let services;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("uncategorized-merchants"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    // Ensures the default categories exist, so the income branch of the
    // Uncategorized filter has something to match.
    await services.categoryService.getAllCategories();
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function insertRow({
    description = "VONS #2103 05/12",
    category = "Uncategorized",
    date = "2026-03-10",
    account = "Checking",
    source = "bank",
  } = {}) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source)
       VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, -10, ?, ?, ?)
       RETURNING id`,
      [date, account, description, category, category, source],
    );
    return rows[0].id;
  }

  it("counts the rows the Uncategorized filter lists, skipping income", async () => {
    await insertRow();
    await insertRow({ description: "VONS #2103 05/19", date: "2026-04-01" });
    await insertRow({ category: "Income" });
    await insertRow({ description: "outside", date: "2025-01-01" });

    expect(await services.categoryRuleService.uncategorizedCount()).to.equal(3);
  });

  it("groups the uncategorized rows by suggested pattern, most rows first", async () => {
    await insertRow();
    await insertRow({ description: "VONS #2103 05/19" });
    await insertRow({ description: "VONS #2104 06/01" });
    await insertRow({ description: "NETFLIX.COM" });
    await insertRow({ description: "NOISE ONLY 05/12" });
    await insertRow({ category: "Income" });

    const { groups, total } =
      await services.categoryRuleService.uncategorizedMerchants();

    expect(total).to.equal(5);
    expect(groups.map((g) => [g.pattern, g.count])).to.deep.equal([
      ["VONS", 3],
      ["NETFLIX.COM", 1],
      ["NOISE ONLY", 1],
    ]);
  });

  it("scopes the list to a date range", async () => {
    await insertRow({ date: "2026-03-10" });
    await insertRow({ description: "VONS #2103 05/19", date: "2026-04-01" });

    const { groups, total } =
      await services.categoryRuleService.uncategorizedMerchants(
        "2026-04-01",
        "2026-04-30",
      );

    expect(total).to.equal(1);
    expect(groups.map((g) => [g.pattern, g.count])).to.deep.equal([["VONS", 1]]);
  });

  it("lists nothing when there are no uncategorized rows", async () => {
    await insertRow({ category: "Income" });

    expect(await services.categoryRuleService.uncategorizedCount()).to.equal(0);
    const { groups, total } =
      await services.categoryRuleService.uncategorizedMerchants();
    expect(total).to.equal(0);
    expect(groups).to.deep.equal([]);
  });

  describe("pattern breadth (#904)", () => {
    const byPattern = (groups, pattern) => groups.find((g) => g.pattern === pattern);

    async function categoryId() {
      const rows = await dbManager.allAsync(`SELECT id FROM categories ORDER BY id LIMIT 1`);
      return rows[0].id;
    }

    it("flags a pattern that is contained in other merchants' patterns", async () => {
      for (const name of ["ACME-M1", "ACME-M10", "ACME-M11", "ACME-M12"]) {
        await insertRow({ description: `${name} #2100 05/10` });
        await insertRow({ description: `${name} #2101 05/11` });
      }

      const { groups } = await services.categoryRuleService.uncategorizedMerchants();

      const m1 = byPattern(groups, "ACME-M1");
      expect(m1.count).to.equal(2);
      expect(m1.matchedTotal).to.equal(8);
      expect(m1.otherMatches).to.equal(6);
      expect(m1.alsoMatches).to.have.members(["ACME-M10", "ACME-M11", "ACME-M12"]);
      const m10 = byPattern(groups, "ACME-M10");
      expect(m10.matchedTotal).to.equal(2);
      expect(m10.otherMatches).to.equal(0);
      expect(m10.alsoMatches).to.deep.equal([]);
    });

    it("previews the other descriptions a short pattern would file", async () => {
      await insertRow({ description: "7-ELEVEN #4417" });
      await insertRow({ description: "7-ELEVEN #4418" });
      await insertRow({ description: "7-ELEVEN #10 FUEL" });
      await insertRow({ description: "7-ELEVEN #10 FUEL" });

      const { groups } = await services.categoryRuleService.uncategorizedMerchants();

      const group = byPattern(groups, "7-ELEVEN");
      expect(group.count).to.equal(2);
      expect(group.matchedTotal).to.equal(4);
      expect(group.otherMatches).to.equal(2);
      expect(group.alsoMatches).to.deep.equal(["7-ELEVEN #10 FUEL"]);
      expect(group.examples).to.deep.equal(["7-ELEVEN #10 FUEL"]);
    });

    it("counts the categorized rows a pick would move, not hand-set ones or a longer rule's", async () => {
      await insertRow({ description: "ACME" });
      await insertRow({ description: "ACME PRO", category: "Groceries" });
      await insertRow({ description: "ACME HAND", category: "Groceries", source: "user" });
      await services.categoryRuleService.addRule("ACME GOLD", await categoryId());
      await insertRow({ description: "ACME GOLD" });

      const { groups } = await services.categoryRuleService.uncategorizedMerchants();

      const group = byPattern(groups, "ACME");
      expect(group.matchedTotal).to.equal(2);
      expect(group.otherMatches).to.equal(1);
      expect(group.examples).to.deep.equal(["ACME PRO"]);
      expect(group.alsoMatches).to.have.members(["ACME GOLD"]);
    });

    it("leaves a merchant that overlaps nothing as it is", async () => {
      await insertRow({ description: "NETFLIX.COM" });
      await insertRow({ description: "VONS #2103" });

      const { groups } = await services.categoryRuleService.uncategorizedMerchants();

      expect(byPattern(groups, "NETFLIX.COM")).to.deep.include({
        count: 1,
        matchedTotal: 1,
        otherMatches: 0,
        alsoMatches: [],
        examples: [],
      });
    });

    it("tallies a few thousand uncategorized rows in one pass", async function () {
      this.timeout(60000);
      const values = [];
      for (let m = 0; m < 300; m++) {
        for (let i = 0; i < 10; i++) {
          values.push(`('2026-03-10',NULL,'SHOP${m} #${i} 05/12',-10,'Uncategorized','Uncategorized','bank')`);
        }
      }
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category, original_category, category_source)
         VALUES ${values.join(",")}`,
      );

      const started = Date.now();
      const { groups } = await services.categoryRuleService.uncategorizedMerchants();
      console.log(`      3000 rows / ${groups.length} groups: ${Date.now() - started} ms`);

      expect(groups).to.have.length(300);
      expect(byPattern(groups, "SHOP1").alsoMatches).to.have.length(110);
    });
  });
});
