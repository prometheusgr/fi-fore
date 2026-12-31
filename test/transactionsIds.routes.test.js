const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const labelRoutes = require("../dist/routes/labels").default;
const transactionRoutes = require("../dist/routes/transactions").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #2727: every id the Transactions filter keeps, for "all N matching", the same filters the list reads. */
describe("GET /api/transactions/ids (#2727)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let app;

  const add = async (date, description, category) => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES (?, ?, -50, ?) RETURNING id",
      [date, description, category],
    );
    return row.id;
  };

  before(async () => {
    dbPath = getTestDatabasePath("transactions-ids-routes");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", transactionRoutes);
    app.use("/api", labelRoutes);
    app.use(errorHandler);
  });

  after(async () => {
    await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  it("returns the ids of every row the category and date filters keep, past one page", async () => {
    const inside = [];
    for (let day = 1; day <= 5; day++) inside.push(await add(`2026-03-0${day}`, `Lumber ${day}`, "Reno"));
    await add("2026-04-01", "Too late", "Reno");
    await add("2026-03-02", "Other category", "Food");

    const res = await request(app).get("/api/transactions/ids?category=Reno&dateFrom=2026-03-01&dateTo=2026-03-31&limit=2");
    expect(res.status).to.equal(200);
    expect(res.body.data.ids).to.have.members(inside);
    expect(res.body.data.ids).to.have.length(5);
  });

  it("follows the Label filter", async () => {
    const [labelled, other] = [await add("2026-05-01", "Tile", "Reno2"), await add("2026-05-02", "Grout", "Reno2")];
    await request(app).post("/api/labels/bulk").send({ kind: "transaction", ids: [labelled], action: "add", label: "Bath" });

    const res = await request(app).get("/api/transactions/ids?category=Reno2&label=Bath");
    expect(res.body.data.ids).to.deep.equal([labelled]);
    expect(res.body.data.ids).to.not.include(other);
  });
});
