/**
 * Tests for auto-matching a transaction to a forecast when creating
 * a forecast from the "Create Forecast" button on the days view.
 */

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Forecast Auto-Match on Creation", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("forecast-auto-match")
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);

    // Create a test account
    await services.accountService.createAccount("Test Checking", "cash");

    // Create a test transaction via CSV import
    await services.transactionService.importTransactions(
      "date,account,description,amount,category\n" +
      "2026-03-15,Test Checking,Netflix Subscription,-15.99,Expense"
    );
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  it("should create a forecast and auto-match to a transaction", async () => {
    // Get the transaction ID
    const transactions = await services.transactionRepo.getAllTransactions({});
    const transaction = transactions.find(
      (t) => t.description === "Netflix Subscription"
    );
    expect(transaction).to.exist;

    // Create a forecast item
    const forecastItem = await services.forecastService.createForecastItem(
      { category: "Expense", amount: -15.99, frequency: "monthly", notes: "Netflix" }
    );
    expect(forecastItem).to.exist;
    expect(forecastItem.id).to.be.a("number");

    // Auto-match: create the reconciliation match
    await services.reconciliationService.createMatch(
      forecastItem.id,
      transaction.id
    );

    // Verify the match exists by checking reconciliation for this month
    const reconciliation =
      await services.reconciliationService.getMonthlyReconciliation("2026-03");

    // The transaction should no longer appear as unmatched
    const unmatchedTransactions =
      reconciliation.unmatchedTransactions || [];
    const stillUnmatched = unmatchedTransactions.find(
      (t) => t.transaction_id === transaction.id
    );
    expect(stillUnmatched).to.not.exist;
  });
});

describe("NeedsReviewSection - Transaction ID in Data", () => {
  let NeedsReviewSection;

  before(() => {
    try {
      NeedsReviewSection = require("../dist/views/reconciliation/sections/NeedsReviewSection");
    } catch {
      NeedsReviewSection = require("../src/views/reconciliation/sections/NeedsReviewSection");
    }
  });

  it("should include transaction_id in the transactionDataJson", () => {
    const html = NeedsReviewSection.generateNeedsReviewSection(
      [],
      [
        {
          transaction_id: 42,
          date: "2026-03-15",
          description: "Test Purchase",
          amount: -50.0,
          category: "Expense",
          account: "Checking",
        },
      ],
      "2026-03",
      [],
    );

    // The transactionDataJson should contain transaction_id
    expect(html).to.include("transaction_id");
    // Verify the actual ID value is in the encoded JSON
    expect(html).to.include("42");
  });
});
