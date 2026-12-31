const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Category rule routes (#538)", function () {
  let app;
  let dbManager;
  let container;
  let groceriesId;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-rules-routes"),
    );
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);

    app = express();
    app.use(express.json());
    app.use("/api", require("../dist/routes/categoryRules").default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  beforeEach(async function () {
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rules");
    await dbManager.runAsync(
      "INSERT OR IGNORE INTO categories (name) VALUES ('Groceries')",
    );
    const rows = await dbManager.allAsync(
      "SELECT id FROM categories WHERE name = 'Groceries'",
    );
    groceriesId = rows[0].id;
  });

  async function insertTransaction(
    category = "Uncategorized",
    source = "bank",
    description = "VONS #2103",
  ) {
    const rows = await dbManager.allAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category, original_category, category_source)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -42, ?, 'Uncategorized', ?)
       RETURNING id`,
      [description, category, source],
    );
    return rows[0].id;
  }

  async function row(id) {
    const rows = await dbManager.allAsync(
      "SELECT category, category_source FROM transactions WHERE id = ?",
      [id],
    );
    return rows[0];
  }

  // #2479: rules live on Categories now; the old address lands on its With rules chip.
  describe("GET /api/category-rules (#2479)", function () {
    it("redirects to Categories with the With rules chip", async function () {
      const response = await request(app).get("/api/category-rules");

      expect(response.status).to.equal(302);
      expect(response.headers.location).to.equal("/api/categories?show=with-rules");
    });

    it("keeps ?categoryId= working: Categories, searched to that category", async function () {
      const response = await request(app).get(`/api/category-rules?categoryId=${groceriesId}`);

      expect(response.status).to.equal(302);
      expect(response.headers.location).to.equal("/api/categories?show=with-rules&q=Groceries");
    });

    it("refuses a categoryId that isn't an id", async function () {
      await request(app).get("/api/category-rules?categoryId=abc").expect(400);
    });
  });

  describe("GET /api/category-rules/evidence (#2479)", function () {
    it("says what the pattern matches now and where Save would move charges from", async function () {
      await insertTransaction("Uncategorized", "bank", "VONS #2103");
      await insertTransaction("Groceries", "bank", "VONS #2104");

      const response = await request(app)
        .get("/api/category-rules/evidence")
        .query({ pattern: "vons", categoryId: groceriesId });

      expect(response.status).to.equal(200);
      expect(response.body.data.matches).to.equal(2);
      expect(response.body.data.html).to.equal(
        "Matches 2 charges now: VONS #2103 and VONS #2104, on Mar 15. Save moves 1 here: 1 from Uncategorized. 1 is already Groceries. New imports file here.",
      );
    });

    it("previews an edit under the rule's own id", async function () {
      await insertTransaction();
      const saved = await request(app).post("/api/category-rules").send({ pattern: "VONS", categoryId: groceriesId });

      const response = await request(app)
        .get("/api/category-rules/evidence")
        .query({ pattern: "VONS", categoryId: groceriesId, ruleId: saved.body.data.ruleId });

      expect(response.body.data.html).to.include("already Groceries, so nothing moves");
    });

    it("rejects a blank pattern and a missing category", async function () {
      await request(app).get("/api/category-rules/evidence").query({ pattern: " ", categoryId: groceriesId }).expect(400);
      await request(app).get("/api/category-rules/evidence").query({ pattern: "VONS" }).expect(400);
    });
  });

  describe("GET /api/category-rules/offer", function () {
    it("renders the offer bar for a hand edit", async function () {
      const edited = await insertTransaction("Groceries", "user");
      await insertTransaction();

      const response = await request(app).get(
        `/api/category-rules/offer?transactionId=${edited}`,
      );

      expect(response.status).to.equal(200);
      expect(response.type).to.equal("text/html");
      expect(response.text).to.include('data-testid="rule-offer-bar"');
      expect(response.text).to.include("Groceries counts toward Needs");
      expect(response.text).to.include(
        "1 other transaction will change, moving $42.00 from Wants to Needs.",
      );
    });

    it("renders nothing when there is nothing to offer", async function () {
      const edited = await insertTransaction("Uncategorized", "user");

      const response = await request(app).get(
        `/api/category-rules/offer?transactionId=${edited}`,
      );

      expect(response.status).to.equal(200);
      expect(response.text).to.equal("");
    });

    it("rejects a missing transaction id", async function () {
      const response = await request(app).get("/api/category-rules/offer");

      expect(response.status).to.equal(400);
    });
  });

  // #772: a rule already covers the description, so the bar offers to change it, not to add a second.
  describe("GET /api/category-rules/offer - change your rule (#772)", function () {
    before(async function () {
      await dbManager.runAsync("INSERT OR IGNORE INTO categories (name) VALUES ('Dining')");
    });

    it("renders the change bar with Update rule and the move count", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      await insertTransaction("Groceries", "rule", "VONS corner");
      const edited = await insertTransaction("Dining", "user");

      const response = await request(app).get(
        `/api/category-rules/offer?transactionId=${edited}`,
      );

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-testid="rule-offer-bar"');
      expect(response.text).to.include('Change your rule for “VONS” to Dining?');
      expect(response.text).to.include('data-testid="rule-offer-update"');
      expect(response.text).to.include(">Update rule</button>");
      expect(response.text).to.include(">Just this one</button>");
      expect(response.text).to.include('data-testid="rule-offer-once"');
      expect(response.text).to.not.include('data-testid="rule-offer-always"');
      expect(response.text).to.not.include('data-testid="rule-offer-pattern"');
      expect(response.text).to.include("Dining counts toward Wants");
      expect(response.text).to.include(
        "1 transaction will change, moving $42.00 from Needs to Wants.",
      );
      expect(response.text).to.include(`data-rule-id="${saved.body.data.ruleId}"`);
    });

    it("renders nothing when the rule already has the picked category", async function () {
      await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const edited = await insertTransaction("Groceries", "user");

      const response = await request(app).get(
        `/api/category-rules/offer?transactionId=${edited}`,
      );

      expect(response.text).to.equal("");
    });

    it("drops the count line when nothing else would change", async function () {
      await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const edited = await insertTransaction("Dining", "user");

      const response = await request(app).get(
        `/api/category-rules/offer?transactionId=${edited}`,
      );

      expect(response.text).to.include('Change your rule for “VONS” to Dining?');
      expect(response.text).to.not.include('data-testid="rule-offer-count"');
    });

    it("still offers nothing for an Uncategorized pick with a rule in place", async function () {
      await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const edited = await insertTransaction("Uncategorized", "user");

      const response = await request(app).get(
        `/api/category-rules/offer?transactionId=${edited}`,
      );

      expect(response.text).to.equal("");
    });
  });

  describe("GET /api/category-rules/preview (#767)", function () {
    it("returns the heading and live lines for the pattern in the field", async function () {
      const edited = await insertTransaction("Groceries", "user");
      await insertTransaction();
      await insertTransaction();

      const response = await request(app).get(
        `/api/category-rules/preview?transactionId=${edited}&pattern=${encodeURIComponent("VONS")}`,
      );

      expect(response.status).to.equal(200);
      expect(response.body.data.heading).to.equal(
        "Always categorize “VONS #2103” as Groceries?",
      );
      expect(response.body.data.html).to.include("2 other transactions will change");
      expect(response.body.data.coversEdited).to.equal(true);
    });

    it("says future when the pattern matches nothing else", async function () {
      const edited = await insertTransaction("Groceries", "user");

      const response = await request(app).get(
        `/api/category-rules/preview?transactionId=${edited}&pattern=VONS`,
      );

      expect(response.body.data.heading).to.equal(
        "Always categorize future “VONS #2103” as Groceries?",
      );
      expect(response.body.data.html).to.not.include("rule-offer-count");
    });

    it("flags a pattern that misses the row just edited", async function () {
      const edited = await insertTransaction("Groceries", "user");

      const response = await request(app).get(
        `/api/category-rules/preview?transactionId=${edited}&pattern=TARGET`,
      );

      expect(response.body.data.coversEdited).to.equal(false);
      expect(response.body.data.html).to.include("rule-offer-disabled-reason");
    });

    it("rejects a blank pattern", async function () {
      const edited = await insertTransaction("Groceries", "user");

      const response = await request(app).get(
        `/api/category-rules/preview?transactionId=${edited}&pattern=%20%20`,
      );

      expect(response.status).to.equal(400);
    });

    it("rejects a missing transaction id", async function () {
      const response = await request(app).get("/api/category-rules/preview?pattern=VONS");

      expect(response.status).to.equal(400);
    });
  });

  describe("POST /api/category-rules", function () {
    it("saves the rule, applies it and returns the notice", async function () {
      await insertTransaction("Groceries", "user");
      const other = await insertTransaction();

      const response = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS #2103", categoryId: groceriesId });

      expect(response.status).to.equal(201);
      expect(response.body.data.changed).to.equal(1);
      expect(response.body.data.noticeHtml).to.include("Rule saved. 1 changed.");
      expect(response.body.data.noticeHtml).to.include(
        `data-rule-id="${response.body.data.ruleId}"`,
      );
      const rows = await dbManager.allAsync(
        "SELECT category_source FROM transactions WHERE id = ?",
        [other],
      );
      expect(rows[0].category_source).to.equal("rule");
    });

    describe("budget line (#1185)", function () {
      const { getCurrentMonth: thisMonth } = require("../dist/utils/dateUtils");

      async function saveRule() {
        await insertTransaction("Groceries", "user");
        await insertTransaction();
        await insertTransaction();
        const response = await request(app)
          .post("/api/category-rules")
          .send({ pattern: "VONS #2103", categoryId: groceriesId });
        return response.body.data.noticeHtml;
      }

      beforeEach(async function () {
        await dbManager.runAsync("DELETE FROM forecasts");
        await dbManager.runAsync(
          "DELETE FROM categories WHERE name = 'Salary'",
        );
      });

      it("says the category has a budget and the changed rows count toward it", async function () {
        await container
          .get("categoryBudgetService")
          .setBudget(thisMonth(), { category: "Groceries", amount: 400 });

        const html = await saveRule();

        expect(html).to.include('data-testid="rule-notice-budget"');
        expect(html).to.include(
          "Groceries has a $400.00/mo budget. These 2 charges count toward it; none need review.",
        );
        expect(html).to.not.include("rule-notice-set-budget");
      });

      it("offers Set a budget when the category has none", async function () {
        const html = await saveRule();

        expect(html).to.include(
          "Groceries has no budget, so these 2 still need review.",
        );
        expect(html).to.include('data-testid="rule-notice-set-budget"');
        expect(html).to.include('data-action="rule-notice-set-budget"');
        expect(html).to.include('data-category="Groceries"');
        expect(html).to.include(`data-month="${thisMonth()}"`);
      });

      // #2479: Categories says the same line in its own Undo notice, so it comes as words too.
      it("returns the budget line as words with what Set a budget needs", async function () {
        await insertTransaction("Groceries", "user");
        await insertTransaction();
        await insertTransaction();
        const response = await request(app)
          .post("/api/category-rules")
          .send({ pattern: "VONS #2103", categoryId: groceriesId });

        expect(response.body.data.budget).to.deep.equal({
          sentence: "Groceries has no budget, so these 2 still need review.",
          canSet: true,
          category: "Groceries",
          month: thisMonth(),
        });
      });

      it("adds no line when the rule changed nothing", async function () {
        const response = await request(app)
          .post("/api/category-rules")
          .send({ pattern: "NO SUCH SHOP", categoryId: groceriesId });

        expect(response.body.data.noticeHtml).to.include("Rule saved.");
        expect(response.body.data.noticeHtml).to.not.include("rule-notice-budget");
        expect(response.body.data.budget).to.equal(null);
      });

      it("adds no line for an income category", async function () {
        let parent = await dbManager.allAsync(
          "SELECT id FROM categories WHERE name = 'Income' AND parent_id IS NULL",
        );
        if (parent.length === 0) {
          parent = await dbManager.allAsync(
            "INSERT INTO categories (name) VALUES ('Income') RETURNING id",
          );
        }
        const salary = await dbManager.allAsync(
          "INSERT INTO categories (name, parent_id) VALUES ('Salary', ?) RETURNING id",
          [parent[0].id],
        );
        await insertTransaction();

        const response = await request(app)
          .post("/api/category-rules")
          .send({ pattern: "VONS #2103", categoryId: salary[0].id });

        expect(response.body.data.noticeHtml).to.include("Rule saved. 1 changed.");
        expect(response.body.data.noticeHtml).to.not.include("rule-notice-budget");
      });
    });

    it("reports a duplicate rule as a conflict", async function () {
      await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS #2103", categoryId: groceriesId });

      const response = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "vons #2103", categoryId: groceriesId });

      expect(response.status).to.equal(409);
      expect(response.body.error.message).to.equal('A rule for "vons #2103" already exists');
    });

    it("rejects a missing category id", async function () {
      const response = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS #2103" });

      expect(response.status).to.equal(400);
    });
  });

  describe("POST /api/category-rules/:id/undo", function () {
    it("puts the rows back, removes the rule and returns the notice", async function () {
      const other = await insertTransaction();
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS #2103", categoryId: groceriesId });

      const response = await request(app).post(
        `/api/category-rules/${saved.body.data.ruleId}/undo`,
      );

      expect(response.status).to.equal(200);
      expect(response.body.data.restored).to.equal(1);
      expect(response.body.data.noticeHtml).to.include(
        "Rule undone. 1 back to Uncategorized.",
      );
      const rows = await dbManager.allAsync(
        "SELECT category FROM transactions WHERE id = ?",
        [other],
      );
      expect(rows[0].category).to.equal("Uncategorized");
      expect(await dbManager.allAsync("SELECT id FROM category_rules")).to.have.length(0);
    });

    it("reports an unknown rule as not found", async function () {
      const response = await request(app).post("/api/category-rules/99999/undo");

      expect(response.status).to.equal(404);
    });
  });
  describe("DELETE /api/category-rules/:id", function () {
    it("removes the rule at once, keeps its rows and says how many", async function () {
      const other = await insertTransaction();
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS #2103", categoryId: groceriesId });

      const response = await request(app).delete(`/api/category-rules/${saved.body.data.ruleId}`);

      expect(response.status).to.equal(200);
      expect(response.body.data.kept).to.equal(1);
      const rows = await dbManager.allAsync("SELECT category FROM transactions WHERE id = ?", [other]);
      expect(rows[0].category).to.equal("Groceries");
      expect(await dbManager.allAsync("SELECT id FROM category_rules")).to.have.length(0);
    });

    it("reports an unknown rule as not found", async function () {
      const response = await request(app).delete("/api/category-rules/99999");

      expect(response.status).to.equal(404);
    });
  });

  describe("POST /api/category-rules/restore", function () {
    it("recreates the rule without touching other rows", async function () {
      const other = await insertTransaction();

      const response = await request(app)
        .post("/api/category-rules/restore")
        .send({ pattern: "VONS #2103", categoryId: groceriesId });

      expect(response.status).to.equal(201);
      expect(await dbManager.allAsync("SELECT id FROM category_rules")).to.have.length(1);
      const rows = await dbManager.allAsync("SELECT category FROM transactions WHERE id = ?", [other]);
      expect(rows[0].category).to.equal("Uncategorized");
    });
  });

  // #770: change the category, the rows the rule set follow, and the undo brings both back.
  describe("PATCH /api/category-rules/:id", function () {
    let diningId;

    before(async function () {
      await dbManager.runAsync("INSERT OR IGNORE INTO categories (name) VALUES ('Dining')");
      diningId = (
        await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Dining'")
      )[0].id;
    });

    it("moves the rows the rule set and reports the previous definition for Undo", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const moved = await insertTransaction("Groceries", "rule", "VONS corner");
      const handSet = await insertTransaction("Groceries", "user", "VONS corner");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "move" });

      expect(response.status).to.equal(200);
      expect(response.body.data.moved).to.equal(1);
      expect(response.body.data.previous).to.deep.equal({
        pattern: "VONS",
        categoryId: groceriesId,
      });
      expect(await row(moved)).to.include({ category: "Dining", category_source: "rule" });
      // AC1: hand-set rows never move.
      expect(await row(handSet)).to.include({ category: "Groceries", category_source: "user" });
    });

    it("defaults to the move when the rows choice is absent (spec default: Change them)", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const moved = await insertTransaction("Groceries", "rule", "VONS corner");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId });

      expect(response.body.data.moved).to.equal(1);
      expect(await row(moved)).to.include({ category: "Dining" });
    });

    it("'keep' changes only future imports", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const kept = await insertTransaction("Groceries", "rule", "VONS corner");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "keep" });

      expect(response.body.data.moved).to.equal(0);
      expect(await row(kept)).to.include({ category: "Groceries" });
    });

    it("moves nothing when the pattern changed, whichever choice", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const kept = await insertTransaction("Groceries", "rule");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS #2103", categoryId: diningId, rows: "move" });

      expect(response.status).to.equal(200);
      expect(response.body.data.moved).to.equal(0);
      expect(await row(kept)).to.include({ category: "Groceries" });
    });

    it("rejects an unknown rows choice, an unknown rule, a missing category and a blank pattern", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });

      const badRows = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "sometimes" });
      expect(badRows.status).to.equal(400);

      const missingRule = await request(app)
        .patch("/api/category-rules/99999")
        .send({ pattern: "VONS", categoryId: diningId });
      expect(missingRule.status).to.equal(404);

      const missingCategory = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: 88888 });
      expect(missingCategory.status).to.equal(404);

      const noCategory = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS" });
      expect(noCategory.status).to.equal(400);

      const blank = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "  ", categoryId: diningId });
      expect(blank.status).to.equal(400);
    });

    it("reports a duplicate pattern as a conflict and leaves the rule and rows alone", async function () {
      await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS #2103", categoryId: diningId });
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const kept = await insertTransaction("Groceries", "rule");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "vons #2103", categoryId: diningId, rows: "move" });

      expect(response.status).to.equal(409);
      expect(await row(kept)).to.include({ category: "Groceries" });
    });

    // #772: the offer bar's Update rule is this route; the notice's Undo carries the
    // previous definition back so the undo restores the rule instead of deleting it.
    it("returns the Rule updated notice with the Undo snapshot (#772)", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      await insertTransaction("Groceries", "rule", "VONS corner");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "move" });

      expect(response.status).to.equal(200);
      expect(response.body.data.moved).to.equal(1);
      expect(response.body.data.noticeHtml).to.include('data-testid="rule-notice"');
      expect(response.body.data.noticeHtml).to.include("Rule updated. 1 changed.");
      expect(response.body.data.noticeHtml).to.include('data-action="rule-undo"');
      expect(response.body.data.noticeHtml).to.include(`data-rule-id="${saved.body.data.ruleId}"`);
      expect(response.body.data.noticeHtml).to.include('data-pattern="VONS"');
      expect(response.body.data.noticeHtml).to.include(`data-category-id="${groceriesId}"`);
    });

    it("says Rule updated with no count when nothing moved (#772)", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const kept = await insertTransaction("Groceries", "user");

      const response = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "move" });

      expect(response.body.data.moved).to.equal(0);
      expect(response.body.data.noticeHtml).to.include("Rule updated.");
      expect(response.body.data.noticeHtml).to.not.include("changed.");
      expect(await row(kept)).to.include({ category: "Groceries", category_source: "user" });
    });
  });

  describe("GET /api/category-rules/:id/move-count", function () {
    let diningId;

    before(async function () {
      await dbManager.runAsync("INSERT OR IGNORE INTO categories (name) VALUES ('Dining')");
      diningId = (
        await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Dining'")
      )[0].id;
    });

    it("answers 'Change N transactions from A to B' before the edit, matching the apply", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      await insertTransaction("Groceries", "rule", "VONS corner");
      await insertTransaction("Groceries", "rule", "VONS plaza");
      await insertTransaction("Groceries", "user", "VONS market");

      const before = await request(app).get(
        `/api/category-rules/${saved.body.data.ruleId}/move-count?pattern=VONS&categoryId=${diningId}`,
      );
      expect(before.status).to.equal(200);
      expect(before.body.data.count).to.equal(2);

      const applied = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "move" });
      // AC3: the counted rows are exactly the applied ones.
      expect(applied.body.data.moved).to.equal(before.body.data.count);
    });

    it("returns zero for a pattern-changing edit and rejects a missing categoryId", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      await insertTransaction("Groceries", "rule");

      const changed = await request(app).get(
        `/api/category-rules/${saved.body.data.ruleId}/move-count?pattern=VONS%20plaza&categoryId=${diningId}`,
      );
      expect(changed.body.data.count).to.equal(0);

      const missing = await request(app).get(
        `/api/category-rules/${saved.body.data.ruleId}/move-count?pattern=VONS`,
      );
      expect(missing.status).to.equal(400);
    });
  });

  describe("POST /api/category-rules/:id/undo with the previous rule (#770)", function () {
    let diningId;

    before(async function () {
      await dbManager.runAsync("INSERT OR IGNORE INTO categories (name) VALUES ('Dining')");
      diningId = (
        await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Dining'")
      )[0].id;
    });

    it("restores the rows to the bank's value and the rule to its previous category", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });
      const moved = await insertTransaction("Groceries", "rule", "VONS corner");
      const edited = await request(app)
        .patch(`/api/category-rules/${saved.body.data.ruleId}`)
        .send({ pattern: "VONS", categoryId: diningId, rows: "move" });

      const response = await request(app)
        .post(`/api/category-rules/${saved.body.data.ruleId}/undo`)
        .send(edited.body.data.previous);

      expect(response.status).to.equal(200);
      expect(response.body.data.restored).to.equal(1);
      // AC2: back to what the bank said, not the intermediate Groceries.
      expect(await row(moved)).to.include({ category: "Uncategorized", category_source: "bank" });
      const rules = await dbManager.allAsync("SELECT * FROM category_rules");
      expect(rules).to.have.length(1);
      expect(rules[0]).to.include({ pattern: "VONS", category_id: groceriesId });
    });

    it("rejects a partial snapshot", async function () {
      const saved = await request(app)
        .post("/api/category-rules")
        .send({ pattern: "VONS", categoryId: groceriesId });

      const response = await request(app)
        .post(`/api/category-rules/${saved.body.data.ruleId}/undo`)
        .send({ pattern: "VONS" });

      expect(response.status).to.equal(400);
      expect(await dbManager.allAsync("SELECT id FROM category_rules")).to.have.length(1);
    });
  });

});
