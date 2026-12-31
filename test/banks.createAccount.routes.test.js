const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const routePath = path.resolve(__dirname, "../dist/routes/banks.js");

describe("POST /api/banks/:id/create-account (#978)", function () {
  let app;
  let dbManager;
  let container;
  let bankService;
  let accountService;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("bank-create-account"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    bankService = container.get("bankService");
    accountService = container.get("accountService");
    app = express();
    app.use(express.urlencoded({ extended: true }));
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  it("creates a cash account named for the bank, linked to it, and offers the bank browser", async function () {
    const bankId = await bankService.createBank("PayPal", "https://paypal.com/login");

    const res = await request(app).post(`/api/banks/${bankId}/create-account`);

    expect(res.status).to.equal(200);
    expect(res.text).to.include('data-testid="account-created"');
    expect(res.text).to.include(`bank=${bankId}`);
    const account = (await accountService.getAllAccounts()).find((a) => a.name === "PayPal");
    expect(account.bank_id).to.equal(bankId);
    expect(account.account_type).to.equal("cash");
  });

  it("explains a name clash instead of linking an account that already has that name", async function () {
    await accountService.createAccount("Chase", "cash");
    const bankId = await bankService.createBank("Chase", "https://chase.com");

    const res = await request(app).post(`/api/banks/${bankId}/create-account`);

    expect(res.status).to.equal(200);
    expect(res.text).to.include('data-testid="account-create-error"');
    expect(res.text).to.include("already exists");
    const chase = (await accountService.getAllAccounts()).find((a) => a.name === "Chase");
    expect(chase.bank_id).to.equal(null);
  });

  it("404s for an unknown bank and 400s for one without a login URL", async function () {
    expect((await request(app).post("/api/banks/9999/create-account")).status).to.equal(404);
    const bankId = await bankService.createBank("No URL", null);
    expect((await request(app).post(`/api/banks/${bankId}/create-account`)).status).to.equal(400);
  });
});
