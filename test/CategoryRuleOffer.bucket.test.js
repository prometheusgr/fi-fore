const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");
const {
  renderRuleOfferBar,
  renderRuleOfferPreview,
} = require("../dist/views/components/RuleOffer");

describe("Rule offer shows which bucket the money lands in (#771)", () => {
  let dbManager;
  let services;
  let rules;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rule-offer-bucket"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    rules = services.categoryRuleService;
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  async function category(name, parentId = null) {
    await services.categoryService.createCategory(name, parentId, 0);
    const all = await services.categoryService.getAllCategories();
    return all.find((c) => c.name === name);
  }

  async function bucketId(name) {
    const rows = await dbManager.allAsync(
      "SELECT id FROM rule_categories WHERE name = ?",
      [name],
    );
    return rows[0].id;
  }

  async function mapTo(cat, bucket, assumed = 0) {
    await dbManager.runAsync("DELETE FROM category_rule_mappings WHERE category_id = ?", [cat.id]);
    await dbManager.runAsync(
      "INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (?, ?, ?)",
      [cat.id, await bucketId(bucket), assumed],
    );
  }

  async function insertTransaction({
    category: name = "Uncategorized",
    amount = -50,
    source = "bank",
    description = "VONS #2103",
    override = null,
  } = {}) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source, rule_category_override_id)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, ?, ?, ?, ?, ?)
       RETURNING id`,
      [description, amount, name, name, source, override],
    );
    return rows[0].id;
  }

  async function editByHand(name, options = {}) {
    const id = await insertTransaction(options);
    await services.transactionService.updateTransactionCategory(id, name);
    return id;
  }

  async function offerAfterEdit(name) {
    return rules.getOffer(await editByHand(name));
  }

  describe("the category's current bucket", () => {
    it("names the bucket the user chose", async () => {
      await mapTo(await category("Groceries"), "Needs");

      const offer = await offerAfterEdit("Groceries");

      expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: false });
    });

    it("marks a bucket fi-fore assumed", async () => {
      await mapTo(await category("Groceries"), "Needs", 1);

      const offer = await offerAfterEdit("Groceries");

      expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: true });
    });

    it("reads the nearest mapped ancestor for a category with no mapping of its own", async () => {
      const food = await category("Food");
      await category("Snacks", food.id);
      await mapTo(food, "Needs");

      const offer = await offerAfterEdit("Snacks");

      expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: false });
    });

    describe("assumed through ancestors (#910)", () => {
      async function childOf(parentBucketAssumed, grandchild = false) {
        const food = await category("Food");
        await mapTo(food, "Needs", parentBucketAssumed);
        const snacks = await category("Snacks", food.id);
        const leaf = grandchild ? await category("Chips", snacks.id) : snacks;
        return { food, leaf };
      }

      it("marks a bucket inherited from an assumed ancestor", async () => {
        const { leaf } = await childOf(1);

        const offer = await offerAfterEdit(leaf.name);

        expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: true });
      });

      it("marks a bucket inherited from an assumed grandparent", async () => {
        const { leaf } = await childOf(1, true);

        const offer = await offerAfterEdit(leaf.name);

        expect(offer.bucket.assumed).to.equal(true);
      });

      it("does not mark a bucket inherited from a confirmed ancestor", async () => {
        const { leaf } = await childOf(0);

        const offer = await offerAfterEdit(leaf.name);

        expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: false });
      });

      it("does not mark a confirmed own mapping under an assumed parent", async () => {
        const { leaf } = await childOf(1);
        await mapTo(leaf, "Wants", 0);

        const offer = await offerAfterEdit(leaf.name);

        expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Wants", assumed: false });
      });

      it("clears the marker for its children once the user confirms the ancestor", async () => {
        const { food, leaf } = await childOf(1);
        await services.budgetRuleService.bulkSetCategoryRuleMappings([
          { categoryId: food.id, ruleCategoryId: await bucketId("Needs") },
        ]);

        const offer = await offerAfterEdit(leaf.name);

        expect(offer.bucket.assumed).to.equal(false);
      });
    });

    it("has none for income", async () => {
      const income = await category("Income");
      await category("Paycheck", income.id);

      const offer = await offerAfterEdit("Paycheck");

      expect(offer.bucket).to.deep.equal({ kind: "income" });
    });

    it("falls back to Wants, assumed, as the ratio does for an unmapped spending category", async () => {
      await category("Hobbies");

      const offer = await offerAfterEdit("Hobbies");

      expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Wants", assumed: true });
    });
  });

  describe("spending that changes bucket", () => {
    let dining;

    beforeEach(async () => {
      await mapTo(await category("Groceries"), "Needs");
      dining = await category("Dining");
      await mapTo(dining, "Wants");
    });

    it("sums the other rows' outflow and names the bucket they leave", async () => {
      await insertTransaction({ category: "Dining", amount: -40 });
      await insertTransaction({ category: "Dining", amount: -64.5 });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.count).to.equal(2);
      expect(offer.bucketMove).to.deep.equal({ amount: 104.5, from: "Wants" });
    });

    it("counts Uncategorized rows as leaving the Wants fallback", async () => {
      await insertTransaction({ amount: -30 });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.bucketMove).to.deep.equal({ amount: 30, from: "Wants" });
    });

    it("leaves out rows already in the target bucket", async () => {
      await mapTo(await category("Market"), "Needs");
      await insertTransaction({ category: "Market", amount: -99 });
      await insertTransaction({ category: "Dining", amount: -10 });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.count).to.equal(2);
      expect(offer.bucketMove).to.deep.equal({ amount: 10, from: "Wants" });
    });

    it("has no origin when the rows leave several buckets", async () => {
      await mapTo(await category("Investing"), "Savings");
      await insertTransaction({ category: "Dining", amount: -10 });
      await insertTransaction({ category: "Investing", amount: -5 });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.bucketMove).to.deep.equal({ amount: 15, from: null });
    });

    it("is null when nothing changes bucket", async () => {
      await mapTo(await category("Market"), "Needs");
      await insertTransaction({ category: "Market", amount: -99 });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.count).to.equal(1);
      expect(offer.bucketMove).to.equal(null);
    });

    it("is dropped when a row's bucket was set on the row itself", async () => {
      await insertTransaction({ category: "Dining", amount: -40 });
      await insertTransaction({
        category: "Dining",
        amount: -20,
        override: await bucketId("Savings"),
      });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.bucketMove).to.equal(null);
    });

    it("is dropped when a moving row sits in an income category", async () => {
      const income = await category("Income");
      await category("Refunds", income.id);
      await insertTransaction({ category: "Refunds", amount: -20 });

      const offer = await offerAfterEdit("Groceries");

      expect(offer.bucketMove).to.equal(null);
    });

    it("is null for income, which has no bucket to move to", async () => {
      const income = await category("Income");
      await category("Paycheck", income.id);
      await insertTransaction({ category: "Dining", amount: -40 });

      const offer = await offerAfterEdit("Paycheck");

      expect(offer.bucketMove).to.equal(null);
    });

    it("previews the amount for the pattern as typed", async () => {
      const id = await editByHand("Groceries");
      await insertTransaction({ category: "Dining", amount: -40 });
      await insertTransaction({ category: "Dining", amount: -25, description: "VONS #9999" });

      const exact = await rules.previewOffer(id, "VONS #2103");
      const broad = await rules.previewOffer(id, "VONS");

      expect(exact.bucketMove.amount).to.equal(40);
      expect(broad.bucketMove.amount).to.equal(65);
    });

    it("sums the rows an edited rule would move (#772)", async () => {
      const rule = await rules.addRule("VONS", dining.id);
      await insertTransaction({ description: "VONS #1", amount: -40 });
      const edited = await insertTransaction({ description: "VONS #2", amount: -10 });
      await rules.applyToExisting(rule.id);
      await services.transactionService.updateTransactionCategory(edited, "Groceries");

      const offer = await rules.getOffer(edited);

      expect(offer.variant).to.equal("change");
      expect(offer.bucket).to.deep.equal({ kind: "bucket", name: "Needs", assumed: false });
      expect(offer.bucketMove).to.deep.equal({ amount: 40, from: "Wants" });
    });
  });

  describe("the bar", () => {
    const offer = (over) => ({
      variant: "new",
      transactionId: 1,
      description: "VONS",
      pattern: "VONS",
      categoryId: 2,
      categoryName: "Groceries",
      count: 41,
      handSetCount: 0,
      examples: [],
      coversEdited: true,
      bucket: { kind: "bucket", name: "Needs", assumed: false },
      bucketMove: { amount: 1204, from: "Wants" },
      ...over,
    });

    it("says what the category counts toward and what moves", () => {
      const html = renderRuleOfferBar(offer());

      expect(html).to.include("Groceries counts toward Needs");
      expect(html).to.include(
        "41 other transactions will change, moving $1,204.00 from Wants to Needs.",
      );
      expect(html).to.not.include("badge-assumed");
    });

    it("carries the assumed marker", () => {
      const html = renderRuleOfferBar(
        offer({ bucket: { kind: "bucket", name: "Needs", assumed: true } }),
      );

      expect(html).to.match(/counts toward Needs <span class="badge badge-assumed"[^>]*>assumed<\/span>/);
    });

    it("says income counts as income", () => {
      const html = renderRuleOfferBar(
        offer({ categoryName: "Paycheck", bucket: { kind: "income" }, bucketMove: null }),
      );

      expect(html).to.include("Paycheck counts as income");
      expect(html).to.not.include("moving");
    });

    it("keeps the phrase out of the live preview, which only the pattern changes", () => {
      const html = renderRuleOfferPreview(offer());

      expect(html).to.not.include("counts toward");
      expect(html).to.include("moving $1,204.00 from Wants to Needs.");
    });

    it("drops the amount when it is unknown but keeps the count", () => {
      const html = renderRuleOfferBar(offer({ bucketMove: null }));

      expect(html).to.include("41 other transactions will change.");
      expect(html).to.not.include("moving");
    });

    it("omits the origin when rows leave several buckets", () => {
      const html = renderRuleOfferBar(offer({ bucketMove: { amount: 15, from: null } }));

      expect(html).to.include("will change, moving $15.00 to Needs.");
    });

    it("says nothing about a bucket it could not find", () => {
      const html = renderRuleOfferBar(offer({ bucket: null, bucketMove: null }));

      expect(html).to.not.include("counts");
    });

    it("puts the phrase on the change-your-rule bar too (#772)", () => {
      const html = renderRuleOfferBar(offer({ variant: "change", ruleId: 3, count: 2 }));

      expect(html).to.include("Groceries counts toward Needs");
      expect(html).to.include(
        "2 transactions will change, moving $1,204.00 from Wants to Needs.",
      );
    });
  });
});
