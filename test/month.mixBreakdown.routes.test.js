const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #1290: Home's Ratio card deep-links to one ratio's breakdown on Months › Mix, opened.

describe("Month › Mix breakdown route (#1290)", function () {
  this.timeout(15000);

  let db;
  let app;
  let budgetRules;
  const month = "2025-03";

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-mix-breakdown-route"));
    await db.waitUntilReady();
    const container = ServiceContainer.forDatabase(db);
    app = express();
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/month").default);

    const budgetRuleService = container.get("budgetRuleService");
    budgetRules = budgetRuleService;
    const id = await budgetRuleService.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]);
    await budgetRuleService.setActiveBudgetRule(id);
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    await db.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
      ('${month}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -1800, 'Rent')
    `);
  });

  after(async () => {
    if (db) await db.close();
  });

  const openBreakdowns = (html) => html.match(/data-testid="ratio-breakdown" open/g) ?? [];

  it("opens the breakdown the link names", async () => {
    const res = await request(app).get(`/api/month/mix?month=${month}&breakdown=actual`).expect(200);

    expect(openBreakdowns(res.text)).to.have.length(1);
    const actual = res.text.slice(res.text.indexOf('id="ratio-actual"'));
    expect(actual.indexOf('data-testid="ratio-breakdown" open')).to.be.greaterThan(-1);
  });

  it("opens none for a breakdown it does not know", async () => {
    const res = await request(app).get(`/api/month/mix?month=${month}&breakdown=%3Cscript%3E`).expect(200);

    expect(openBreakdowns(res.text)).to.have.length(0);
    expect(res.text).to.include('data-testid="ratio-breakdown"');
  });

  it("drills into the bucket the link names, on the breakdown it opens (#1815)", async () => {
    await db.runAsync("INSERT OR IGNORE INTO categories (name) VALUES ('Rent')");
    const rent = await db.getAsync("SELECT id FROM categories WHERE name = 'Rent'");
    const rule = await budgetRules.getActiveBudgetRule();
    await budgetRules.setCategoryRuleMapping(rent.id, rule.categories.find((c) => c.name === "Wants").id);
    const res = await request(app).get(`/api/month/mix?month=${month}&breakdown=actual&bucket=wants`).expect(200);
    const actual = res.text.slice(res.text.indexOf('id="ratio-actual"'));

    expect(actual).to.include('data-testid="ratio-drill-in"');
    expect(actual).to.include('data-testid="ratio-drill-in-trend"');
    expect(actual).to.include("categoryLeaf=Rent");
  });

  it("ignores a bucket it does not know (#1815)", async () => {
    const res = await request(app).get(`/api/month/mix?month=${month}&breakdown=actual&bucket=%3Cscript%3E`).expect(200);

    expect(res.text).not.to.include('data-testid="ratio-drill-in"');
    expect(res.text).not.to.include("<script>");
  });
});
