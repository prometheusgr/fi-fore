// Transactions join their account by key, never by name (#1709, #1724).
const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { createHomeRouter } = require("../dist/routes/home");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const NAME_ACCOUNT_JOIN =
  /accountNameMatch|LOWER\(TRIM\((?:\w+\.)?(?:account|name)\)\)\s*=\s*LOWER\(TRIM\((?:\w+\.)?(?:account|name)\)\)|JOIN\s+accounts\s+\w+\s+ON\s+\w+\.(?:account|name)\s*=\s*\w+\.(?:account|name)\b/g;

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "migrations" ? [] : sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("Account join by key (#1709, #1724)", function () {
  this.timeout(15000);

  let db;
  let container;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("account-join"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (21, 'Visa Card', 'credit'), (22, 'Checking', 'cash')");
    await db.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
        (501, '2026-03-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('  visa card ')) ORDER BY name = '  visa card ' DESC, id LIMIT 1), 'Dinner', -60, 'Food'),
        (502, '2026-03-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 1000, 'Income')`,
    );
  });

  after(async () => {
    if (db) await db.close();
  });

  it("getById names the account type when the stored account differs in case and spacing", async () => {
    const transaction = await new TransactionRepository(db).getById(501);
    expect(transaction.account_type).to.equal("credit");
  });

  it("getById prefers the exact account name when two differ only in case", async () => {
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (23, 'Joint', 'credit'), (24, 'joint', 'cash')");
    await db.runAsync("INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (503, '2026-03-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('joint')) ORDER BY name = 'joint' DESC, id LIMIT 1), 'Gas', -30, 'Auto')");
    expect((await new TransactionRepository(db).getById(503)).account_type).to.equal("cash");
  });

  it("no query in src/ joins a transaction to its account by name", () => {
    const offenders = sourceFiles(path.join(__dirname, "..", "src")).flatMap((file) => {
      const text = fs.readFileSync(file, "utf8");
      return [...text.matchAll(NAME_ACCOUNT_JOIN)].map(
        (match) => `${path.relative(path.join(__dirname, ".."), file)}:${text.slice(0, match.index).split("\n").length}`,
      );
    });
    expect(offenders).to.deep.equal([]);
  });

  it("getAccountImportStatuses finds each account's transactions through the account key index", async () => {
    const repo = new AccountRepository(db);
    const plans = [];
    const original = db.allAsync.bind(db);
    db.allAsync = async (sql, params) => {
      plans.push(...(await original(`EXPLAIN QUERY PLAN ${sql}`, params)).map((row) => row.detail));
      return original(sql, params);
    };
    try {
      await repo.getAccountImportStatuses();
    } finally {
      db.allAsync = original;
    }
    expect(plans.filter((detail) => /^SCAN t\b/.test(detail))).to.deep.equal([]);
    expect(plans.some((detail) => /^SEARCH t USING (?:COVERING )?INDEX idx_transactions_account_id_date \(account_id=\?/.test(detail))).to.equal(true);
  });

  describe("Home reads account stats once per card request", () => {
    let counts;
    let restore;

    beforeEach(() => {
      const repo = container.get("accountRepository");
      counts = { getAccountImportStatuses: 0, getAllAccountsWithStats: 0 };
      const originals = {};
      for (const name of Object.keys(counts)) {
        originals[name] = repo[name];
        repo[name] = (...args) => {
          counts[name] += 1;
          return originals[name].apply(repo, args);
        };
      }
      restore = () => Object.assign(repo, originals);
    });

    afterEach(() => restore());

    function appWith(router) {
      const app = express();
      app.use((req, _res, next) => {
        req.services = container;
        next();
      });
      app.use(router);
      return app;
    }

    for (const card of ["headline", "needs-you", "months-chart", "ratio"]) {
      it(`/api/home/${card}`, async () => {
        await request(appWith(createHomeRouter())).get(`/api/home/${card}`).expect(200);
        expect(counts.getAccountImportStatuses).to.be.at.most(1);
        expect(counts.getAllAccountsWithStats).to.be.at.most(1);
      });
    }
  });
});
