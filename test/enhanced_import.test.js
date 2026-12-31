const { expect } = require("chai");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const fs = require("fs");

describe("Enhanced Import Functionality Tests", function () {
  this.timeout(10000);

  let service;
  let services;
  let db;
  let dbPath;

  beforeEach(async function () {
    dbPath = getTestDatabasePath("enhanced-import");
    db = DatabaseManager.getTestInstance(dbPath);
    await db.waitUntilReady();
    services = createTestServices(db);
    service = services.transactionService;
  });

  afterEach(async function () {
    if (db) {
      try {
        db.close();
      } catch (e) {
        console.warn("Error closing database:", e.message);
      }
    }
    // Delete the test database file
    if (dbPath && fs.existsSync(dbPath)) {
      try {
        for (let i = 0; i < 5; i++) {
          try {
            fs.unlinkSync(dbPath);
            break;
          } catch (e) {
            if (i === 4) throw e;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
      } catch (e) {
        console.warn(`Failed to delete test database ${dbPath}:`, e.message);
      }
    }
  });

  const mixedCSV = `Date,Description,Amount,Account,Category
2024-10-30,Valid Transaction 1,100.00,Checking,Income
2024-13-01,Invalid date,50.00,Savings,Food
2024-10-29,Invalid amount,not-a-number,Credit Card,Gas
2024-10-28,Valid Transaction 2,-25.50,Savings,Food
,Missing date,75.00,Checking,Entertainment
2024-10-27,Valid Transaction 3,200.00,Checking,Income`;

  describe("Mixed Valid and Invalid Records", function () {
    it("should import only valid records from mixed data", async function () {
      const result = await service.importTransactions(mixedCSV);

      expect(result).to.have.property("count");
      expect(result).to.have.property("invalidRecords");
      expect(result.count).to.be.greaterThan(0);
      expect(result.invalidRecords).to.be.greaterThan(0);
    });
  });

  describe("Re-import with Duplicates", function () {
    it("should detect all duplicates and skip invalid records on re-import", async function () {
      const result1 = await service.importTransactions(mixedCSV);
      expect(result1.count).to.be.greaterThan(0);

      const result2 = await service.importTransactions(mixedCSV);

      expect(result2).to.have.property("duplicatesFound");
      expect(result2).to.have.property("invalidRecords");
      expect(result2.count || 0).to.equal(0);
      expect(result2.duplicatesFound).to.equal(result1.count);
    });
  });

  describe("Overlapping Date Range", function () {
    it("should handle overlapping imports with mix of duplicates and new records", async function () {
      await service.importTransactions(mixedCSV);

      const overlappingCSV = `Date,Description,Amount,Account,Category
2024-10-28,Valid Transaction 2,-25.50,Savings,Food
2024-10-27,Valid Transaction 3,200.00,Checking,Income
2024-10-26,New Valid Transaction 4,150.00,Checking,Shopping
2024-10-25,New Valid Transaction 5,-50.00,Credit Card,Dining
2024-invalid,Invalid date transaction,100.00,Checking,Income`;

      const result = await service.importTransactions(overlappingCSV);

      expect(result).to.have.property("count");
      expect(result).to.have.property("duplicatesFound");
      expect(result).to.have.property("invalidRecords");

      expect(result.count).to.equal(2);
      expect(result.duplicatesFound).to.equal(2);
      expect(result.invalidRecords).to.equal(1);
    });
  });

  describe("All Invalid Records", function () {
    it("should handle CSV with all invalid records", async function () {
      const allInvalidCSV = `Date,Description,Amount,Account,Category
2024-13-01,Invalid date,50.00,Savings,Food
2024-10-29,Invalid amount,not-a-number,Credit Card,Gas
,Missing date,75.00,Checking,Entertainment`;

      const result = await service.importTransactions(allInvalidCSV);

      expect(result.success).to.be.false;
      expect(result.invalidRecords).to.equal(3);
      expect(result.count || 0).to.equal(0);
    });
  });

  describe("Preview with Mixed Data", function () {
    it("should show all records with issues marked in preview", async function () {
      // Import some data first to create duplicates
      await service.importTransactions(mixedCSV);

      const preview = await service.previewImport(mixedCSV);

      expect(preview.validation.totalRows).to.equal(6);
      // After importing, valid records become duplicates, so validRows is 0
      expect(preview.validation.validRows).to.equal(0);
      expect(preview.existingDuplicates).to.equal(3);
      expect(preview.validation.invalidDates).to.be.greaterThan(0);
      expect(preview.validation.invalidAmounts).to.be.greaterThan(0);
      expect(preview.validation.missingRequiredFields).to.be.greaterThan(0);

      const transactionsWithIssues = preview.transactions.filter(
        (t) => t.issues.length > 0,
      );
      expect(transactionsWithIssues.length).to.be.greaterThan(0);
    });
  });

  describe("Automatic Category Creation", function () {
    it("should automatically create categories from imported transactions", async function () {
      const csvContent = `date,account,description,amount,category
2026-01-15,Checking,Grocery Store,-50.00,Groceries
2026-01-16,Checking,Gas Station,-40.00,Pets
2026-01-17,Checking,Restaurant,-30.00,Dining`;

      // A new household starts with the starter categories (#757), Groceries among them
      const categoriesBefore = await db.allAsync("SELECT name FROM categories");
      expect(categoriesBefore.map((c) => c.name)).to.include.members([
        "Income",
        "Expense",
        "Groceries",
      ]);

      // Import transactions
      const result = await service.importTransactions(csvContent);

      // Verify import succeeded
      expect(result.success).to.be.true;
      expect(result.count).to.equal(3);

      // Only the two names the starter set lacks are created; Groceries was already there
      const namesAfter = (
        await db.allAsync("SELECT name FROM categories")
      ).map((c) => c.name);
      expect(namesAfter).to.include.members([
        "Dining",
        "Expense",
        "Groceries",
        "Income",
        "Pets",
      ]);
      expect(namesAfter).to.have.lengthOf(categoriesBefore.length + 2);
    });

    it("should skip creating duplicate categories on subsequent imports", async function () {
      const csvWithCategories = `date,account,description,amount,category
2026-01-15,Checking,First Transaction,-50.00,Groceries
2026-01-16,Checking,Second Transaction,-40.00,Pets
2026-01-17,Checking,Third Transaction,-30.00,Dining`;

      // First import creates categories
      await service.importTransactions(csvWithCategories);

      const categoriesAfterFirst = await db.allAsync(
        "SELECT * FROM categories",
      );

      const csvWithSameCategories = `date,account,description,amount,category
2026-01-18,Checking,Fourth Transaction,-25.00,Groceries
2026-01-19,Checking,Fifth Transaction,-35.00,Dining`;

      // Second import with same categories should not duplicate
      await service.importTransactions(csvWithSameCategories);

      const categoriesAfterSecond = await db.allAsync(
        "SELECT * FROM categories",
      );
      expect(categoriesAfterSecond).to.have.lengthOf(categoriesAfterFirst.length); // Same count
    });

    it("should handle transactions with no category gracefully", async function () {
      const csvContent = `date,account,description,amount,category
2026-01-15,Checking,Some Transaction,-50.00,
2026-01-16,Checking,Another Transaction,-40.00,`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.true;
      expect(result.count).to.equal(2);

      // Rows with no category stay uncategorized: no category row is made for them (#2454)
      const categories = await db.allAsync("SELECT name FROM categories");
      const names = categories.map((c) => c.name);
      expect(names).to.include.members(["Expense", "Income"]);
      expect(names).to.not.include("Uncategorized");
    });

    it("should make transactions immediately queryable after import", async function () {
      const csvContent = `date,account,description,amount,category
2026-01-15,Checking,Grocery Store,-50.00,Groceries`;

      await service.importTransactions(csvContent);

      // Query transactions with category join (mimics real views)
      const transactions = await service.getAllTransactions({
        limit: 10,
        offset: 0,
        sortBy: "date",
        sortOrder: "DESC",
      });

      expect(transactions.transactions).to.have.lengthOf(1);
      expect(transactions.transactions[0].category).to.equal("Groceries");
    });

    it("should include category creation count in success message", async function () {
      const csvContent = `date,account,description,amount,category
2026-01-15,Checking,Paint Shop,-50.00,Home Painting
2026-01-16,Checking,Gas Station,-40.00,Pets`;

      const result = await service.importTransactions(csvContent);

      expect(result.success).to.be.true;
      expect(result.message).to.include("2 transaction(s)");
      expect(result.message).to.include("2 new categor"); // 2 leaf categories (Expense already seeded)
    });
  });
});
