const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const transactionRoutes = require("../dist/routes/transactions").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #2774: bulk set category and bucket routes. */
describe("Bulk category and bucket routes (#2774)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;
  let budgetRuleService;

  const addTransaction = async (description, category = "Home") => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category, category_source) VALUES ('2026-03-05', ?, -50, ?, 'bank') RETURNING id",
      [description, category],
    );
    return row.id;
  };

  before(async () => {
    dbPath = getTestDatabasePath("txn-bulk-routes");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    budgetRuleService = container.get("budgetRuleService");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", transactionRoutes);
    app.use(errorHandler);
  });

  after(async () => {
    await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows lock
    }
  });

  describe("POST /api/transactions/bulk/category", () => {
    it("sets category on selected transactions and supports undo", async () => {
      const ids = [await addTransaction("Lumber", "Home"), await addTransaction("Paint", "Auto")];
      const set = await request(app).post("/api/transactions/bulk/category").send({ ids, category: "Groceries" });
      expect(set.status).to.equal(200);
      expect(set.body.data.changed).to.equal(2);

      const restore = await request(app).post("/api/transactions/bulk/category/restore").send({ previous: set.body.data.previous });
      expect(restore.status).to.equal(200);

      const [row] = await dbManager.allAsync("SELECT category FROM transactions WHERE id = ?", [ids[0]]);
      expect(row.category).to.equal("Home");
    });

    it("rejects empty category", async () => {
      const id = await addTransaction("Lumber");
      const res = await request(app).post("/api/transactions/bulk/category").send({ ids: [id], category: "  " });
      expect(res.status).to.equal(400);
    });

    it("rejects empty ids", async () => {
      const res = await request(app).post("/api/transactions/bulk/category").send({ ids: [], category: "Groceries" });
      expect(res.status).to.equal(400);
    });
  });

  describe("POST /api/transactions/bulk/bucket", () => {
    let ruleCategoryId;

    before(async () => {
      await budgetRuleService.createBudgetRule("50-30-20", "Split", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ]);
      const rule = await budgetRuleService.getActiveBudgetRule();
      ruleCategoryId = rule.categories.find((c) => c.name === "Wants").id;
    });

    it("sets bucket override on selected transactions and supports undo", async () => {
      const ids = [await addTransaction("Cable"), await addTransaction("Streaming")];
      const set = await request(app).post("/api/transactions/bulk/bucket").send({ ids, ruleCategoryId });
      expect(set.status).to.equal(200);
      expect(set.body.data.changed).to.equal(2);

      const restore = await request(app).post("/api/transactions/bulk/bucket/restore").send({ previous: set.body.data.previous });
      expect(restore.status).to.equal(200);

      const [row] = await dbManager.allAsync("SELECT rule_category_override_id FROM transactions WHERE id = ?", [ids[0]]);
      expect(row.rule_category_override_id).to.be.null;
    });

    it("clears bucket override when null", async () => {
      const id = await addTransaction("Cable");
      await budgetRuleService.setTransactionRuleCategoryOverride(id, ruleCategoryId);
      const res = await request(app).post("/api/transactions/bulk/bucket").send({ ids: [id], ruleCategoryId: null });
      expect(res.status).to.equal(200);
      expect(res.body.data.changed).to.equal(1);
    });
  });
});
