const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Transactions Routes", function () {
  let app;
  let services;
  let dbManager;
  let container;

  before(async function () {
    const testDbPath = getTestDatabasePath("transactions-routes");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    await dbManager.waitUntilReady();

    services = createTestServices(dbManager);

    container = ServiceContainer.getInstance();
    container.clearAll();
  container.initialize(dbManager);
    container.override("transactionService", services.transactionService);

    app = express();
    app.use(express.json());

    const transactionsRoutes = require("../dist/routes/transactions").default;
    app.use("/api", transactionsRoutes);
  });

  after(async function () {
    if (dbManager) {
      await dbManager.close();
    }

    if (container) {
      container.clearAll();
    }
  });

  beforeEach(async function () {
    await dbManager.runAsync("DELETE FROM transactions");
  });

  describe("GET /api/transactions page size (#1637)", function () {
    const sinon = require("sinon");
    const { MAX_TRANSACTIONS_PAGE_SIZE } = require("../dist/routes/transactions");
    afterEach(() => sinon.restore());

    async function requestedLimit(query) {
      const spy = sinon.spy(services.transactionService, "getAllTransactions");
      try {
        await request(app).get(`/api/transactions${query}`).expect(200);
        return spy.firstCall.args[0].limit;
      } finally {
        spy.restore();
      }
    }

    it("clamps an oversized limit to the cap", async function () {
      expect(MAX_TRANSACTIONS_PAGE_SIZE).to.be.a("number");
      expect(await requestedLimit("?limit=10000000")).to.equal(MAX_TRANSACTIONS_PAGE_SIZE);
    });

    it("reads the first of a repeated limit and defaults a junk one", async function () {
      expect(await requestedLimit("?limit=20&limit=999999")).to.equal(20);
      expect(await requestedLimit("?limit=abc")).to.equal(50);
    });
  });

  describe("GET /api/transactions styles (#1697)", function () {
    it("sends each <style> block once per response", async function () {
      for (let day = 1; day <= 6; day++) {
        await dbManager.runAsync(
          "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -5, 'Food')",
          [`2026-01-0${day}`, `Row ${day}`],
        );
      }
      const res = await request(app).get("/api/transactions").set("HX-Request", "true").expect(200);
      const bodies = [...res.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1].trim());
      const repeated = bodies.filter((body, i) => body && bodies.indexOf(body) !== i);
      expect(repeated.map((body) => body.slice(0, 80))).to.deep.equal([]);
    });
  });

  describe("GET /api/transactions filters (#1451)", function () {
    it("ignores an amount bound that is not a number instead of hiding every row", async function () {
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Kept latte', -4, 'Food')",
      );
      const response = await request(app).get("/api/transactions?amountMin=abc").expect(200);
      expect(response.text).to.include("Kept latte");
      expect(response.text).not.to.include("Remove filter: Min amount");
    });

    it("drops an account id that names no account, so no chipless filter sticks", async function () {
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Kept latte', -4, 'Food')",
      );
      const response = await request(app).get("/api/transactions?accountId=987654").expect(200);
      expect(response.text).to.include("Kept latte");
      expect(response.text).not.to.include('name="accountId"');
    });
  });

  describe("PATCH /api/transactions/:id/category", function () {
    it("saves the hand edit as 'user' with no bulk prompt metadata (#538)", async function () {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'GROCERY STORE', -50.00, 'Uncategorized'),
        ('2025-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'GROCERY STORE', -60.00, 'Uncategorized')
      `);
      const rows = await dbManager.allAsync(
        "SELECT id FROM transactions WHERE description = 'GROCERY STORE' ORDER BY date",
      );

      const response = await request(app)
        .patch(`/api/transactions/${rows[0].id}/category`)
        .send({ category: "Groceries" })
        .set("Content-Type", "application/json");

      expect(response.status).to.equal(200);
      expect(response.body.data).to.deep.equal({
        message: "Transaction category updated successfully",
      });
      const saved = await dbManager.allAsync(
        "SELECT category, category_source FROM transactions ORDER BY date",
      );
      expect(saved).to.deep.equal([
        { category: "Groceries", category_source: "user" },
        { category: "Uncategorized", category_source: "bank" },
      ]);
    });

    it("no longer offers the same-description bulk update (#538)", async function () {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'GROCERY STORE', -50.00, 'Uncategorized')
      `);

      const response = await request(app)
        .patch("/api/transactions/bulk/category")
        .send({ description: "GROCERY STORE", category: "Groceries" })
        .set("Content-Type", "application/json");

      expect(response.status).to.equal(400);
      const rows = await dbManager.allAsync("SELECT category FROM transactions");
      expect(rows).to.deep.equal([{ category: "Uncategorized" }]);
    });
  });

  describe("GET /api/accounts balance check (#748, #2469)", function () {
    it("tags a linked account with the bank's figure and the gap, and tags none on an unchecked one", async function () {
      const accountRepository = container.get("accountRepository");
      const checked = await accountRepository.createAccount("Checked Bank Account", "cash");
      const plain = await accountRepository.createAccount("Plain Account", "cash");
      await container.get("bankLiveConnectionService").createConnection(checked, "simplefin", "ACT-748-ROUTE");
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-10-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checked Bank Account')) ORDER BY name = 'Checked Bank Account' DESC, id LIMIT 1), 'Row', -20, 'Misc')",
      );
      await container.get("bankBalanceService").recordSnapshot(checked, 100, "2026-10-18");
      await container.get("bankBalanceService").recordSnapshot(checked, 70, "2026-10-19");

      const response = await request(app).get("/api/accounts");

      expect(response.status).to.equal(200);
      expect(response.text).to.include("Bank says $70.00 · $30.00 less");
      expect(response.text).to.include(`data-testid="account-check-${checked}"`);
      expect(response.text).to.not.include(`account-tag-${plain}`);
    });
  });

  describe("GET /api/accounts", function () {
    it("offers the Investment account type with no data (#512)", async function () {
      const response = await request(app).get("/api/accounts");

      expect(response.status).to.equal(200);
      expect(response.text).to.include("accountTypeInvestment");
    });

    it("opens the Create Account dialog when Import's manual add sends the user here (#1294)", async function () {
      const asked = await request(app).get("/api/accounts?from=import&add=manual");
      const plain = await request(app).get("/api/accounts");

      expect(asked.text).to.include('data-open-create="true"');
      expect(plain.text).to.not.include("data-open-create");
    });

    it("links Add account's SimpleFIN choice by whether a bank is connected (#1294)", async function () {
      let connected = false;
      container.override("simpleFinSyncService", { isConnected: async () => connected });

      expect((await request(app).get("/api/accounts")).text).to.include('href="/api/import?option=sync"');
      connected = true;
      expect((await request(app).get("/api/accounts")).text).to.include('href="/api/live-connections?manage=accounts"');
    });
  });

  describe("Overview typical unplanned spending (#1483)", function () {
    const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");
    const current = getCurrentMonth();

    before(async function () {
      await dbManager.runAsync("INSERT OR IGNORE INTO accounts (name, account_type) VALUES ('Checking', 'cash')");
    });

    async function spendIn(monthsBack, description, amount) {
      const month = addMonths(current, -monthsBack);
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, ?, 'Food')",
        [`${month}-10`, description, amount],
      );
    }

    it("lists the rows behind the figure for the month the link carries, not today's (#1794)", async function () {
      await spendIn(1, "Last month only", -40);
      await spendIn(13, "Thirteen months back", -30);
      const list = await request(app).get(`/api/transactions?unplanned=1&month=${addMonths(current, -2)}`).expect(200);
      expect(list.text).to.include("Thirteen months back");
      expect(list.text).not.to.include("Last month only");
    });

    it("keeps the link's month when the list is filtered again, and drops it with the Unplanned chip (#1794)", async function () {
      const month = addMonths(current, -2);
      const list = await request(app).get(`/api/transactions?unplanned=1&month=${month}`).expect(200);
      expect(list.text).to.include(`<input type="hidden" name="month" value="${month}" data-hidden-filter="unplanned"`);
    });

    it("lists only unplanned rows under the Unplanned filter", async function () {
      await spendIn(1, "Unplanned latte", -4);
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category, is_history) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Imported history', -9, 'Food', 1)",
        [`${addMonths(current, -1)}-12`],
      );
      const list = await request(app).get("/api/transactions?unplanned=1").expect(200);
      expect(list.text).to.include("Unplanned latte");
      expect(list.text).not.to.include("Imported history");
    });
  });

  describe("old Month addresses (#2432)", function () {
    for (const path of ["/api/dashboard", "/api/monthly-dashboard?month=2025-03", "/api/monthly-summary"]) {
      it(`sends ${path} to Month`, async function () {
        await request(app).get(path).expect(302).expect("Location", "/api/month");
      });
    }
  });
});