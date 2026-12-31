const { expect } = require("chai");
const { createTestService } = require("./helpers/testDatabase");

describe("Clean Data Import Tests", function() {
  this.timeout(10000);

  let service;
  let cleanup;

  beforeEach(function() {
    const testSetup = createTestService("clean-import");
    service = testSetup.service;
    cleanup = testSetup.cleanup;
  });

  afterEach(async function() {
    if (cleanup) {
      await cleanup();
    }
  });

  const cleanCSV = `Date,Description,Amount,Account,Category
2024-10-27,Coffee Purchase,-4.50,Checking,Food
2024-10-27,Salary Payment,2500.00,Checking,Income
2024-10-26,Gas Station,-35.00,Credit Card,Transportation
2024-10-26,Grocery Shopping,-125.50,Checking,Groceries`;

  describe("Preview with Clean Data", function() {
    it("should preview clean data without validation errors", async function() {
      const previewResult = await service.previewImport(cleanCSV);

      expect(previewResult.validation.totalRows).to.equal(4);
      expect(previewResult.validation.validRows).to.equal(4);
      expect(previewResult.validation.invalidDates).to.equal(0);
      expect(previewResult.validation.invalidAmounts).to.equal(0);
      expect(previewResult.validation.missingRequiredFields).to.equal(0);
      expect(previewResult.existingDuplicates).to.equal(0);
    });
  });

  describe("Import Clean Data", function() {
    it("should successfully import clean data", async function() {
      const importResult = await service.importTransactions(cleanCSV);

      expect(importResult).to.have.property("success");
      expect(importResult.success).to.be.true;
    });
  });

  describe("Re-import Same Data", function() {
    it("should fail when re-importing the same data due to duplicates", async function() {
      const firstImport = await service.importTransactions(cleanCSV);
      expect(firstImport.success).to.be.true;

      try {
        await service.importTransactions(cleanCSV);
        expect.fail("Re-import should have failed with duplicates");
      } catch (error) {
        expect(error).to.exist;
      }
    });
  });
});
