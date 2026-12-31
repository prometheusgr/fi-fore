/**
 * #1093: the Days budget modal's routes resolve the request's household and
 * set, edit and remove a category budget there.
 */
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const MONTH = "2025-04";

describe("Category budget routes (#1093)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;
  let app;

  const forecasts = (db) => db.allAsync("SELECT * FROM forecasts WHERE forecast_type = 'category'");

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("category-budget-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("category-budget-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    const household = ServiceContainer.forDatabase(householdDb);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = household;
      next();
    });
    app.use("/api", require("../dist/routes/categoryBudget").default);
  });

  beforeEach(async () => {
    for (const db of [desktopDb, householdDb]) {
      await db.runAsync("DELETE FROM transactions WHERE id > 0");
      await db.runAsync("DELETE FROM forecasts WHERE id > 0");
    }
    await householdDb.runAsync("DELETE FROM categories WHERE id > 0");
    await householdDb.runAsync(
      "INSERT INTO categories (id, name, parent_id) VALUES (3, 'Expenses', NULL), (5, 'Groceries', 3)",
    );
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("renders the set modal seeded from this month's spending", async () => {
    await householdDb.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (1, '${MONTH}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Market', -80, 'Groceries')`,
    );

    const res = await request(app)
      .get("/api/category-budget/form")
      .query({ month: MONTH, category: "Groceries" })
      .expect(200);

    expect(res.text).to.include('data-testid="category-budget-modal"');
    expect(res.text).to.include('value="80.00"');
    expect(res.text).to.include("Set a budget for Groceries");
  });

  it("renders the edit modal pre-filled from the budget", async () => {
    await householdDb.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type, notes) VALUES (7, 'Groceries', -600, 'monthly', '2025-01', 'category', 'Family')`,
    );

    const res = await request(app)
      .get("/api/category-budget/form")
      .query({ month: MONTH, category: "Groceries", forecast_id: 7 })
      .expect(200);

    expect(res.text).to.include('data-forecast-id="7"');
    expect(res.text).to.include('value="600.00"');
    expect(res.text).to.include('value="Family"');
    expect(res.text).to.include("Starts January 2025");
  });

  describe("beside other budgets (#2556)", () => {
    beforeEach(async () => {
      await householdDb.runAsync("DELETE FROM categories WHERE id > 0");
      await householdDb.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (3, 'Expenses', NULL), (4, 'Food', 3), (5, 'Groceries', 4), (6, 'Dining', 4)",
      );
      await householdDb.runAsync(
        `INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type) VALUES
         (7, 'Food', -400, 'monthly', '2025-01', 'category'), (8, 'Groceries', -600, 'monthly', '2025-01', 'category')`,
      );
    });

    it("renders the parent's edit modal saying what its own budget covers", async () => {
      const res = await request(app)
        .get("/api/category-budget/form")
        .query({ month: MONTH, category: "Food", forecast_id: 7 })
        .expect(200);

      expect(res.text).to.include('data-testid="category-budget-covers"');
      expect(res.text).to.include("Dining and Food itself");
    });

    it("renders a subcategory's set modal with the parent choice", async () => {
      const res = await request(app)
        .get("/api/category-budget/form")
        .query({ month: MONTH, category: "Dining" })
        .expect(200);

      expect(res.text).to.include('data-testid="category-budget-parent"');
    });

    it("lowers the parent's own budget when the request asks", async () => {
      await request(app)
        .post("/api/category-budget")
        .send({ month: MONTH, category: "Dining", amount: "150", frequency: "monthly", parent_budget: "lower" })
        .expect(201);

      const food = await householdDb.allAsync("SELECT amount, target_month FROM forecasts WHERE category = 'Food' ORDER BY target_month");
      expect(food).to.deep.equal([
        { amount: -400, target_month: "2025-01" },
        { amount: -250, target_month: MONTH },
      ]);
    });
    describe("removing a subcategory budget (#2563)", () => {
      beforeEach(async () => {
        await request(app)
          .post("/api/category-budget")
          .send({ month: MONTH, category: "Dining", amount: "150", frequency: "monthly", parent_budget: "lower" })
          .expect(201);
      });

      async function removeDining() {
        const id = (await householdDb.getAsync("SELECT id FROM forecasts WHERE category = 'Dining'")).id;
        return request(app).delete(`/api/category-budget/${id}`).query({ month: MONTH }).expect(200);
      }

      it("offers to give the amount back to the parent budget it lowered", async () => {
        const removed = await removeDining();
        const food = await householdDb.getAsync(`SELECT id FROM forecasts WHERE category = 'Food' AND target_month = '${MONTH}'`);
        expect(removed.body.data.giveBack).to.deep.equal({
          category: "Food",
          name: "Food, other",
          forecastId: food.id,
          amount: 150,
          raisedTo: 400,
          from: MONTH,
        });
      });

      it("offers nothing for a budget with no parent budget above it", async () => {
        const groceries = await request(app).delete("/api/category-budget/7").query({ month: MONTH }).expect(200);
        expect(groceries.body.data.giveBack).to.equal(undefined);
      });

      it("leaves the parent alone until the offer is taken", async () => {
        await removeDining();
        const food = await householdDb.allAsync("SELECT amount FROM forecasts WHERE category = 'Food' ORDER BY target_month");
        expect(food.map((f) => f.amount)).to.deep.equal([-400, -250]);
      });
    });
  });

  it("rejects a form request without a valid month", async () => {
    await request(app).get("/api/category-budget/form").query({ category: "Groceries" }).expect(400);
  });

  it("creates a category budget in the request's household only", async () => {
    const res = await request(app)
      .post("/api/category-budget")
      .send({ month: MONTH, category: "Groceries", amount: "412.50", frequency: "monthly" })
      .expect(201);

    expect(res.body.data.item).to.include({ amount: -412.5, forecast_type: "category", target_month: MONTH });
    expect(await forecasts(householdDb)).to.have.length(1);
    expect(await forecasts(desktopDb)).to.have.length(0);
  });

  it("answers a bad amount with 400 and saves nothing", async () => {
    await request(app)
      .post("/api/category-budget")
      .send({ month: MONTH, category: "Groceries", amount: "" })
      .expect(400);
    expect(await forecasts(householdDb)).to.have.length(0);
  });

  it("updates and removes a budget, reporting how many charges re-open", async () => {
    await householdDb.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (1, '${MONTH}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Market', -80, 'Groceries')`,
    );
    const created = (
      await request(app).post("/api/category-budget").send({ month: MONTH, category: "Groceries", amount: 600 })
    ).body.data.item;

    const updated = await request(app)
      .put(`/api/category-budget/${created.id}`)
      .send({ amount: 650, frequency: "monthly", notes: "" })
      .expect(200);
    expect(updated.body.data.item.amount).to.equal(-650);

    const removed = await request(app)
      .delete(`/api/category-budget/${created.id}`)
      .query({ month: MONTH })
      .expect(200);
    expect(removed.body.data.reopened).to.equal(1);
    expect(removed.body.data.item).to.include({ id: created.id, amount: -650 });
    expect(await forecasts(householdDb)).to.have.length(0);
  });

  it("restores a removed budget in the request's household with its id (#1241)", async () => {
    const created = (
      await request(app).post("/api/category-budget").send({ month: MONTH, category: "Groceries", amount: 600 })
    ).body.data.item;
    await request(app).delete(`/api/category-budget/${created.id}`).query({ month: MONTH }).expect(200);

    const restored = await request(app)
      .post(`/api/category-budget/${created.id}/restore`)
      .send({ month: MONTH })
      .expect(200);

    expect(restored.body.data.item).to.include({ id: created.id, amount: -600 });
    expect((await forecasts(householdDb)).map((f) => f.id)).to.deep.equal([created.id]);
    expect(await forecasts(desktopDb)).to.have.length(0);
    await request(app).post(`/api/category-budget/${created.id}/restore`).send({ month: MONTH }).expect(409);
  });

  it("answers 404 for an id that is not a category budget", async () => {
    await request(app).delete("/api/category-budget/999").query({ month: MONTH }).expect(404);
  });
});
