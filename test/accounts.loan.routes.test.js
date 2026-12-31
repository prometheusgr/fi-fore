// Accounts: Loan is a type the household picks; it saves as credit plus the loan's rate and planned payment (#1892).

const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const routePath = path.resolve(__dirname, "../dist/routes/accounts.js");

describe("Accounts routes: loans (#1892)", function () {
  let app;
  let dbManager;
  let container;
  let mortgage;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("accounts-loan-route"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    app = express();
    app.use(express.json());
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
    mortgage = await container.get("forecastService").createForecastItem({ category: "Home Mortgage", amount: -1650, frequency: "monthly" });
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  const loanOf = (id) => dbManager.getAsync("SELECT annual_rate, payment_forecast_id, maturity_month, term_years FROM loans WHERE account_id = ?", [id]);
  const typeOf = async (id) => (await dbManager.getAsync("SELECT account_type FROM accounts WHERE id = ?", [id])).account_type;

  it("creates a loan as a credit account with its rate and planned payment", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .send({ name: "Home loan", account_type: "loan", annual_rate: "6.5", payment_forecast_id: String(mortgage.id) });

    expect(res.status).to.equal(201);
    const id = res.body.data.accountId;
    expect(await typeOf(id)).to.equal("credit");
    expect(await loanOf(id)).to.deep.equal({ annual_rate: 6.5, payment_forecast_id: mortgage.id, maturity_month: null, term_years: null });
  });

  it("keeps blank terms as missing, not zero", async function () {
    const res = await request(app).post("/api/accounts").send({ name: "Car loan", account_type: "loan", annual_rate: "", payment_forecast_id: "" });

    expect(await loanOf(res.body.data.accountId)).to.deep.equal({ annual_rate: null, payment_forecast_id: null, maturity_month: null, term_years: null });
  });

  it("turns a loan back into a card when the household picks Credit", async function () {
    const created = await request(app).post("/api/accounts").send({ name: "Student loan", account_type: "loan", annual_rate: "4" });
    const id = created.body.data.accountId;

    const res = await request(app).put(`/api/accounts/${id}`).send({ name: "Student loan", account_type: "credit" });

    expect(res.status).to.equal(200);
    expect(await loanOf(id)).to.not.exist;
  });

  it("rejects a rate out of range without touching the account", async function () {
    const res = await request(app).post("/api/accounts").send({ name: "Bad loan", account_type: "loan", annual_rate: "150" });

    expect(res.status).to.equal(400);
    expect(await dbManager.getAsync("SELECT id FROM accounts WHERE name = 'Bad loan'")).to.not.exist;
  });

  it("saves maturity month and term years when creating a loan (#2729)", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .send({ name: "Mortgage with maturity", account_type: "loan", annual_rate: "6.5", payment_forecast_id: String(mortgage.id), maturity_month: "2056-01", term_years: "30" });

    expect(res.status).to.equal(201);
    const loan = await loanOf(res.body.data.accountId);
    expect(loan.maturity_month).to.equal("2056-01");
    expect(loan.term_years).to.equal(30);
  });

  it("keeps maturity and term blank when omitted (#2729)", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .send({ name: "Bare loan", account_type: "loan", annual_rate: "5" });

    const loan = await loanOf(res.body.data.accountId);
    expect(loan.maturity_month).to.be.null;
    expect(loan.term_years).to.be.null;
  });

  it("round-trips maturity and term through edit (#2729)", async function () {
    const created = await request(app)
      .post("/api/accounts")
      .send({ name: "Edit loan", account_type: "loan", annual_rate: "5", maturity_month: "2046-06", term_years: "20" });
    const id = created.body.data.accountId;

    await request(app).put(`/api/accounts/${id}`).send({ name: "Edit loan", account_type: "loan", annual_rate: "5", maturity_month: "2051-06", term_years: "25" });

    const loan = await loanOf(id);
    expect(loan.maturity_month).to.equal("2051-06");
    expect(loan.term_years).to.equal(25);
  });

  it("rejects an invalid maturity month format (#2729)", async function () {
    const res = await request(app)
      .post("/api/accounts")
      .send({ name: "Bad maturity", account_type: "loan", annual_rate: "5", maturity_month: "not-a-month" });

    expect(res.status).to.equal(400);
  });

  describe("pays for: loan → owned thing link (#2737)", function () {
    let assetId;

    before(async function () {
      await dbManager.runAsync(
        "INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('home', 'Beach House', 500000, '2026-12')",
      );
      assetId = (await dbManager.getAsync("SELECT id FROM owned_assets WHERE name = 'Beach House'")).id;
    });

    it("links an owned thing to a new loan via pays_for_asset_id", async function () {
      const res = await request(app)
        .post("/api/accounts")
        .send({ name: "Beach mortgage", account_type: "loan", annual_rate: "5.5", pays_for_asset_id: String(assetId) });

      expect(res.status).to.equal(201);
      const loanId = res.body.data.accountId;
      const asset = await dbManager.getAsync("SELECT loan_account_id FROM owned_assets WHERE id = ?", [assetId]);
      expect(asset.loan_account_id).to.equal(loanId);
    });

    it("clears the link when pays_for_asset_id is empty on edit", async function () {
      const created = await request(app)
        .post("/api/accounts")
        .send({ name: "Clear loan", account_type: "loan", annual_rate: "4" });
      const loanId = created.body.data.accountId;
      await dbManager.runAsync("UPDATE owned_assets SET loan_account_id = ? WHERE id = ?", [loanId, assetId]);

      await request(app)
        .put(`/api/accounts/${loanId}`)
        .send({ name: "Clear loan", account_type: "loan", annual_rate: "4", pays_for_asset_id: "" });

      const asset = await dbManager.getAsync("SELECT loan_account_id FROM owned_assets WHERE id = ?", [assetId]);
      expect(asset.loan_account_id).to.be.null;
    });

    it("moves the link when pays_for_asset_id changes to a different asset", async function () {
      await dbManager.runAsync(
        "INSERT INTO owned_assets (kind, name, value, value_month) VALUES ('car', 'Truck', 35000, '2026-12')",
      );
      const truckId = (await dbManager.getAsync("SELECT id FROM owned_assets WHERE name = 'Truck'")).id;

      const created = await request(app)
        .post("/api/accounts")
        .send({ name: "Move loan", account_type: "loan", annual_rate: "3", pays_for_asset_id: String(assetId) });
      const loanId = created.body.data.accountId;

      await request(app)
        .put(`/api/accounts/${loanId}`)
        .send({ name: "Move loan", account_type: "loan", annual_rate: "3", pays_for_asset_id: String(truckId) });

      const oldAsset = await dbManager.getAsync("SELECT loan_account_id FROM owned_assets WHERE id = ?", [assetId]);
      const newAsset = await dbManager.getAsync("SELECT loan_account_id FROM owned_assets WHERE id = ?", [truckId]);
      expect(oldAsset.loan_account_id).to.be.null;
      expect(newAsset.loan_account_id).to.equal(loanId);
    });
  });
});
