/**
 * Issue #934: StarterOfferService.apply() makes the checked starter changes in one transaction, and
 * keep() records the version. Safety rules 2 to 6, 11 to 15 of docs/EXISTING_HOUSEHOLD_STARTER_OFFER.md.
 */
const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { EFFECTIVE_BUCKET_CTES } = require("../dist/repositories/effectiveBucketSql");
const { BudgetRuleRepository } = require("../dist/repositories/BudgetRuleRepository");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { seedV1Household, snapshot, categoryId } = require("./helpers/starterV1Household");

describe("StarterOfferService.apply() and keep() (#934)", () => {
  let db;
  let services;

  beforeEach(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("starter-offer-apply"));
    await db.waitUntilReady();
    services = createTestServices(db);
  });

  afterEach(async () => {
    await db.close();
  });

  const apply = (...keys) => services.starterOfferService.apply(keys);
  const allKeys = async () => (await services.starterOfferService.plan()).lines.map((line) => line.key);
  const version = async () =>
    (await db.getAsync(`SELECT preference_value AS v FROM user_preferences WHERE preference_key = 'starter_defaults_version'`))?.v ?? null;
  const row = (name) => db.getAsync(`SELECT id, name, parent_id, sort_order FROM categories WHERE name = ?`, [name]);
  const insertTransaction = (category, amount = -10, date = "2025-06-10") =>
    db.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category, original_category, pre_rule_category, category_source)
       VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', ?, ?, ?, ?, 'bank')`,
      [date, amount, category, category, category],
    );

  describe("a rename", () => {
    it("keeps the category id and carries transactions, forecasts, pre-rule names and notes by name", async () => {
      await seedV1Household(db);
      const before = await row("Mortgages");
      await insertTransaction("Mortgages", -1200);
      await db.runAsync(
        `INSERT INTO forecasts (category, amount, frequency, target_month, account_type) VALUES ('Mortgages', -1200, 'monthly', '2025-01', 'cash')`,
      );
      await db.runAsync(`INSERT INTO category_reconciliation_notes (month, category, notes) VALUES ('2025-06', 'Mortgages', 'escrow')`);

      const result = await apply("home mortgage");

      expect(result.applied.map((line) => line.key)).to.deep.equal(["home mortgage"]);
      const after = await row("Home Mortgage");
      expect(Number(after.id)).to.equal(Number(before.id));
      expect(await row("Mortgages")).to.equal(null);
      expect(Number(after.parent_id)).to.equal(Number((await row("Home")).id));
      const moved = await db.getAsync(`SELECT category, original_category, pre_rule_category FROM transactions`);
      expect(moved).to.deep.include({ category: "Home Mortgage", original_category: "Mortgages", pre_rule_category: "Home Mortgage" });
      expect((await db.getAsync(`SELECT category FROM forecasts`)).category).to.equal("Home Mortgage");
      expect((await db.getAsync(`SELECT category FROM category_reconciliation_notes`)).category).to.equal("Home Mortgage");
    });

    it("leaves rules alone: the rule still points at the same category id", async () => {
      await seedV1Household(db);
      const id = await categoryId(db, "Mortgages");
      await db.runAsync(`INSERT INTO category_rules (pattern, category_id) VALUES ('bank loan', ?)`, [id]);
      const rules = await db.allAsync(`SELECT * FROM category_rules`);

      await apply("home mortgage");

      expect(await db.allAsync(`SELECT * FROM category_rules`)).to.deep.equal(rules);
      expect((await db.getAsync(`SELECT name FROM categories WHERE id = ?`, [id])).name).to.equal("Home Mortgage");
    });
  });

  describe("a top-level addition", () => {
    it("adds Services directly under Expense, with no parent created", async () => {
      await seedV1Household(db);

      const result = await apply("services");

      expect(result.applied.map((line) => line.key)).to.deep.equal(["services"]);
      expect(result.applied[0]).to.deep.include({ parent: null, createsParent: false });
      const created = await row("Services");
      expect(Number(created.parent_id)).to.equal(Number((await row("Expense")).id));
    });
  });

  describe("only what was checked", () => {
    it("changes just the posted line, and creates the parent it needs", async () => {
      await seedV1Household(db);

      const result = await apply("rent");

      expect(result.applied.map((line) => line.key)).to.deep.equal(["rent"]);
      expect(Number((await row("Rent")).parent_id)).to.equal(Number((await row("Home")).id));
      expect(Number((await row("Groceries")).parent_id)).to.equal(Number((await row("Expense")).id));
      expect(await row("Food")).to.equal(null);
      expect(await row("Mortgages")).to.not.equal(null);
      expect(await row("HOA")).to.equal(null);
    });

    it("with no keys writes only the version", async () => {
      await seedV1Household(db);
      const before = await snapshot(db);

      const result = await apply();

      expect(result.applied).to.deep.equal([]);
      const after = await snapshot(db);
      expect(after.user_preferences).to.have.length(before.user_preferences.length + 1);
      expect(after.categories).to.deep.equal(before.categories);
      expect(after.category_rule_mappings).to.deep.equal(before.category_rule_mappings);
      expect(await version()).to.equal("2");
    });

    it("ignores a key the fresh plan does not hold, and reports it", async () => {
      await seedV1Household(db);
      const before = await snapshot(db);

      const result = await apply("rent", "drop table categories", "child/dependent");

      expect(result.applied.map((line) => line.key)).to.deep.equal(["rent"]);
      expect(result.unknown).to.deep.equal(["drop table categories", "child/dependent"]);
      expect(result.skipped).to.deep.equal([{ name: "Child/Dependent", reason: "Childcare already exists" }]);
      expect((await snapshot(db)).transactions).to.deep.equal(before.transactions);
      expect(await row("Child/Dependent")).to.not.equal(null);
    });
  });

  describe("a move", () => {
    it("changes only parent_id: no transaction, forecast or note row is written", async () => {
      await seedV1Household(db);
      await insertTransaction("Rent", -900);
      await db.runAsync(`INSERT INTO forecasts (category, amount, frequency, target_month, account_type) VALUES ('Rent', -900, 'monthly', '2025-01', 'cash')`);
      const before = await snapshot(db);
      const rent = await row("Rent");

      await apply("rent");

      expect(await row("Rent")).to.deep.include({ id: rent.id, name: "Rent", sort_order: rent.sort_order });
      const after = await snapshot(db);
      expect(after.transactions).to.deep.equal(before.transactions);
      expect(after.forecasts).to.deep.equal(before.forecasts);
      expect(after.category_reconciliation_notes).to.deep.equal(before.category_reconciliation_notes);
    });

    it("uses a household's own category named like the parent, without editing it", async () => {
      await seedV1Household(db);
      await db.runAsync(`INSERT INTO categories (name, parent_id) VALUES ('food', ?)`, [await categoryId(db, "Travel")]);
      const food = await db.getAsync(`SELECT * FROM categories WHERE name = 'food'`);

      await apply("groceries");

      expect(Number((await row("Groceries")).parent_id)).to.equal(Number(food.id));
      expect(await db.getAsync(`SELECT * FROM categories WHERE id = ?`, [food.id])).to.deep.equal(food);
      expect((await db.getAsync(`SELECT COUNT(*) AS n FROM categories WHERE LOWER(name) = 'food'`)).n).to.equal(1);
    });
  });

  describe("never deletes, never recreates", () => {
    it("keeps every pre-existing category id and every table's row count", async () => {
      await seedV1Household(db);
      await insertTransaction("Mortgages");
      const ids = (await db.allAsync(`SELECT id FROM categories`)).map((r) => r.id);
      const before = await snapshot(db);

      await apply(...(await allKeys()));

      const surviving = (await db.allAsync(`SELECT id FROM categories`)).map((r) => r.id);
      expect(surviving).to.include.members(ids);
      const after = await snapshot(db);
      for (const table of ["transactions", "forecasts", "category_rules", "category_reconciliation_notes"]) {
        expect(after[table], table).to.have.length(before[table].length);
      }
    });

    it("has no DELETE FROM categories in the code that applies", () => {
      for (const file of ["services/StarterOfferService.js", "repositories/StarterOfferRepository.js"]) {
        expect(fs.readFileSync(path.join(__dirname, "../dist", file), "utf8")).to.not.match(/DELETE\s+FROM\s+categories/i);
      }
    });
  });

  describe("buckets", () => {
    const mappings = () => db.allAsync(`SELECT category_id, rule_category_id, assumed FROM category_rule_mappings ORDER BY category_id`);
    const mappingOf = (name) =>
      db.getAsync(
        `SELECT crm.assumed, rc.name AS bucket FROM category_rule_mappings crm
         JOIN rule_categories rc ON rc.id = crm.rule_category_id JOIN categories c ON c.id = crm.category_id WHERE c.name = ?`,
        [name],
      );

    for (const kind of ["assumed", "chosen"]) {
      it(`leaves every existing mapping as it was (${kind}): none flips to chosen, none changes bucket`, async () => {
        await seedV1Household(db, { mappings: kind });
        const before = await mappings();

        await apply(...(await allKeys()));

        const after = await mappings();
        for (const mapping of before) expect(after).to.deep.include(mapping);
      });
    }

    it("gives an addition the starter bucket, assumed", async () => {
      await seedV1Household(db);

      await apply("hoa", "meal delivery");

      expect(await mappingOf("HOA")).to.deep.include({ bucket: "Needs", assumed: 1 });
      expect(await mappingOf("Meal Delivery")).to.deep.include({ bucket: "Wants", assumed: 1 });
    });

    it("leaves an addition unassigned when the active rule has no such bucket", async () => {
      await seedV1Household(db);
      await db.runAsync(`DELETE FROM category_rule_mappings`);
      await db.runAsync(
        `DELETE FROM rule_categories WHERE name = 'Needs' AND budget_rule_id IN (SELECT id FROM budget_rules WHERE is_active = true)`,
      );

      await apply("hoa");

      expect(await row("HOA")).to.not.equal(null);
      expect(await mappingOf("HOA")).to.equal(null);
    });

    it("gives a new parent a bucket when all its children agree, and none when they differ", async () => {
      await seedV1Household(db);

      await apply("medical care", "prescriptions", "home mortgage", "home improvement");

      expect(await mappingOf("Medical")).to.deep.include({ bucket: "Needs", assumed: 1 });
      expect(await mappingOf("Home")).to.equal(null);
    });

    it("gives a new parent no bucket when a child has none of its own", async () => {
      await seedV1Household(db, { mappings: "none" });

      await apply("home mortgage", "rent");

      expect(await mappingOf("Home")).to.equal(null);
    });
  });

  describe("the version", () => {
    it("keep writes the current version and stops the offer, changing nothing else", async () => {
      await seedV1Household(db);
      const before = await snapshot(db);

      await services.starterOfferService.keep();

      expect(await version()).to.equal("2");
      expect((await services.starterOfferService.plan()).lines).to.deep.equal([]);
      const after = await snapshot(db);
      expect(after.categories).to.deep.equal(before.categories);
      expect(after.category_rule_mappings).to.deep.equal(before.category_rule_mappings);
    });

    it("apply writes it even when lines are left unchecked", async () => {
      await seedV1Household(db);

      await apply("rent");

      expect(await version()).to.equal("2");
      expect((await services.starterOfferService.plan()).lines).to.deep.equal([]);
    });
  });

  describe("applying twice", () => {
    it("changes nothing the second time", async () => {
      await seedV1Household(db);
      const keys = await allKeys();
      await apply(...keys);
      const once = await snapshot(db);

      const again = await apply(...keys);

      expect(again.applied).to.deep.equal([]);
      expect(again.unknown).to.have.members(keys);
      expect(await snapshot(db)).to.deep.equal(once);
    });
  });

  describe("a failure", () => {
    const failOnWrite = (matches, nth) => {
      const run = db.runAsync.bind(db);
      const all = db.allAsync.bind(db);
      let seen = 0;
      const guard = (sql) => {
        if (matches.test(sql) && ++seen === nth) throw new Error("injected failure");
      };
      db.runAsync = async (sql, params) => (guard(sql), run(sql, params));
      db.allAsync = async (sql, params) => (guard(sql), all(sql, params));
    };

    for (const nth of [1, 3, 9]) {
      it(`on write ${nth} leaves the database identical, version row included`, async () => {
        await seedV1Household(db);
        await insertTransaction("Mortgages");
        const before = await snapshot(db);
        const keys = await allKeys();
        failOnWrite(/^\s*(INSERT|UPDATE|DELETE)/i, nth);

        let thrown;
        try {
          await apply(...keys);
        } catch (err) {
          thrown = err;
        }

        expect(thrown?.message).to.equal("injected failure");
        expect(await snapshot(db)).to.deep.equal(before);
        expect(await version()).to.equal(null);
      });
    }

    it("on the version write itself rolls back everything before it", async () => {
      await seedV1Household(db);
      const before = await snapshot(db);
      const keys = await allKeys();
      failOnWrite(/user_preferences/i, 1);

      let thrown;
      try {
        await apply(...keys);
      } catch (err) {
        thrown = err;
      }

      expect(thrown?.message).to.equal("injected failure");
      expect(await snapshot(db)).to.deep.equal(before);
    });
  });

  describe("the bucket cache and the ratio", () => {
    const month = "2025-06";
    const liveBuckets = async () =>
      Object.fromEntries(
        (
          await db.allAsync(
            `WITH RECURSIVE ${EFFECTIVE_BUCKET_CTES} SELECT original_category_id AS id, mapped_rule_id AS bucket FROM effective_mappings`,
          )
        ).map((r) => [Number(r.id), Number(r.bucket)]),
      );
    const cachedBuckets = async () =>
      Object.fromEntries(
        (await db.allAsync(`SELECT original_category_id AS id, mapped_rule_category_id AS bucket FROM effective_category_mappings`)).map(
          (r) => [Number(r.id), Number(r.bucket)],
        ),
      );
    const amounts = async () => {
      const result = await new BudgetRuleRepository(db).getMonthlyRuleBreakdown(month, undefined, "actual");
      return Object.fromEntries(result.rule_categories.map((c) => [c.rule_category_name, c.actual_amount]));
    };

    it("leaves Needs, Wants and Savings equal, and the cache equal to the live bucket of every category", async () => {
      await seedV1Household(db);
      await db.runAsync(`INSERT INTO categories (name, parent_id) VALUES ('Rent Deposit', ?)`, [await categoryId(db, "Rent")]);
      const spend = {
        Mortgages: 1200, Rent: 900, "Rent Deposit": 50, Groceries: 300, Restaurants: 80,
        Hobbies: 40, "Healthcare/Medical": 60, Investments: 200, Misc: 5,
      };
      for (const [category, amount] of Object.entries(spend)) await insertTransaction(category, -amount, `${month}-10`);
      const before = await amounts();
      expect(before.Needs).to.be.greaterThan(0);

      await apply(...(await allKeys()));

      expect(await amounts()).to.deep.equal(before);
      expect(await cachedBuckets()).to.deep.equal(await liveBuckets());
      expect(Object.keys(await cachedBuckets()).length).to.be.greaterThan(25);
    });

    it("clears the category path cache after the commit", async () => {
      await seedV1Household(db);
      const before = await services.categoryService.getCategoryPath("Rent");

      await apply("rent");

      const after = await services.categoryService.getCategoryPath("Rent");
      expect(after).to.not.equal(before);
      expect(after).to.contain("Home");
    });
  });
});
