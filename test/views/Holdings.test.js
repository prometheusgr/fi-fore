const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const path = require("path");
const { renderHoldings } = require("../../dist/views/components/Holdings");
const { renderAccountsView: generateAccountsView } = require("../helpers/accountsView");
const { DatabaseManager } = require("../../dist/database/DatabaseManager");
const { ServiceContainer } = require("../../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("../helpers/testDatabase");

const position = (overrides = {}) => ({
  accountId: 5,
  symbol: "EXM",
  description: "Example Corp",
  shares: 108.303,
  marketValue: 13173.98,
  currency: "USD",
  ...overrides,
});

const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("Investment positions on Accounts (#2420)", () => {
  it("lists each position with symbol, name, shares and value", () => {
    const html = renderHoldings(5, [position(), position({ symbol: "ONE", description: "One Inc", shares: 1, marketValue: 117.25 })]);

    expect(html).to.include('data-testid="account-holdings-5"');
    expect(textOf(html)).to.include("EXM · Example Corp · 108.303 shares · $13,173.98");
    expect(textOf(html)).to.include("ONE · One Inc · 1 share · $117.25");
  });

  it("names a position by its description alone when the bank sends no symbol", () => {
    expect(textOf(renderHoldings(5, [position({ symbol: "" })]))).to.include("Example Corp · 108.303 shares");
  });

  it("labels a position the bank names neither way", () => {
    expect(textOf(renderHoldings(5, [position({ symbol: "", description: "" })]))).to.include("Unnamed position · 108.303 shares");
  });

  it("shows nothing for an account without positions", () => {
    expect(renderHoldings(5, [])).to.equal("");
  });

  it("escapes what the bank sends", () => {
    expect(renderHoldings(5, [position({ description: "<b>x</b>" })])).to.include("&lt;b&gt;x&lt;/b&gt;");
  });

  it("puts an investment account's positions under its name", () => {
    const html = generateAccountsView({
      accounts: [{ id: 5, name: "Brokerage", account_type: "investment", transaction_count: 1, total_balance: 13000 }],
      holdings: [position()],
    });

    expect(html).to.include('data-testid="account-holdings-5"');
  });
});

describe("Accounts page with a brokerage's positions (#2420)", function () {
  this.timeout(15000);
  const routePath = path.resolve(__dirname, "../../dist/routes/transactions.js");
  let app;
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("accounts-holdings-route"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (5, 'Brokerage', 'investment')");
    await container.get("investmentHoldingRepository").replaceForAccount(5, [
      { symbol: "EXM", description: "Example Corp", shares: 2, marketValue: 200, currency: "USD" },
      { symbol: "OLD", description: "Sold Off Inc", shares: 0, marketValue: 0, currency: "USD" },
      { symbol: "DUST", description: "Rounding Residue Inc", shares: 0.000000001, marketValue: 0, currency: "USD" },
    ]);
    app = express();
    delete require.cache[routePath];
    app.use("/api", require(routePath).default);
    app.use(require("../../dist/middleware/errorHandler").errorHandler);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  it("lists the positions it holds and hides one with no shares left", async function () {
    const res = await request(app).get("/api/accounts");

    expect(res.status).to.equal(200);
    expect(textOf(res.text)).to.include("EXM · Example Corp · 2 shares · $200.00");
    expect(res.text).to.not.include("Sold Off Inc");
    expect(res.text).to.not.include("Rounding Residue Inc");
  });
});
