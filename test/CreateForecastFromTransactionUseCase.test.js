const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { ValidationError } = require("../dist/errors/AppError");
const {
  CreateForecastFromTransactionUseCase,
} = require("../dist/application/usecases/CreateForecastFromTransactionUseCase");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("CreateForecastFromTransactionUseCase (#1718)", function () {
  this.timeout(30000);

  let dbPath;
  let dbManager;
  let container;
  let forecastService;
  let transactionId;

  before(async () => {
    dbPath = getTestDatabasePath("create-forecast-from-transaction");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    forecastService = container.get("forecastService");

    await container.get("accountService").createAccount("Visa", "credit");
    await container
      .get("transactionService")
      .importTransactions("date,account,description,amount,category\n2026-03-15,Visa,Green Chef,-80.00,Groceries");
    const [transaction] = await container.get("transactionRepository").getAllTransactions({});
    transactionId = transaction.id;
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (dbPath && fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM forecasts");
  });

  const useCaseWith = (overrides = {}) =>
    new CreateForecastFromTransactionUseCase(
      overrides.forecastService ?? forecastService,
      container.get("transactionService"),
      container.get("matchingService"),
      overrides.reconciliationService ?? container.get("reconciliationService"),
    );

  const input = { category: "Groceries", amount: -80, frequency: "monthly", notes: "Green Chef" };
  const forecastCount = async () => (await forecastService.getAllForecastItems()).length;

  it("is what the container hands out", () => {
    expect(container.get("createForecastFromTransactionUseCase")).to.be.instanceOf(
      CreateForecastFromTransactionUseCase,
    );
  });

  it("creates without matching when no transaction is named", async () => {
    const result = await useCaseWith().execute({ ...input, target_month: "2026-03" });

    expect(result.matched).to.equal(false);
    expect(result.movedFrom).to.equal(null);
    expect(result.item.account_type).to.equal("cash");
  });

  it("takes the transaction's account type and month, then matches it", async () => {
    const result = await useCaseWith().execute(input, transactionId);

    expect(result.matched).to.equal(true);
    expect(result.item).to.include({ account_type: "credit", target_month: "2026-03" });
    const matches = await dbManager.allAsync("SELECT forecast_item_id, transaction_id FROM reconciliation_matches");
    expect(matches).to.deep.equal([{ forecast_item_id: result.item.id, transaction_id: transactionId }]);
  });

  it("keeps an account type and start month the caller named", async () => {
    const result = await useCaseWith().execute({ ...input, account_type: "cash", target_month: "2026-01" }, transactionId);

    expect(result.item).to.include({ account_type: "cash", target_month: "2026-01" });
  });

  it("leaves no forecast behind when the match fails, and keeps the match error's status", async () => {
    const failing = { matchTransactionToForecast: async () => { throw new ValidationError("transaction is already reviewed"); } };

    let error;
    try {
      await useCaseWith({ reconciliationService: failing }).execute(input, transactionId);
    } catch (e) {
      error = e;
    }

    expect(error.statusCode).to.equal(400);
    expect(error.message).to.equal(
      "couldn't match it to the transaction (transaction is already reviewed), so nothing was saved",
    );
    expect(await forecastCount()).to.equal(0);
  });

  it("writes the forecast and the match in one transaction, with no compensating delete", async () => {
    const failing = { matchTransactionToForecast: async () => { throw new Error("database is locked"); } };
    const undeletable = Object.assign(Object.create(forecastService), {
      deleteForecastItem: async () => { throw new Error("disk I/O error"); },
    });

    let error;
    try {
      await useCaseWith({ reconciliationService: failing, forecastService: undeletable }).execute(input, transactionId);
    } catch (e) {
      error = e;
    }

    expect(error.statusCode).to.equal(500);
    expect(error.message).to.equal("couldn't match it to the transaction (database is locked), so nothing was saved");
    expect(await forecastCount()).to.equal(0);
  });
});
