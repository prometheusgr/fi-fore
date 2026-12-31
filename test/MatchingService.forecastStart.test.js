const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("MatchingService.suggestForecastStart (#533)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("matching-forecast-start"),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await services.accountService.createAccount("Start Checking", "cash");
    await services.categoryService.createCategory("Streaming");
    await services.transactionService.importTransactions(
      "date,account,description,amount,category\n" +
        "2026-03-04,Start Checking,NETFLIX.COM,-15.99,Streaming\n" +
        "2026-02-04,Start Checking,NETFLIX.COM,-15.99,Streaming\n" +
        "2026-01-04,Start Checking,NETFLIX.COM,-15.99,Streaming\n" +
        "2026-02-11,Start Checking,Payroll,2500,Income\n",
    );
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const netflix = {
    category: "Streaming",
    amount: -15.99,
    frequency: "monthly",
    notes: "Netflix",
    account_type: "cash",
  };

  it("returns the oldest matching month and the stored charges as evidence", async () => {
    const suggestion = await services.matchingService.suggestForecastStart(
      netflix,
      "2026-03",
    );
    expect(suggestion.startMonth).to.equal("2026-01");
    expect(suggestion.evidence.map((t) => t.date)).to.deep.equal([
      "2026-03-04",
      "2026-02-04",
      "2026-01-04",
    ]);
    expect(suggestion.evidence[0]).to.include({
      description: "NETFLIX.COM",
      amount: -15.99,
    });
  });

  it("starts at the anchor month when nothing in history fits", async () => {
    const suggestion = await services.matchingService.suggestForecastStart(
      { ...netflix, category: "Streaming", notes: "Spotify", amount: -9.99 },
      "2026-03",
    );
    expect(suggestion).to.deep.equal({ startMonth: "2026-03", evidence: [] });
  });

  it("does not suggest a start for category aggregate forecasts", async () => {
    const suggestion = await services.matchingService.suggestForecastStart(
      { ...netflix, forecast_type: "category" },
      "2026-03",
    );
    expect(suggestion).to.deep.equal({ startMonth: "2026-03", evidence: [] });
  });
});
