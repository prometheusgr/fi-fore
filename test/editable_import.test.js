const { expect } = require("chai");
const { createTestService } = require("./helpers/testDatabase");

describe("Editable Import Functionality Tests", function() {
  this.timeout(10000);

  let service;
  let cleanup;

  beforeEach(function() {
    const testSetup = createTestService("editable-import");
    service = testSetup.service;
    cleanup = testSetup.cleanup;
  });

  afterEach(async function() {
    if (cleanup) {
      await cleanup();
    }
  });

  const testCSV = `Date,Description,Amount,Account,Category
2024-10-30,Valid Transaction 1,100.00,Checking,Income
2024-10-29,Amount with percent,25%,Savings,Food
2024-invalid-date,Invalid Date Transaction,50.00,Credit Card,Gas
2024-10-27,Amount with dollar,$75.50,Checking,Shopping
,Missing Date,100.00,Savings,Entertainment
2024-10-26,Valid Transaction 2,-45.00,Credit Card,Dining`;

  describe("Preview with Multiple Validation Errors", function() {
    it("should detect and report all validation errors", async function() {
      const preview = await service.previewImport(testCSV);

      expect(preview.validation.totalRows).to.be.greaterThan(0);
      expect(preview.validation.validRows).to.be.greaterThan(0);
      expect(preview.validation.invalidDates).to.be.greaterThan(0);
      expect(preview.validation.invalidAmounts).to.be.greaterThan(0);
      expect(preview.validation.missingRequiredFields).to.be.greaterThan(0);

      const invalidTransactions = preview.transactions.filter((t) =>
        t.issues.some((issue) => issue.type === "error")
      );

      expect(invalidTransactions.length).to.be.greaterThan(0);
    });
  });

  describe("Import After Fixing Invalid Records", function() {
    it("should successfully import all records after fixing validation errors", async function() {
      const fixedCSV = `Date,Description,Amount,Account,Category
2024-10-30,Valid Transaction 1,100.00,Checking,Income
2024-10-29,Amount with percent,25.00,Savings,Food
2024-10-28,Invalid Date Transaction,50.00,Credit Card,Gas
2024-10-27,Amount with dollar,75.50,Checking,Shopping
2024-10-25,Missing Date,100.00,Savings,Entertainment
2024-10-26,Valid Transaction 2,-45.00,Credit Card,Dining`;

      const result = await service.importTransactions(fixedCSV);

      expect(result.success).to.be.true;
      expect(result.count).to.equal(6);
      expect(result.invalidRecords || 0).to.equal(0);
      expect(result.duplicatesFound || 0).to.equal(0);
    });
  });

  describe("Import with Mixed Valid/Invalid After Editing", function() {
    it("should handle partially fixed CSV with some records still invalid", async function() {
      // First import valid records
      const fixedCSV = `Date,Description,Amount,Account,Category
2024-10-30,Valid Transaction 1,100.00,Checking,Income
2024-10-29,Amount with percent,25.00,Savings,Food
2024-10-28,Invalid Date Transaction,50.00,Credit Card,Gas
2024-10-27,Amount with dollar,75.50,Checking,Shopping
2024-10-25,Missing Date,100.00,Savings,Entertainment
2024-10-26,Valid Transaction 2,-45.00,Credit Card,Dining`;

      await service.importTransactions(fixedCSV);

      // Now try partially fixed CSV with duplicates and one still invalid
      const partiallyFixedCSV = `Date,Description,Amount,Account,Category
2024-10-30,Valid Transaction 1,100.00,Checking,Income
2024-10-29,Amount with percent,25.00,Savings,Food
2024-still-invalid,Still Invalid Date,50.00,Credit Card,Gas
2024-10-27,Amount with dollar,75.50,Checking,Shopping
2024-10-25,Missing Date,100.00,Savings,Entertainment
2024-10-26,Valid Transaction 2,-45.00,Credit Card,Dining`;

      const result = await service.importTransactions(partiallyFixedCSV);

      expect(result).to.have.property("count");
      expect(result).to.have.property("invalidRecords");
      expect(result).to.have.property("duplicatesFound");

      // Should have duplicates from previous import and one invalid record
      expect(result.duplicatesFound).to.be.greaterThan(0);
      expect(result.invalidRecords).to.be.greaterThan(0);
      expect(result.count || 0).to.equal(0);
    });
  });
});
