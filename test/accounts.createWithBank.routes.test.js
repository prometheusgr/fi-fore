const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const routePath = path.resolve(__dirname, "../dist/routes/accounts.js");

describe("POST /api/accounts with a bank (#1638)", function () {
  let app;
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("accounts-with-bank-route"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    app = express();
    app.use(express.urlencoded({ extended: true }));
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  async function accountCount(name) {
    const row = await dbManager.getAsync("SELECT COUNT(*) AS n FROM accounts WHERE name = ?", [name]);
    return row.n;
  }

  it("leaves no half-made account when the bank does not exist", async function () {
    const res = await request(app).post("/api/accounts").type("form").send({ name: "Orphan", account_type: "cash", bank_id: "9999" });
    expect(res.status).to.equal(400);
    expect(await accountCount("Orphan")).to.equal(0);
  });

  it("leaves no half-made account on a bad bank URL", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .type("form")
      .send({ name: "Orphan2", account_type: "cash", bank_name: "Bad", bank_url: "ftp://x" });
    expect(res.status).to.equal(400);
    expect(await accountCount("Orphan2")).to.equal(0);
  });

  it("creates the account and its bank", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .type("form")
      .send({ name: "Linked", account_type: "cash", bank_name: "Good Bank", bank_url: "https://good.example" });
    expect(res.status).to.equal(201);
    const row = await dbManager.getAsync(
      "SELECT b.name FROM accounts a JOIN banks b ON b.id = a.bank_id WHERE a.name = ?",
      ["Linked"],
    );
    expect(row.name).to.equal("Good Bank");
  });
});
