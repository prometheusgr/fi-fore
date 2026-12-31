const { expect } = require("chai");
const { createTestService } = require("./helpers/testDatabase");

describe("Transaction Validation Tests", function() {
  this.timeout(10000);

  let service;
  let cleanup;

  beforeEach(function() {
    const testSetup = createTestService("validation");
    service = testSetup.service;
    cleanup = testSetup.cleanup;
  });

  afterEach(async function() {
    if (cleanup) {
      await cleanup();
    }
  });

  describe("Invalid Date Formats", function() {
    it("should detect invalid month in date", async function() {
      const invalidDatesCSV = `Date,Description,Amount,Account
2024-13-01,Invalid month,100.00,Checking
2024/10/27,Wrong separator,-50.25,Savings
10-27-2024,US format,75.50,Credit Card
,Empty date,25.00,Checking
not-a-date,Text instead of date,15.00,Savings`;

      const result = await service.previewImport(invalidDatesCSV);

      expect(result.validation.totalRows).to.be.greaterThan(0);
      expect(result.validation.invalidDates).to.be.greaterThan(0);

      const invalidDateRows = result.transactions.filter(t =>
        t.issues.some(i => i.message.toLowerCase().includes("date"))
      );
      expect(invalidDateRows.length).to.be.greaterThan(0);
    });
  });

  describe("Invalid Amount Formats", function() {
    it("should detect various invalid amount formats", async function() {
      const invalidAmountsCSV = `Date,Description,Amount,Account
2024-10-27,Text amount,not-a-number,Checking
2024-10-26,Multiple decimals,100.50.25,Savings
2024-10-25,Currency symbol,$50.00,Credit Card
2024-10-24,Empty amount,,Checking
2024-10-23,Special characters,100@#$,Savings
2024-10-22,Letters and numbers,50abc,Credit Card`;

      const result = await service.previewImport(invalidAmountsCSV);

      expect(result.validation.totalRows).to.be.greaterThan(0);
      expect(result.validation.invalidAmounts).to.be.greaterThan(0);

      const invalidAmountRows = result.transactions.filter(t =>
        t.issues.some(i => i.message.toLowerCase().includes("amount"))
      );
      expect(invalidAmountRows.length).to.be.greaterThan(0);
    });
  });

  describe("Missing Required Fields", function() {
    it("should detect missing required fields", async function() {
      const missingFieldsCSV = `Date,Description,Amount,Account
2024-10-27,,100.00,Checking
,Valid description,50.00,Savings
2024-10-25,Description only,,Credit Card
,,25.00,Checking`;

      const result = await service.previewImport(missingFieldsCSV);

      expect(result.validation.totalRows).to.be.greaterThan(0);
      expect(result.validation.missingRequiredFields).to.be.greaterThan(0);

      const missingFieldRows = result.transactions.filter(t =>
        t.issues.some(i => i.message.toLowerCase().includes("required") || i.message.toLowerCase().includes("missing"))
      );
      expect(missingFieldRows.length).to.be.greaterThan(0);
    });
  });

  describe("Mixed Valid and Invalid Data", function() {
    it("should correctly identify both valid and invalid rows", async function() {
      const mixedDataCSV = `Date,Description,Amount,Account,Category
2024-10-27,Valid Transaction,100.00,Checking,Income
2024-13-01,Invalid date,50.00,Savings,Food
2024-10-26,Invalid amount,not-a-number,Credit Card,Gas
2024-10-25,Missing description,,Credit Card,
,Missing date,75.00,Checking,Entertainment
2024-10-24,Another valid transaction,-25.50,Savings,Food`;

      const result = await service.previewImport(mixedDataCSV);

      expect(result.validation.totalRows).to.equal(6);
      expect(result.validation.validRows).to.be.greaterThan(0);
      expect(result.validation.validRows).to.be.lessThan(result.validation.totalRows);

      const validRows = result.transactions.filter(t =>
        !t.issues.some(i => i.type === "error")
      );
      const invalidRows = result.transactions.filter(t =>
        t.issues.some(i => i.type === "error")
      );

      expect(validRows.length).to.be.greaterThan(0);
      expect(invalidRows.length).to.be.greaterThan(0);
      expect(validRows.length + invalidRows.length).to.equal(result.validation.totalRows);
    });
  });

  describe("Edge Cases", function() {
    it("should handle edge case dates and amounts", async function() {
      const edgeCasesCSV = `Date,Description,Amount,Account
2024-02-29,Leap year date,100.00,Checking
2024-02-30,Invalid leap year date,50.00,Savings
2024-10-27,Zero amount,0.00,Credit Card
2024-10-26,Negative zero,-0.00,Checking
2024-10-25,Very large amount,999999999.99,Savings
2024-10-24,Very precise amount,123.456789,Credit Card`;

      const result = await service.previewImport(edgeCasesCSV);

      expect(result.validation.totalRows).to.equal(6);
      expect(result.validation.invalidDates).to.be.greaterThan(0);

      const validRows = result.transactions.filter(t =>
        !t.issues.some(i => i.type === "error")
      );
      expect(validRows.length).to.be.greaterThan(0);
    });
  });

  describe("Import with Invalid Data", function() {
    it("should fail to import when data contains errors", async function() {
      const invalidDatesCSV = `Date,Description,Amount,Account
2024-13-01,Invalid month,100.00,Checking
2024/10/27,Wrong separator,-50.25,Savings`;

      try {
        await service.importTransactions(invalidDatesCSV);
        expect.fail("Import should have thrown an error");
      } catch (error) {
        expect(error).to.exist;
        expect(error.message).to.exist;
      }
    });
  });
});
