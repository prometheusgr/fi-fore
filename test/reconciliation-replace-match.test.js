/**
 * #577: moving a transaction's match is one DB transaction, and re-matching
 * to the same forecast applies the newly requested fields.
 */

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("ReconciliationRepository.replaceMatchesForTransaction (#577)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let repo;
  let transactionId;
  let firstForecastId;
  let secondForecastId;

  before(async () => {
    dbPath = getTestDatabasePath("replace-match");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    const container = ServiceContainer.forDatabase(dbManager);
    repo = container.get("reconciliationRepository");

    await container.get("accountService").createAccount("Test Checking", "cash");
    await container
      .get("transactionService")
      .importTransactions(
        "date,account,description,amount,category\n" +
          "2026-03-15,Test Checking,Rent,-1200.00,Housing",
      );
    transactionId = (
      await container.get("transactionRepository").getAllTransactions({})
    )[0].id;

    const forecastService = container.get("forecastService");
    firstForecastId = (
      await forecastService.createForecastItem({ category: "Housing", amount: -1200, frequency: "monthly", notes: "Rent", target_month: "2026-03" })
    ).id;
    secondForecastId = (
      await forecastService.createForecastItem({ category: "Housing", amount: -1200, frequency: "monthly", notes: "Rent alt", target_month: "2026-03" })
    ).id;
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches WHERE transaction_id = ?", [transactionId]);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  it("rolls back the new match when deleting the old one fails", async () => {
    await repo.createMatch(firstForecastId, transactionId, "manual");
    const original = dbManager.runAsync.bind(dbManager);
    dbManager.runAsync = (sql, params) =>
      /^\s*DELETE/i.test(sql)
        ? Promise.reject(new Error("delete failed"))
        : original(sql, params);
    try {
      await repo.replaceMatchesForTransaction(secondForecastId, transactionId);
      expect.fail("replaceMatchesForTransaction should have thrown");
    } catch (error) {
      expect(error.message).to.equal("delete failed");
    } finally {
      dbManager.runAsync = original;
    }

    const matches = await repo.getMatchesByTransaction(transactionId);
    expect(matches.map((m) => m.forecast_item_id)).to.deep.equal([firstForecastId]);
  });

  it("leaves exactly one match when two moves of the same transaction race", async () => {
    const results = await Promise.allSettled([
      repo.replaceMatchesForTransaction(firstForecastId, transactionId),
      repo.replaceMatchesForTransaction(secondForecastId, transactionId),
    ]);

    expect(results.some((r) => r.status === "fulfilled")).to.equal(true);
    expect(await repo.getMatchesByTransaction(transactionId)).to.have.lengthOf(1);
  });

  it("applies match type, confidence, notes and forecast month when re-matching the same forecast", async () => {
    const first = await repo.createMatch(
      firstForecastId,
      transactionId,
      "suggested",
      0.6,
      "old note",
      "2026-02",
    );

    const rematched = await repo.replaceMatchesForTransaction(
      firstForecastId,
      transactionId,
      "manual",
      0.9,
      "new note",
      "2026-03",
    );

    expect(rematched.id).to.equal(first.id);
    const [stored] = await repo.getMatchesByTransaction(transactionId);
    for (const row of [rematched, stored]) {
      expect(row).to.include({
        match_type: "manual",
        match_confidence: 0.9,
        notes: "new note",
        forecast_month: "2026-03",
      });
    }
  });

  it("keeps stored notes, confidence and forecast month when the re-match leaves them blank", async () => {
    await repo.createMatch(firstForecastId, transactionId, "suggested", 0.6, "old note", "2026-02");

    const rematched = await repo.replaceMatchesForTransaction(firstForecastId, transactionId, "manual");

    expect(rematched).to.include({
      match_type: "manual",
      match_confidence: 0.6,
      notes: "old note",
      forecast_month: "2026-02",
    });
  });
});
