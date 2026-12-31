// An account's own page (#2470): GET /api/accounts/:id serves it for every kind; an unknown id is a 404.

const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const routePath = path.resolve(__dirname, "../dist/routes/accounts.js");

describe("GET /api/accounts/:id (#2470)", function () {
  this.timeout(30000);
  let app;
  let dbManager;
  let container;
  const ids = {};

  const addTxn = (accountId, date, amount, description) =>
    dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, 'Misc')", [date, accountId, description, amount]);

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("accounts-page-route"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    app = express();
    app.use(express.json());
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
    const accounts = container.get("accountService");
    ids.cash = (await accounts.createAccount("Checking", "cash")).accountId;
    ids.card = (await accounts.createAccount("Visa", "credit")).accountId;
    ids.loan = (await accounts.createAccount("Mortgage", "credit")).accountId;
    ids.investment = (await accounts.createAccount("Brokerage", "investment")).accountId;
    await container.get("loanService").saveFor(ids.loan, { annual_rate: 6, payment_forecast_id: null });
    for (const [i, description] of ["OLDEST", "OLDER", "NEWER", "NEWEST"].entries()) await addTxn(ids.cash, `2026-11-0${i + 1}`, -10 - i, description);
    await dbManager.runAsync("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, '2026-11-30', -150000)", [ids.loan]);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  for (const kind of ["cash", "card", "loan", "investment"]) {
    it(`serves the ${kind} account's page`, async function () {
      const res = await request(app).get(`/api/accounts/${ids[kind]}`).set("Accept", "text/html");
      expect(res.status).to.equal(200);
      expect(res.headers["content-type"]).to.match(/text\/html/);
      expect(res.text).to.include('data-testid="account-page"');
      expect(res.text).to.include('data-testid="account-reading"');
    });
  }

  it("lists the latest three transactions, newest first, and links all of them", async function () {
    const res = await request(app).get(`/api/accounts/${ids.cash}`);
    const order = ["NEWEST", "NEWER", "OLDER"].map((d) => res.text.indexOf(`>${d}<`));
    expect(order.every((i) => i > 0)).to.equal(true);
    expect(order).to.deep.equal([...order].sort((a, b) => a - b));
    expect(res.text).not.to.include(">OLDEST<");
    expect(res.text).to.include(`All 4 in Transactions ›`);
  });

  it("lists the account's statements", async function () {
    const res = await request(app).get(`/api/accounts/${ids.loan}`);
    expect(res.text).to.include('data-testid="account-statement"');
    expect(res.text).to.include("-$150,000.00");
  });

  it("answers an unknown account with a 404 through NotFoundError", async function () {
    const res = await request(app).get("/api/accounts/99999").set("Accept", "application/json");
    expect(res.status).to.equal(404);
    expect(res.body.error.code).to.equal("NOT_FOUND");
  });

  describe("PUT /api/accounts/:id/growth-rate (#2580)", function () {
    const put = (id, body) => request(app).put(`/api/accounts/${id}/growth-rate`).set("Accept", "application/json").send(body);
    const rateOf = async (id) => (await dbManager.getAsync("SELECT growth_rate FROM accounts WHERE id = ?", [id])).growth_rate;

    it("keeps the account's own rate, and blank hands it back to the default", async function () {
      expect((await put(ids.investment, { growth_rate: "6.5" })).status).to.equal(200);
      expect(await rateOf(ids.investment)).to.equal(6.5);
      const page = await request(app).get(`/api/accounts/${ids.investment}`);
      expect(page.text).to.include("Grows <b>6.5% a year</b>");
      expect((await put(ids.investment, { growth_rate: ".5" })).status).to.equal(200);
      expect(await rateOf(ids.investment)).to.equal(0.5);
      expect((await put(ids.investment, { growth_rate: "" })).status).to.equal(200);
      expect(await rateOf(ids.investment)).to.equal(null);
    });

    it("refuses a rate past 20%, words for a number, and a rate on a loan", async function () {
      for (const body of [{ growth_rate: "21" }, { growth_rate: "lots" }, { growth_rate: "0x10" }, { growth_rate: true }, { growth_rate: [5] }]) {
        const res = await put(ids.cash, body);
        expect(res.status).to.equal(400);
        expect(res.body.error.message).to.match(/growth rate/);
      }
      expect((await put(ids.loan, { growth_rate: "2" })).status).to.equal(400);
      expect((await put(99999, { growth_rate: "2" })).status).to.equal(404);
    });
  });
});
