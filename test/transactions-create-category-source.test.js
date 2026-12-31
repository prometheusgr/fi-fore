const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");

const transactionRoutes = require("../dist/routes/transactions").default;
const { errorHandler } = require("../dist/middleware/errorHandler");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("POST /transactions records who chose the category (#535)", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `create-category-source-${process.pid}-${Date.now()}`,
  );
  let previousTestDbPath;
  let server;
  let base;

  before(async () => {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "create.sqlite");
    await DatabaseManager.closeAll();
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
    await DatabaseManager.getInstance().waitUntilReady();

    const app = express();
    app.use(express.json());
    app.use("/api", transactionRoutes);
    app.use(errorHandler);
    server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) server.close();
    await DatabaseManager.closeAll();
    ServiceContainer.getInstance().clearAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  async function create(fields) {
    const res = await fetch(`${base}/api/transactions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: "2026-09-03",
        account: "Checking",
        amount: -4.75,
        ...fields,
      }),
    });
    const json = await res.json();
    const rows = await DatabaseManager.getInstance().allAsync(
      "SELECT category, category_source FROM transactions WHERE id = ?",
      [json.data.transaction.id],
    );
    return rows[0];
  }

  it("marks a typed-in category as hand-set", async () => {
    expect(
      await create({ description: "COFFEE", category: "Dining" }),
    ).to.deep.equal({ category: "Dining", category_source: "user" });
  });

  it("leaves an uncategorized entry open to rules", async () => {
    expect(await create({ description: "TEA" })).to.deep.equal({
      category: "Uncategorized",
      category_source: "bank",
    });
  });
});
