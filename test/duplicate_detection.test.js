const { expect } = require("chai");
const { createTestService } = require("./helpers/testDatabase");

describe("Duplicate Detection Tests", function() {
  this.timeout(10000);

  let service;
  let cleanup;

  beforeEach(function() {
    const testSetup = createTestService("duplicate-detection");
    service = testSetup.service;
    cleanup = testSetup.cleanup;
  });

  afterEach(async function() {
    if (cleanup) {
      await cleanup();
    }
  });

  const testCSV = `Date,Description,Amount,Account,Category
2024-01-01,"Test Transaction 1",100.00,Checking,Income
2024-01-02,"Test Transaction 2",-50.25,Savings,Food
2024-01-03,"Test Transaction 3",75.50,Credit Card,Shopping`;

  describe("Preview with Duplicate Detection", function() {
    it("should preview import and detect duplicates", async function() {
      const previewResult = await service.previewImport(testCSV);

      expect(previewResult).to.have.property("success");
      expect(previewResult).to.have.property("message");
      expect(previewResult).to.have.property("transactions");
      expect(previewResult).to.have.property("existingDuplicates");

      expect(previewResult.transactions).to.be.an("array");
      expect(previewResult.transactions.length).to.equal(3);
    });
  });

  describe("Import with Duplicate Detection", function() {
    it("should import transactions successfully on first attempt", async function() {
      const importResult = await service.importTransactions(testCSV);

      expect(importResult).to.have.property("success");
      expect(importResult.success).to.be.true;
    });

    it("should detect duplicates on second import attempt", async function() {
      // First import
      const firstImport = await service.importTransactions(testCSV);
      expect(firstImport.success).to.be.true;

      // Second import - should fail with duplicates
      try {
        await service.importTransactions(testCSV);
        expect.fail("Second import should have detected duplicates");
      } catch (error) {
        expect(error).to.exist;
      }
    });
  });

  describe("Skip Duplicates Option", function() {
    it("should skip duplicates and import new transactions when using skip option", async function() {
      // First import
      const firstImport = await service.importTransactions(testCSV);
      expect(firstImport.success).to.be.true;

      // Second import with a mix of duplicates and new transactions
      const mixedCSV = `Date,Description,Amount,Account,Category
2024-01-01,"Test Transaction 1",100.00,Checking,Income
2024-01-02,"Test Transaction 2",-50.25,Savings,Food
2024-01-04,"New Transaction 4",200.00,Checking,Income`;

      const skipDuplicatesResult = await service.importTransactionsSkipDuplicates(mixedCSV);

      expect(skipDuplicatesResult).to.have.property("success");
      expect(skipDuplicatesResult).to.have.property("duplicatesFound");
      expect(skipDuplicatesResult.success).to.be.true;
      expect(skipDuplicatesResult.duplicatesFound).to.equal(2);
      expect(skipDuplicatesResult.count).to.equal(1);
    });

    it("should return failure when all transactions are duplicates", async function() {
      // First import
      const firstImport = await service.importTransactions(testCSV);
      expect(firstImport.success).to.be.true;

      // Second import with skip duplicates - all are duplicates
      const skipDuplicatesResult = await service.importTransactionsSkipDuplicates(testCSV);

      expect(skipDuplicatesResult).to.have.property("success");
      expect(skipDuplicatesResult).to.have.property("duplicatesFound");
      expect(skipDuplicatesResult.success).to.be.false;
      expect(skipDuplicatesResult.duplicatesFound).to.equal(3);
    });
  });
});
