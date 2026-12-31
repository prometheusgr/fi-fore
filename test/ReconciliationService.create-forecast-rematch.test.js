/**
 * #369: creating a forecast from an already-matched transaction moves the
 * match to the new forecast in one step; the old forecast shows as missed.
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ReconciliationService.matchTransactionToForecast", () => {
  let dbManager;
  let services;
  let transactionId;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("create-forecast-rematch"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);

    await services.accountService.createAccount("Test Checking", "cash");
    await services.transactionService.importTransactions(
      "date,account,description,amount,category\n" +
        "2026-03-15,Test Checking,Green Chef,-80.00,Expense",
    );
    const transactions = await services.transactionRepo.getAllTransactions({});
    transactionId = transactions.find((t) => t.description === "Green Chef").id;
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("matches an unmatched transaction to the forecast", async () => {
    const forecast = await services.forecastService.createForecastItem(
      { category: "Expense", amount: -80, frequency: "monthly", notes: "Green Chef" },
    );

    const movedFrom =
      await services.reconciliationService.matchTransactionToForecast(
        forecast.id,
        transactionId,
      );

    expect(movedFrom).to.equal(null);

    const matches =
      await services.reconciliationRepo.getMatchesByTransaction(transactionId);
    expect(matches.map((m) => m.forecast_item_id)).to.deep.equal([forecast.id]);
  });

  it("drops the transaction's existing match so the old forecast shows as missed", async () => {
    const ebay = await services.forecastService.createForecastItem(
      { category: "Expense", amount: -75, frequency: "monthly", notes: "eBay" },
    );
    await dbManager.runAsync("DELETE FROM reconciliation_matches WHERE transaction_id = ?", [transactionId]);
    await services.reconciliationService.createMatch(ebay.id, transactionId);

    const greenChef = await services.forecastService.createForecastItem(
      { category: "Expense", amount: -80, frequency: "monthly", notes: "Green Chef monthly" },
    );
    const movedFrom =
      await services.reconciliationService.matchTransactionToForecast(
        greenChef.id,
        transactionId,
      );

    expect(movedFrom).to.deep.include({
      forecastItemId: ebay.id,
      category: "Expense",
      notes: "eBay",
    });

    const matches =
      await services.reconciliationRepo.getMatchesByTransaction(transactionId);
    expect(matches.map((m) => m.forecast_item_id)).to.deep.equal([greenChef.id]);

    const recon =
      await services.reconciliationService.getMonthlyReconciliation("2026-03");
    const unmatchedIds = recon.unmatched_forecasts.map((f) => f.forecast_id);
    expect(unmatchedIds).to.include(ebay.id);
    expect(unmatchedIds).to.not.include(greenChef.id);
  });
});
