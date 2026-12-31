const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const MONTH = "2026-10";

describe("An auto-reconcile account's transactions skip Needs Review (#2686)", () => {
  let dbManager;
  let services;
  let retirementId;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("account-auto-reconcile"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    retirementId = (await services.accountService.createAccount("401k", "investment")).accountId;
    await services.accountService.createAccount("Checking", "cash");
    await services.transactionService.importTransactions(
      ["Date,Account,Description,Amount,Category", `${MONTH}-01,401k,Employee deferral,500.00,Savings`, `${MONTH}-02,Checking,Corner store,-9.00,Groceries`].join("\n"),
    );
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  const reconciliation = () => services.reconciliationService.getMonthlyReconciliation(MONTH, ["cash", "credit", "investment"]);
  const needsReview = async () => (await reconciliation()).unmatched_transactions.map((t) => t.description);
  const storedReview = () => dbManager.allAsync("SELECT description, reviewed, reviewed_date FROM transactions ORDER BY description");

  it("lists both accounts' rows until the account is set to skip Needs Review", async () => {
    expect(await needsReview()).to.have.members(["Employee deferral", "Corner store"]);

    await services.accountService.setImportSettings(retirementId, { autoReconcile: true });
    expect(await needsReview()).to.deep.equal(["Corner store"]);
    expect((await reconciliation()).reviewed_transactions.map((t) => t.description)).to.deep.equal(["Employee deferral"]);
  });

  it("still offers the account's rows to a plan item's Find match", async () => {
    const { id } = await services.forecastService.createForecastItem({ category: "Savings", amount: 500, frequency: "monthly", notes: "401k deferral", target_month: MONTH });
    await services.accountService.setImportSettings(retirementId, { autoReconcile: true });

    const month = await reconciliation();
    const ranked = await services.matchingService.rankAvailableMatches(month, month, "forecast", id);
    expect(ranked.map((t) => t.description)).to.include("Employee deferral");
  });

  it("suggests only rows Needs Review shows, so a hidden row can't take a plan item's suggestion", async () => {
    await services.forecastService.createForecastItem({ category: "Savings", amount: 500, frequency: "monthly", notes: "401k deferral", target_month: MONTH });
    await services.accountService.setImportSettings(retirementId, { autoReconcile: true });

    const month = await reconciliation();
    const shown = new Set(month.unmatched_transactions.map((t) => t.transaction_id));
    const suggestions = await services.matchingService.generateShownSuggestions(month);
    expect(suggestions.filter((s) => !shown.has(s.transaction_id))).to.deep.equal([]);
  });

  it("changes no stored row, so turning it off brings the rows back as they were", async () => {
    const before = await storedReview();
    await services.accountService.setImportSettings(retirementId, { autoReconcile: true });
    expect(await storedReview()).to.deep.equal(before);

    await services.accountService.setImportSettings(retirementId, { autoReconcile: false });
    expect(await needsReview()).to.have.members(["Employee deferral", "Corner store"]);
  });
});
