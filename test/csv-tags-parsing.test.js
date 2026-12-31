/**
 * Unit test for CSV parsing with Tags column
 */

const { expect } = require("chai");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");

describe("CSV Import with Tags Column", function () {
  this.timeout(5000);

  let services;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("csv-tags-test"),
    );
    services = createTestServices(dbManager);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  it("should parse CSV with Tags column correctly", async () => {
    const csvContent = `Date,Account,Description,Category,Tags,Amount
2025-10-13,"360 Checking","Test Transaction","Groceries",,-50.00
2025-10-12,"Savings","Another Transaction","Income",,100.00
2025-10-11,"Credit Card","Purchase","Shopping",,-25.50`;

    const previewResult =
      await services.transactionService.previewImport(csvContent);

    console.log("Preview Result:", JSON.stringify(previewResult, null, 2));

    expect(previewResult.success).to.be.true;
    expect(previewResult.transactions).to.have.lengthOf(3);

    // Check first transaction
    const firstTransaction = previewResult.transactions[0];
    expect(firstTransaction.date).to.equal("2025-10-13");
    expect(firstTransaction.account).to.equal("360 Checking");
    expect(firstTransaction.description).to.equal("Test Transaction");
    expect(firstTransaction.amount).to.equal(-50.0);
    expect(firstTransaction.category).to.equal("Groceries");
    expect(firstTransaction.issues).to.have.lengthOf(
      0,
      "Should have no validation issues",
    );
  });

  it("should detect empty Tags column values", async () => {
    const csvContent = `Date,Account,Description,Category,Tags,Amount
2025-10-13,"360 Checking","Test Transaction","Groceries","tag1;tag2",-50.00`;

    const previewResult =
      await services.transactionService.previewImport(csvContent);

    console.log(
      "Preview Result with Tags:",
      JSON.stringify(previewResult, null, 2),
    );

    expect(previewResult.success).to.be.true;
    expect(previewResult.transactions).to.have.lengthOf(1);
  });

  it("should handle user's actual CSV file format", async () => {
    const csvContent = `Date,Account,Description,Category,Tags,Amount
2025-10-13,"Everyday Checking - Ending in 1111","Withdrawal To High Yield Savings Xxxx2222","Transfers",,-500
2025-10-13,"High Yield Savings - Ending in 2222","Deposit From Everyday Checking Xxxx1111","Transfers",,500
2025-10-11,"Dining Rewards Card - Ending in 3333","Tas","Restaurants",,-43.68`;

    const previewResult =
      await services.transactionService.previewImport(csvContent);

    console.log(
      "Preview Result (Actual User CSV):",
      JSON.stringify(previewResult, null, 2),
    );

    expect(previewResult.success).to.be.true;
    expect(previewResult.transactions).to.have.lengthOf(3);

    // Verify first transaction parsed correctly
    const firstTransaction = previewResult.transactions[0];
    expect(firstTransaction.date).to.equal("2025-10-13");
    expect(firstTransaction.account).to.equal("Everyday Checking - Ending in 1111");
    expect(firstTransaction.description).to.equal(
      "Withdrawal To High Yield Savings Xxxx2222",
    );
    expect(firstTransaction.amount).to.equal(-500);
    expect(firstTransaction.category).to.equal("Transfers");
  });
});
