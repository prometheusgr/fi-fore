// An account's import settings (#2686): Skip Needs Review and a default category, saved from the Create/Edit dialog.

const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const routePath = path.resolve(__dirname, "../dist/routes/accounts.js");

describe("Account import settings on /api/accounts (#2686)", function () {
  this.timeout(30000);
  let app;
  let dbManager;
  let container;
  let retirementId;

  const settingsOf = (id) => dbManager.getAsync("SELECT auto_reconcile, default_category_id FROM accounts WHERE id = ?", [id]);

  beforeEach(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("account-import-settings"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    app = express();
    app.use(express.json());
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
    const categories = container.get("categoryService");
    await categories.createCategory("Retirement Contributions", null, 0);
    retirementId = (await categories.getAllCategories()).find((c) => c.name === "Retirement Contributions").id;
  });

  afterEach(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  it("creates an account that skips Needs Review and files uncategorized imports under its default", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .send({ name: "401k", account_type: "investment", auto_reconcile: true, default_category_id: String(retirementId) });
    expect(res.status).to.equal(201);
    expect(await settingsOf(res.body.data.accountId)).to.deep.equal({ auto_reconcile: 1, default_category_id: retirementId });
  });

  it("saves either setting alone from Edit", async function () {
    const id = (await container.get("accountService").createAccount("401k", "investment")).accountId;

    await request(app).put(`/api/accounts/${id}`).send({ name: "401k", account_type: "investment", auto_reconcile: true, default_category_id: "" }).expect(200);
    expect(await settingsOf(id)).to.deep.equal({ auto_reconcile: 1, default_category_id: null });

    await request(app).put(`/api/accounts/${id}`).send({ name: "401k", account_type: "investment", auto_reconcile: false, default_category_id: retirementId }).expect(200);
    expect(await settingsOf(id)).to.deep.equal({ auto_reconcile: 0, default_category_id: retirementId });
  });

  it("leaves both settings as they were when a request leaves them out", async function () {
    const id = (await container.get("accountService").createAccount("401k", "investment")).accountId;
    await request(app).put(`/api/accounts/${id}`).send({ name: "401k", account_type: "investment", auto_reconcile: true, default_category_id: retirementId }).expect(200);

    await request(app).put(`/api/accounts/${id}`).send({ name: "Old 401k", account_type: "investment" }).expect(200);
    expect(await settingsOf(id)).to.deep.equal({ auto_reconcile: 1, default_category_id: retirementId });
  });

  it("refuses a default category that doesn't exist, and saves nothing", async function () {
    const id = (await container.get("accountService").createAccount("401k", "investment")).accountId;
    const res = await request(app).put(`/api/accounts/${id}`).send({ name: "401k", account_type: "investment", default_category_id: 99999 });
    expect(res.status).to.equal(400);
    expect(res.body.error.message).to.match(/category/i);
    expect(await settingsOf(id)).to.deep.equal({ auto_reconcile: 0, default_category_id: null });
  });

  it("hands the account page's Edit both settings and the categories to choose from", async function () {
    const id = (await container.get("accountService").createAccount("401k", "investment")).accountId;
    await container.get("accountService").setImportSettings(id, { autoReconcile: true, defaultCategoryId: retirementId });
    const res = await request(app).get(`/api/accounts/${id}`).expect(200);
    expect(res.text).to.include(`&quot;auto_reconcile&quot;:true,&quot;default_category_id&quot;:${retirementId}`);
    expect(res.text).to.match(new RegExp(`<option value="${retirementId}"[^>]*>(\u00a0)*Retirement Contributions</option>`));
  });

  it("refuses Uncategorized as a default, which would file nothing", async function () {
    const id = (await container.get("accountService").createAccount("401k", "investment")).accountId;
    const categories = container.get("categoryService");
    const find = async () => (await categories.getAllCategories()).find((c) => c.name === "Uncategorized");
    if (!(await find())) await categories.createCategory("Uncategorized", null, 0);
    const uncategorized = await find();
    const res = await request(app).put(`/api/accounts/${id}`).send({ name: "401k", account_type: "investment", default_category_id: uncategorized.id });
    expect(res.status).to.equal(400);
    expect(await settingsOf(id)).to.deep.equal({ auto_reconcile: 0, default_category_id: null });
  });

  it("lists both settings with the account, for Edit to fill its dialog", async function () {
    const id = (await container.get("accountService").createAccount("401k", "investment")).accountId;
    await container.get("accountService").setImportSettings(id, { autoReconcile: true, defaultCategoryId: retirementId });
    const account = (await container.get("accountService").getAllAccountsWithStats()).find((a) => a.id === id);
    expect([account.auto_reconcile, account.default_category_id]).to.deep.equal([true, retirementId]);
  });
});
