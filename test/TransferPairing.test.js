const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Transfer auto-pairing (#979)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let container;
  let service;

  async function addTx(account, amount, date = "2026-02-01") {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), ?, ?, ?)",
      [date, account, "t", amount, "Uncategorized"],
    );
    const rows = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(rows[0].id);
  }

  const maxId = async () =>
    Number((await dbManager.allAsync("SELECT COALESCE(MAX(id), 0) AS id FROM transactions"))[0].id);
  const transferOf = async (id) =>
    (await dbManager.allAsync("SELECT transfer_id FROM transactions WHERE id = ?", [id]))[0].transfer_id;

  beforeEach(async () => {
    dbPath = getTestDatabasePath("transfer-pairing");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    for (const [name, type] of [["Checking", "cash"], ["PayPal", "cash"], ["Savings", "investment"]]) {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    }
    container = ServiceContainer.forDatabase(dbManager);
    service = container.get("transferService");
  });

  afterEach(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  describe("candidate rule", () => {
    it("suggests an equal-and-opposite pair in different accounts within 5 days", async () => {
      const out = await addTx("Checking", -50, "2026-02-01");
      const into = await addTx("PayPal", 50, "2026-02-06");

      const [pair] = await service.getSuggestions();

      expect(pair.out.transaction_id).to.equal(out);
      expect(pair.into.transaction_id).to.equal(into);
      expect(pair.unambiguous).to.equal(true);
    });

    it("ignores pairs 6 days apart, mismatched cents, the same account and unknown accounts", async () => {
      await addTx("Checking", -50, "2026-02-01");
      await addTx("PayPal", 50, "2026-02-07");
      await addTx("Checking", -20, "2026-02-01");
      await addTx("PayPal", 20.01, "2026-02-01");
      await addTx("Checking", -30, "2026-02-01");
      await addTx("checking ", 30, "2026-02-01");
      await addTx("Checking", -40, "2026-02-01");
      await addTx("Elsewhere", 40, "2026-02-01");

      expect(await service.getSuggestions()).to.deep.equal([]);
    });

    it("skips a leg already in a transfer", async () => {
      const out = await addTx("Checking", -50);
      const into = await addTx("PayPal", 50);
      await service.pair(out, into);

      expect(await service.getSuggestions()).to.deep.equal([]);
    });

    it("marks a pair ambiguous when either leg has a second candidate", async () => {
      await addTx("Checking", -50);
      await addTx("PayPal", 50);
      await addTx("Savings", 50);

      const pairs = await service.getSuggestions();

      expect(pairs).to.have.length(2);
      expect(pairs.every((p) => p.unambiguous === false)).to.equal(true);
    });
  });

  describe("one month's suggestions (#1710)", () => {
    const ids = (pairs) => pairs.map((p) => [p.out.transaction_id, p.into.transaction_id]);

    it("suggests a pair straddling a month boundary in both months it touches", async () => {
      const out = await addTx("Checking", -50, "2026-01-30");
      const into = await addTx("PayPal", 50, "2026-02-02");

      expect(ids(await service.getSuggestions("2026-01"))).to.deep.equal([[out, into]]);
      expect(ids(await service.getSuggestions("2026-02"))).to.deep.equal([[out, into]]);
    });

    it("leaves out pairs with no leg in the month", async () => {
      const out = await addTx("Checking", -50, "2026-02-10");
      const into = await addTx("PayPal", 50, "2026-02-11");
      await addTx("Checking", -20, "2026-04-10");
      await addTx("PayPal", 20, "2026-04-11");
      await addTx("Checking", -30, "2025-12-29");
      await addTx("PayPal", 30, "2026-01-02");

      expect(ids(await service.getSuggestions("2026-02"))).to.deep.equal([[out, into]]);
    });

    it("still marks a pair ambiguous when the second candidate sits past the month's edge", async () => {
      const out = await addTx("Checking", -70, "2026-01-31");
      const into = await addTx("PayPal", 70, "2026-02-04");
      await addTx("Savings", -70, "2026-02-09");

      const [pair, ...rest] = await service.getSuggestions("2026-01");

      expect(rest).to.deep.equal([]);
      expect([pair.out.transaction_id, pair.into.transaction_id]).to.deep.equal([out, into]);
      expect(pair.unambiguous).to.equal(false);
    });

    it("searches the month's transactions by date instead of scanning all history", async () => {
      const repo = container.get("transferRepository");
      const plans = [];
      const original = dbManager.allAsync.bind(dbManager);
      dbManager.allAsync = async (sql, params) => {
        plans.push(...(await original(`EXPLAIN QUERY PLAN ${sql}`, params)).map((row) => row.detail));
        return original(sql, params);
      };
      try {
        await repo.findPairCandidates(5, "2026-02");
      } finally {
        dbManager.allAsync = original;
      }
      expect(plans.filter((detail) => /^SCAN [oi]\b/.test(detail))).to.deep.equal([]);
      expect(plans.some((detail) => /^SEARCH o USING INDEX idx_transactions_date\w* \(date/.test(detail))).to.equal(true);
    });
  });

  describe("auto-pair on import", () => {
    it("pairs the funding transfer and leaves the PayPal vendor payment alone", async () => {
      const before = await maxId();
      const out = await addTx("Checking", -50, "2026-02-01");
      const into = await addTx("PayPal", 50, "2026-02-01");
      const vendor = await addTx("PayPal", -50, "2026-02-01");

      const paired = await service.autoPairAfter(before);

      expect(paired).to.equal(1);
      expect(await transferOf(out)).to.not.equal(null);
      expect(await transferOf(out)).to.equal(await transferOf(into));
      expect(await transferOf(vendor)).to.equal(null);
      const [t] = await dbManager.allAsync("SELECT auto_paired FROM transfers");
      expect(Number(t.auto_paired)).to.equal(1);
    });

    it("applies nothing when the match is ambiguous", async () => {
      const before = await maxId();
      const out = await addTx("Checking", -50);
      await addTx("PayPal", 50);
      await addTx("Savings", 50);

      expect(await service.autoPairAfter(before)).to.equal(0);
      expect(await transferOf(out)).to.equal(null);
    });

    it("never pairs history: a pair with no leg after the import point is untouched", async () => {
      const out = await addTx("Checking", -50);
      const into = await addTx("PayPal", 50);

      expect(await service.autoPairAfter(await maxId())).to.equal(0);
      expect(await transferOf(out)).to.equal(null);
      expect(await transferOf(into)).to.equal(null);
    });

    it("pairs a new leg with an older one in the other account", async () => {
      const out = await addTx("Checking", -50);
      const before = await maxId();
      const into = await addTx("PayPal", 50);

      expect(await service.autoPairAfter(before)).to.equal(1);
      expect(await transferOf(out)).to.equal(await transferOf(into));
    });
  });

  describe("undo and dismissals", () => {
    it("unpairing an auto-paired transfer stops a later import re-pairing it", async () => {
      const before = await maxId();
      const out = await addTx("Checking", -50);
      const into = await addTx("PayPal", 50);
      await service.autoPairAfter(before);

      await service.unpair(out);
      expect(await transferOf(into)).to.equal(null);

      expect(await service.autoPairAfter(before)).to.equal(0);
      expect(await service.getSuggestions()).to.deep.equal([]);
    });

    it("Not a transfer hides the suggestion and survives a re-check", async () => {
      const out = await addTx("Checking", -50);
      const into = await addTx("PayPal", 50);

      await service.dismiss(into, out);

      expect(await service.getSuggestions()).to.deep.equal([]);
    });

    it("dismissing a pair does not hide another candidate for the same leg", async () => {
      const out = await addTx("Checking", -50);
      const into = await addTx("PayPal", 50);
      const other = await addTx("Savings", 50);
      await service.dismiss(out, into);

      const pairs = await service.getSuggestions();

      expect(pairs).to.have.length(1);
      expect(pairs[0].into.transaction_id).to.equal(other);
    });

    it("rejects dismissing a transaction that does not exist", async () => {
      const out = await addTx("Checking", -50);
      let caught;
      try {
        await service.dismiss(out, 999999);
      } catch (e) {
        caught = e;
      }
      expect(caught && caught.name).to.equal("NotFoundError");
    });
  });

  describe("Pair all", () => {
    it("pairs every unambiguous suggestion and skips ambiguous ones", async () => {
      const a = await addTx("Checking", -10, "2026-01-05");
      const b = await addTx("PayPal", 10, "2026-01-05");
      const c = await addTx("Checking", -20, "2026-01-09");
      const d = await addTx("PayPal", 20, "2026-01-09");
      const e = await addTx("Checking", -50, "2026-01-12");
      await addTx("PayPal", 50, "2026-01-12");
      await addTx("Savings", 50, "2026-01-12");

      expect(await service.pairAllUnambiguous()).to.equal(2);

      expect(await transferOf(a)).to.equal(await transferOf(b));
      expect(await transferOf(c)).to.equal(await transferOf(d));
      expect(await transferOf(e)).to.equal(null);
    });
  });

  describe("import hook", () => {
    it("a CSV import pairs the new legs against stored ones", async () => {
      await addTx("Checking", -75, "2026-02-01");
      const txService = container.get("transactionService");

      const result = await txService.importTransactions(
        "Date,Account,Description,Amount,Category\n2026-02-02,PayPal,From checking,75,Uncategorized",
      );

      expect(result.success).to.equal(true);
      const rows = await dbManager.allAsync("SELECT transfer_id FROM transactions");
      expect(rows.every((r) => r.transfer_id !== null)).to.equal(true);
    });
  });
});
