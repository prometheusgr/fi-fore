const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Category rules: contains match type (#766)", () => {
  let dbManager;
  let services;
  let rules;
  let groceries;
  let dining;
  let merchandise;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rules-contains"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
    groceries = await createCategory("Groceries");
    dining = await createCategory("Dining");
    merchandise = await createCategory("Merchandise");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function createCategory(name) {
    await services.categoryService.createCategory(name, null, 0);
    const all = await services.categoryService.getAllCategories();
    return all.find((c) => c.name === name);
  }

  // Rules saved before contains existed; the UI no longer writes them.
  async function insertExactRule(pattern, categoryId) {
    const rows = await dbManager.allAsync(
      `INSERT INTO category_rules (match_type, pattern, category_id)
       VALUES ('exact', ?, ?) RETURNING id`,
      [pattern, categoryId],
    );
    return rows[0].id;
  }

  async function insertTransaction(description, { category = "Merchandise", source = "bank" } = {}) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -42, ?, ?, ?)
       RETURNING id`,
      [description, category, category, source],
    );
    return rows[0].id;
  }

  async function categoryOf(id) {
    const rows = await dbManager.allAsync(
      `SELECT category, category_source FROM transactions WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  describe("saving", () => {
    it("saves new rules as contains", async () => {
      const rule = await rules.addRule("VONS", groceries.id);

      expect(rule.match_type).to.equal("contains");
    });

    it("lets a contains rule and an exact rule share a pattern, but refuses a second contains", async () => {
      await insertExactRule("VONS", groceries.id);
      await rules.addRule("vons", groceries.id);

      let error;
      try {
        await rules.addRule(" VONS ", dining.id);
      } catch (err) {
        error = err;
      }

      expect(error).to.have.property("statusCode", 409);
      expect(error.message).to.equal('A rule for "VONS" already exists');
      expect(await rules.listRules()).to.have.length(2);
    });

    it("keeps an edited rule's match type", async () => {
      const id = await insertExactRule("VONS", groceries.id);

      const edited = await rules.updateRule(id, "VONS #2103", dining.id);

      expect(edited.match_type).to.equal("exact");
    });
  });

  describe("matching", () => {
    it("matches a description that contains the pattern, ignoring case and surrounding spaces", async () => {
      await rules.addRule(" vons ", groceries.id);
      const match = await rules.getMatcher();

      for (const description of ["VONS", "VONS #2103 05/12", "  Pay VONS  ", "xvonsx"]) {
        expect(match(description), description).to.have.property("category_name", "Groceries");
      }
      expect(match("RALPHS")).to.equal(undefined);
      expect(match(null)).to.equal(undefined);
    });

    it("treats % and _ in a pattern as literal characters", async () => {
      const hit = await insertTransaction("SALE 50%_OFF TODAY");
      const wildcardBait = await insertTransaction("SALE 50 ZZ OFF TODAY");
      const underscoreBait = await insertTransaction("SALE 50%XOFF TODAY");

      expect(await rules.countMatches("50%_OFF", groceries.id)).to.equal(1);
      const { id } = await rules.addRule("50%_OFF", groceries.id);
      const match = await rules.getMatcher();
      expect(match("SALE 50%_OFF TODAY")).to.be.ok;
      expect(match("SALE 50 ZZ OFF TODAY")).to.equal(undefined);
      expect(match("SALE 50%XOFF TODAY")).to.equal(undefined);
      await rules.applyToExisting(id);
      expect((await categoryOf(hit)).category).to.equal("Groceries");
      expect((await categoryOf(wildcardBait)).category).to.equal("Merchandise");
      expect((await categoryOf(underscoreBait)).category).to.equal("Merchandise");
    });

    it("keeps an exact rule matching the whole description only", async () => {
      await insertExactRule("VONS #2103", groceries.id);
      const match = await rules.getMatcher();

      expect(match("  vons #2103 ")).to.have.property("category_name", "Groceries");
      expect(match("VONS #2103 05/12")).to.equal(undefined);
    });

    it("selects the same rows for an exact rule as the whole-description comparison it replaced", async () => {
      const descriptions = [
        "VONS #2103",
        "vons #2103",
        "  VONS #2103  ",
        "VONS #2103 05/12",
        "VONS #210",
        "VONS  #2103",
        "xVONS #2103",
        "",
        "RALPHS",
      ];
      const ids = [];
      for (const d of descriptions) ids.push(await insertTransaction(d));
      const ruleId = await insertExactRule("Vons #2103 ", groceries.id);

      const expected = await dbManager.allAsync(
        `SELECT t.id FROM transactions t
         WHERE LOWER(TRIM(t.description)) = LOWER(TRIM('Vons #2103 ')) ORDER BY t.id`,
      );
      const changed = await rules.applyToExisting(ruleId);

      expect(changed.map((r) => r.id).sort((a, b) => a - b)).to.deep.equal(
        expected.map((r) => r.id),
      );
      expect(changed).to.have.length(3);
      expect(ids).to.have.length(descriptions.length);
    });
  });

  describe("two rules match", () => {
    it("longest pattern wins", async () => {
      await rules.addRule("VONS", groceries.id);
      await rules.addRule("VONS FUEL", merchandise.id);
      const match = await rules.getMatcher();

      expect(match("VONS #2103")).to.have.property("category_name", "Groceries");
      expect(match("VONS FUEL #2103")).to.have.property("category_name", "Merchandise");
    });

    it("on equal length, exact beats contains, whatever the ids", async () => {
      await rules.addRule("VONS", groceries.id);
      await insertExactRule("vons", dining.id);
      const match = await rules.getMatcher();

      expect(match("Vons")).to.have.property("category_name", "Dining");
      expect(match("VONS #2103")).to.have.property("category_name", "Groceries");
    });

    it("on equal length and type, the older rule wins", async () => {
      const lowerId = await rules.addRule("AB", groceries.id);
      const higherId = await rules.addRule("BC", dining.id);
      const match = await rules.getMatcher();

      expect(match("ABC").id).to.equal(lowerId.id);
      expect(higherId.id).to.be.greaterThan(lowerId.id);
    });

    it("apply-to-existing gives each row to the winner and never overrides it", async () => {
      const vonsRow = await insertTransaction("VONS #2103 05/12");
      const fuelRow = await insertTransaction("VONS FUEL 05/12");
      const short = await rules.addRule("VONS", groceries.id);
      const long = await rules.addRule("VONS FUEL", dining.id);

      const shortChanged = await rules.applyToExisting(short.id);
      const longChanged = await rules.applyToExisting(long.id);

      expect(shortChanged.map((r) => r.id)).to.deep.equal([vonsRow]);
      expect(longChanged.map((r) => r.id)).to.deep.equal([fuelRow]);
      expect((await categoryOf(fuelRow)).category).to.equal("Dining");
    });

    it("the count and the rules page never include rows another rule would take", async () => {
      await insertTransaction("VONS #2103");
      await insertTransaction("VONS FUEL 05/12");
      await insertTransaction("VONS FUEL 05/19");
      await rules.addRule("VONS FUEL", dining.id);

      expect(await rules.countMatches("VONS", groceries.id)).to.equal(1);
      const short = await rules.addRule("VONS", groceries.id);
      const listed = await rules.listRulesWithCounts();
      expect(listed.map((r) => [r.pattern, r.matches_now])).to.deep.equal([
        ["VONS", 1],
        ["VONS FUEL", 2],
      ]);
      expect((await rules.applyToExisting(short.id)).length).to.equal(1);
    });
  });

  describe("one definition of a match", () => {
    it("the import matcher and the SQL apply pick the same rule for every description", async () => {
      await rules.addRule("VONS", groceries.id);
      await rules.addRule("VONS FUEL", dining.id);
      await rules.addRule("FUEL", dining.id);
      await rules.addRule("a_b", dining.id);
      await insertExactRule("vons fuel", groceries.id);
      await insertExactRule("RALPHS", dining.id);
      const descriptions = [
        "VONS", "vons fuel", "VONS FUEL", " VONS FUEL 05/12 ", "SHELL FUEL", "Ralphs",
        "RALPHS #4", "a_b", "axb", "A_B store", "NETFLIX", "Vons fuel",
      ];
      const ids = new Map();
      for (const d of descriptions) ids.set(d, await insertTransaction(d));
      const match = await rules.getMatcher();

      for (const rule of await rules.listRules()) await rules.applyToExisting(rule.id);

      for (const d of descriptions) {
        const expected = match(d);
        const got = await categoryOf(ids.get(d));
        expect(got.category, d).to.equal(expected ? expected.category_name : "Merchandise");
        expect(got.category_source, d).to.equal(expected ? "rule" : "bank");
      }
    });
  });

  describe("precedence and undo", () => {
    it("changes only bank rows; hand-set rows are never touched", async () => {
      const bank = await insertTransaction("VONS #2103");
      const hand = await insertTransaction("VONS #2103", { source: "user" });
      const rule = await rules.addRule("VONS", groceries.id);

      await rules.applyToExisting(rule.id);

      expect(await categoryOf(bank)).to.deep.equal({ category: "Groceries", category_source: "rule" });
      expect(await categoryOf(hand)).to.deep.equal({ category: "Merchandise", category_source: "user" });
    });

    it("undo of a contains rule restores each row's previous category", async () => {
      const a = await insertTransaction("VONS #2103 05/12", { category: "Merchandise" });
      const b = await insertTransaction("Shop at VONS", { category: "Dining" });
      const other = await insertTransaction("RALPHS", { category: "Dining" });
      const rule = await rules.addRule("VONS", groceries.id);
      await rules.applyToExisting(rule.id);
      expect((await categoryOf(a)).category).to.equal("Groceries");

      await rules.undoRule(rule.id);

      expect(await categoryOf(a)).to.deep.equal({ category: "Merchandise", category_source: "bank" });
      expect(await categoryOf(b)).to.deep.equal({ category: "Dining", category_source: "bank" });
      expect((await categoryOf(other)).category).to.equal("Dining");
    });

    it("undo leaves rows another rule set", async () => {
      const fuel = await insertTransaction("VONS FUEL 05/12");
      const plain = await insertTransaction("VONS #2103");
      const long = await rules.addRule("VONS FUEL", groceries.id);
      const short = await rules.addRule("VONS", groceries.id);
      await rules.applyToExisting(long.id);
      await rules.applyToExisting(short.id);

      await rules.undoRule(short.id);

      expect((await categoryOf(fuel)).category_source).to.equal("rule");
      expect((await categoryOf(plain)).category_source).to.equal("bank");
    });
  });

  describe("the offer", () => {
    async function editByHand(id, category) {
      await dbManager.runAsync(
        `UPDATE transactions SET category = ?, category_source = 'user' WHERE id = ?`,
        [category, id],
      );
    }

    it("counts only rows the new rule would take, not ones a longer rule owns", async () => {
      const edited = await insertTransaction("VONS");
      await insertTransaction("VONS #2103 05/12");
      await insertTransaction("VONS FUEL 05/12");
      await rules.addRule("VONS FUEL", dining.id);
      await editByHand(edited, "Groceries");

      const offer = await rules.getOffer(edited);

      expect(offer.count).to.equal(1);
    });

    it("counts hand-set rows the rule would leave alone by the same match", async () => {
      const edited = await insertTransaction("VONS");
      await insertTransaction("VONS #2103", { source: "user" });
      await editByHand(edited, "Groceries");

      const offer = await rules.getOffer(edited);

      expect(offer.handSetCount).to.equal(1);
    });

    it("saveAndApply saves a contains rule and applies it to the variants", async () => {
      const variant = await insertTransaction("VONS #2103 05/12");

      const { rule, changed } = await rules.saveAndApply("VONS", groceries.id);

      expect(rule.match_type).to.equal("contains");
      expect(changed.map((r) => r.id)).to.deep.equal([variant]);
    });
  });

  describe("cost", () => {
    it("counts and applies a few thousand transactions against a handful of rules", async function () {
      this.timeout(30000);
      const names = ["VONS", "RALPHS", "SHELL", "NETFLIX", "COSTCO", "TARGET"];
      await dbManager.runAsync("BEGIN");
      for (let i = 0; i < 5000; i++) {
        await dbManager.runAsync(
          `INSERT INTO transactions (date, account_id, description, amount, category, original_category)
           VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -1, 'Merchandise', 'Merchandise')`,
          [`${names[i % names.length]} #${i} 05/12`],
        );
      }
      await dbManager.runAsync("COMMIT");
      for (const n of names.slice(1)) await rules.addRule(n, groceries.id);
      await rules.addRule("VONS FUEL", dining.id);

      const t0 = Date.now();
      const count = await rules.countMatches("VONS", groceries.id);
      await rules.addRule("VONS", groceries.id);
      const listed = await rules.listRulesWithCounts();
      const t1 = Date.now();
      let changed = 0;
      for (const r of await rules.listRules()) changed += (await rules.applyToExisting(r.id)).length;
      const t2 = Date.now();

      console.log(`      5000 rows, 7 rules: count+list ${t1 - t0} ms, apply all ${t2 - t1} ms`);
      expect(count).to.equal(Math.ceil(5000 / 6));
      expect(listed).to.have.length(7);
      expect(changed).to.equal(5000);
    });
  });
});
