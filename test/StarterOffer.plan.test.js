/**
 * Issue #933: StarterOfferService.plan() reads a household's categories and the starter changes
 * and returns the lines an offer would show. It writes nothing.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { STARTER_DEFAULTS_VERSION_KEY } = require("../dist/services/defaultCategoryBuckets");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { seedV1Household, snapshot, categoryId } = require("./helpers/starterV1Household");
const { V1_SPENDING } = require("./helpers/starterV1");

describe("StarterOfferService.plan() (#933)", () => {
  let db;
  let services;
  let plan;

  beforeEach(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("starter-offer-plan"));
    await db.waitUntilReady();
    services = createTestServices(db);
    plan = () => services.starterOfferService.plan();
  });

  afterEach(async () => {
    await db.close();
  });

  const lineFor = (offer, key) => offer.lines.find((line) => line.key === key);
  const kinds = (offer, kind) => offer.lines.filter((line) => line.kind === kind);
  const without = (...names) => V1_SPENDING.filter((name) => !names.includes(name));
  const addCategory = async (name, parentName = "Expense") =>
    db.runAsync(`INSERT INTO categories (name, parent_id) VALUES (?, ?)`, [name, await categoryId(db, parentName)]);

  describe("a household seeded flat (0.9.1)", () => {
    it("offers 2 renames, 17 moves and 7 additions, and skips Child/Dependent", async () => {
      await seedV1Household(db);

      const offer = await plan();

      expect(offer.version).to.equal(2);
      expect(kinds(offer, "rename")).to.have.length(2);
      expect(kinds(offer, "move")).to.have.length(17);
      expect(kinds(offer, "add")).to.have.length(7);
      expect(offer.skipped).to.deep.equal([{ name: "Child/Dependent", reason: "Childcare already exists" }]);
      expect(lineFor(offer, "home mortgage")).to.deep.include({
        kind: "rename", from: "Mortgages", to: "Home Mortgage", parent: "Home", createsParent: true,
      });
      expect(lineFor(offer, "medical care")).to.deep.include({
        kind: "rename", from: "Healthcare/Medical", to: "Medical Care", parent: "Medical", createsParent: true,
      });
      expect(lineFor(offer, "rent")).to.deep.include({ kind: "move", from: "Rent", to: "Rent", parent: "Home" });
      expect(lineFor(offer, "hoa")).to.deep.include({ kind: "add", from: null, parent: "Home", bucket: "Needs" });
    });

    it("keeps each rename and move on the bucket the category has", async () => {
      await seedV1Household(db);

      const offer = await plan();

      expect(lineFor(offer, "home mortgage").bucket).to.equal("Needs");
      expect(lineFor(offer, "home improvement").bucket).to.equal("Wants");
    });
  });

  describe("a household with imports only (every mapping assumed = 0)", () => {
    it("offers the same lines for the names it has, and none for names it does not", async () => {
      await seedV1Household(db, { mappings: "chosen", names: [...without("Hobbies"), "Pets", "Fees"] });

      const offer = await plan();

      expect(lineFor(offer, "rent")).to.include({ kind: "move", parent: "Home" });
      expect(lineFor(offer, "hobbies")).to.equal(undefined);
      expect(offer.lines.map((line) => line.key)).to.not.include.members(["pets", "fees"]);
      expect(lineFor(offer, "home mortgage").bucket).to.equal("Needs");
    });
  });

  describe("a household with no mappings at all", () => {
    it("still plans, with no bucket claimed for a rename", async () => {
      await seedV1Household(db, { mappings: "none" });

      const offer = await plan();

      expect(lineFor(offer, "home mortgage")).to.include({ kind: "rename" });
    });
  });

  describe("a household already on the tree", () => {
    it("returns an empty offer at the current version", async () => {
      expect(await plan()).to.deep.equal({ version: 2, lines: [], skipped: [], noticeCount: 0 });
    });

    it("returns an empty plan when there is no version row but the tree matches", async () => {
      await db.runAsync(`DELETE FROM user_preferences WHERE preference_key = ?`, [STARTER_DEFAULTS_VERSION_KEY]);

      const offer = await plan();

      expect(offer.lines).to.deep.equal([]);
      expect(offer.skipped).to.deep.equal([]);
      expect(offer.noticeCount).to.equal(0);
    });

    it("gives no notice for additions alone, even when a deleted leaf could be offered again", async () => {
      await db.runAsync(`DELETE FROM user_preferences WHERE preference_key = ?`, [STARTER_DEFAULTS_VERSION_KEY]);
      await db.runAsync(`DELETE FROM categories WHERE name = 'HOA'`);

      const offer = await plan();

      expect(offer.lines.map((line) => line.key)).to.deep.equal(["hoa"]);
      expect(offer.noticeCount).to.equal(0);
    });
  });

  describe("the notice count", () => {
    it("equals the number of lines when a rename or move is left", async () => {
      await seedV1Household(db);

      const offer = await plan();

      expect(offer.noticeCount).to.equal(offer.lines.length);
      expect(offer.noticeCount).to.equal(26);
    });
  });

  describe("a household that arranged part of the tree itself", () => {
    it("offers no move for a source it already placed, and none for one it renamed", async () => {
      await seedV1Household(db, { names: without("Rent", "Mortgages") });
      await addCategory("Home");
      await addCategory("Rent", "Home");
      await addCategory("House Payment");

      const offer = await plan();

      expect(lineFor(offer, "rent")).to.equal(undefined);
      expect(lineFor(offer, "home mortgage")).to.equal(undefined);
      expect(offer.lines.map((line) => line.from)).to.not.include("House Payment");
      expect(offer.skipped.map((skip) => skip.name)).to.not.include.members(["Rent", "Mortgages", "House Payment"]);
    });

    it("uses its own Home as the parent without creating one", async () => {
      await seedV1Household(db, { names: without("Mortgages") });
      await addCategory("Home");

      const offer = await plan();

      expect(lineFor(offer, "home improvement")).to.include({ parent: "Home", createsParent: false });
    });
  });

  describe("a user's own Food", () => {
    it("is the parent, spelled as the household spells it, and is not offered a change", async () => {
      await seedV1Household(db);
      await addCategory("food");

      const offer = await plan();

      expect(lineFor(offer, "groceries")).to.include({ kind: "move", parent: "food", createsParent: false });
      expect(lineFor(offer, "meal delivery")).to.include({ kind: "add", parent: "food", createsParent: false });
      expect(offer.lines.map((line) => line.key)).to.not.include("food");
    });
  });

  describe("Entertainment deleted by the household", () => {
    it("skips what belongs under it and never recreates it", async () => {
      await seedV1Household(db, { names: without("Entertainment") });

      const offer = await plan();

      expect(lineFor(offer, "hobbies")).to.equal(undefined);
      expect(lineFor(offer, "media")).to.equal(undefined);
      expect(offer.skipped).to.deep.include({ name: "Hobbies", reason: "Entertainment was removed" });
      expect(offer.skipped).to.deep.include({ name: "Media", reason: "Entertainment was removed" });
      expect(offer.lines.map((line) => line.key)).to.not.include("entertainment");
    });
  });

  describe("Child/Dependent beside Childcare", () => {
    it("keeps both: Child/Dependent is not offered, Childcare moves to Family", async () => {
      await seedV1Household(db, { names: ["Child/Dependent", "Childcare", "Education", "Entertainment"] });

      const offer = await plan();

      expect(offer.skipped).to.deep.equal([{ name: "Child/Dependent", reason: "Childcare already exists" }]);
      expect(lineFor(offer, "childcare")).to.include({ kind: "move", from: "Childcare", parent: "Family" });
      expect(offer.lines.map((line) => line.from)).to.not.include("Child/Dependent");
    });

    it("renames Child/Dependent to Childcare when Childcare is not there", async () => {
      await seedV1Household(db, { names: ["Child/Dependent"] });

      const offer = await plan();

      expect(offer.lines.filter((line) => line.key === "childcare")).to.have.length(1);
      expect(lineFor(offer, "childcare")).to.include({ kind: "rename", from: "Child/Dependent", parent: "Family" });
    });
  });

  describe("a target that exists", () => {
    it("is not offered again, ignoring case and spaces", async () => {
      await seedV1Household(db);
      await addCategory(" HOME MORTGAGE  ");

      const offer = await plan();

      expect(lineFor(offer, "home mortgage")).to.equal(undefined);
      expect(offer.skipped).to.deep.include({ name: "Mortgages", reason: "HOME MORTGAGE already exists" });
    });
  });

  describe("a parent the household nested the other way", () => {
    it("does not move a category under its own descendant", async () => {
      await seedV1Household(db, { names: without("Mortgages") });
      await addCategory("Home", "Rent");

      const offer = await plan();

      expect(lineFor(offer, "rent")).to.equal(undefined);
      expect(offer.skipped).to.deep.include({ name: "Rent", reason: "Rent already contains Home" });
    });
  });

  describe("what follows a rename", () => {
    it("counts transactions, forecasts, rules and notes by the name rename matches", async () => {
      await seedV1Household(db);
      for (const name of ["Mortgages", " mortgages", "MORTGAGES", "Rent"]) {
        await db.runAsync(
          `INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', -10, ?)`,
          [name],
        );
      }
      await db.runAsync(`INSERT INTO forecasts (category, amount, frequency) VALUES ('Mortgages', 100, 'monthly')`);
      await db.runAsync(`INSERT INTO forecasts (category, amount, frequency) VALUES ('mortgages', 100, 'monthly')`);
      await db.runAsync(`INSERT INTO category_rules (pattern, category_id) VALUES ('bank', ?)`, [await categoryId(db, "Mortgages")]);
      await db.runAsync(`INSERT INTO category_reconciliation_notes (month, category, notes) VALUES ('2026-01', 'Mortgages', 'n')`);

      const offer = await plan();

      expect(lineFor(offer, "home mortgage").follows).to.deep.equal({ transactions: 3, forecasts: 2, rules: 1, notes: 1 });
      expect(lineFor(offer, "rent").follows).to.deep.equal({ transactions: 0, forecasts: 0, rules: 0, notes: 0 });
    });
  });

  describe("a parent with a category budget", () => {
    it("names the parent on the lines it will now cover", async () => {
      await seedV1Household(db);
      await db.runAsync(`INSERT INTO forecasts (category, amount, frequency, forecast_type) VALUES ('Entertainment', 50, 'monthly', 'category')`);
      await db.runAsync(`INSERT INTO forecasts (category, amount, frequency, forecast_type) VALUES ('Family', 50, 'monthly', 'transaction')`);

      const offer = await plan();

      expect(lineFor(offer, "hobbies").coveredByBudgetOf).to.equal("Entertainment");
      expect(lineFor(offer, "media").coveredByBudgetOf).to.equal("Entertainment");
      expect(lineFor(offer, "education").coveredByBudgetOf).to.equal(null);
    });
  });

  describe("safety test 1: the plan writes nothing", () => {
    it("leaves every table it reads as it found it", async () => {
      await seedV1Household(db);
      await db.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'x', -10, 'Mortgages')`,
      );
      await db.runAsync(`INSERT INTO forecasts (category, amount, frequency) VALUES ('Mortgages', 100, 'monthly')`);
      await db.runAsync(`INSERT INTO category_rules (pattern, category_id) VALUES ('bank', ?)`, [await categoryId(db, "Mortgages")]);
      await db.runAsync(`INSERT INTO category_reconciliation_notes (month, category, notes) VALUES ('2026-01', 'Mortgages', 'n')`);
      const before = await snapshot(db);

      const offer = await plan();

      expect(offer.lines).to.not.be.empty;
      expect(await snapshot(db)).to.deep.equal(before);
    });
  });
});
