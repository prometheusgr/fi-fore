/**
 * #1073: the sidebar's account summary fragment, and Transactions filtered by account id.
 */
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const accountRoutes = require("../dist/routes/accounts").default;
const transactionRoutes = require("../dist/routes/transactions").default;

describe("account summary routes (#1073)", function () {
  this.timeout(15000);

  let db;
  let app;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("account-summary-routes"));
    await db.waitUntilReady();
    await db.runAsync("DELETE FROM reconciliation_matches");
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM accounts WHERE id > 0");
    await db.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (11, 'Checking', 'cash'),
      (12, 'Savings', 'cash'),
      (13, 'Visa', 'credit')
    `);
    await db.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee in checking', -4.5, 'Food'),
      ('2026-01-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('checking ')) ORDER BY name = 'checking ' DESC, id LIMIT 1), 'Paycheck in checking', 1000, 'Income'),
      ('2026-01-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Interest in savings', 2, 'Income'),
      ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa')) ORDER BY name = 'Visa' DESC, id LIMIT 1), 'Dinner on visa', -60, 'Food')
    `);

    const container = ServiceContainer.forDatabase(db);
    app = express();
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", accountRoutes);
    app.use("/api", transactionRoutes);
  });

  after(async () => {
    if (db) await db.close();
  });

  it("GET /api/account-summary returns the panel fragment for the requesting household", async () => {
    const res = await request(app).get("/api/account-summary").expect(200);

    expect(res.headers["content-type"]).to.include("text/html");
    expect(res.text).to.include('data-testid="account-summary"');
    expect(res.text).to.include('data-testid="account-summary-row-11"');
    expect(res.text).to.match(/title="Cash \$997\.50 · Latest bank statement balance where one is imported, otherwise from transactions/);
    expect(res.text).to.match(/title="Cards -\$60\.00 · Latest bank statement balance where one is imported, otherwise from transactions/);
    expect(res.text).to.not.include("<!DOCTYPE");
  });

  it("lists the household's owned things in the Worth section with net worth (#2736)", async () => {
    await db.runAsync("INSERT INTO owned_assets (id, kind, name, value, value_month) VALUES (21, 'home', 'Our home', 300000, '2026-11')");
    try {
      const res = await request(app).get("/api/account-summary").expect(200);
      expect(res.text).to.match(/data-testid="account-summary-owned-21"[\s\S]*?>Our home</);
      // Cash $997.50 + home $300,000, less the Visa's $60.
      expect(res.text).to.match(/data-testid="account-summary-networth-breakdown"[^>]*>Own\u00a0\$300,998 · Owe\u00a0\$60</);
    } finally {
      await db.runAsync("DELETE FROM owned_assets");
    }
  });

  it("ends the panel with the sync box, refreshed with it (#2341)", async () => {
    const res = await request(app).get("/api/account-summary").expect(200);

    expect(res.text).to.include('data-testid="sync-box"');
    expect(res.text.indexOf('data-testid="sync-box"')).to.be.greaterThan(res.text.indexOf('data-testid="account-summary-group-cash"'));
    expect(res.text).to.include('data-testid="sync-now"');
  });

  it("prefixes the More menu copy's ids so they don't repeat the sidebar's (#2341)", async () => {
    await db.runAsync(
      `INSERT INTO bank_live_connections (account_id, provider, external_account_id, last_synced_at, last_attempted_at)
       VALUES (11, 'simplefin', 'ACT-11', datetime('now', '-1 hour'), datetime('now', '-1 hour'))`,
    );
    // The request guard holds Sync now, so the box shows its reason (#2441).
    for (let i = 0; i < 24; i++) {
      await db.runAsync("INSERT INTO simplefin_requests (requested_at, kind, http_status) VALUES (datetime('now', '-1 hour'), 'sync', 200)");
    }
    try {
      const res = await request(app).get("/api/account-summary?placement=more").expect(200);
      expect(res.text).to.include('id="more-sync-now-disabled-reason"');
    } finally {
      await db.runAsync("DELETE FROM bank_live_connections");
      await db.runAsync("DELETE FROM simplefin_requests");
    }
  });

  it("GET /api/transactions?accountId= lists only that account's rows and selects it in the filter", async () => {
    const res = await request(app).get("/api/transactions?accountId=11").expect(200);

    expect(res.text).to.include("Coffee in checking");
    expect(res.text).to.include("Paycheck in checking");
    expect(res.text).to.not.include("Interest in savings");
    expect(res.text).to.not.include("Dinner on visa");
    expect(res.text).to.match(/<option value="Checking"\s*selected>/);
  });

  it("ignores an accountId that is not a whole number", async () => {
    const res = await request(app).get("/api/transactions?accountId=abc").expect(200);

    expect(res.text).to.include("Interest in savings");
    expect(res.text).to.include("Dinner on visa");
  });
});
