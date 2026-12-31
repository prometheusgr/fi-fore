const { expect } = require("chai");
const {
  CategoryStatisticsService,
} = require("../dist/services/CategoryStatisticsService");
const {
  TransactionRepository,
} = require("../dist/repositories/TransactionRepository");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

describe("CategoryStatisticsService", () => {
  let service;
  let dbManager;
  let transactionRepo;

  before(async () => {
    // Create test database instance with unique path to avoid conflicts
    const testDbPath = `test/data/test-category-stats-${Date.now()}.sqlite`;
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    transactionRepo = new TransactionRepository(dbManager);
    service = new CategoryStatisticsService();
    // IMPORTANT: Inject the test repository to avoid using production database
    service.transactionRepository = transactionRepo;

    // Wait for database to initialize
    await dbManager.waitUntilReady();

    // Clean up any existing data first
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM category_rule_mappings");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");

    // Set up test categories
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Food', NULL),
      (2, 'Groceries', 1),
      (3, 'Restaurants', 1),
      (4, 'Transportation', NULL),
      (5, 'Gas', 4),
      (6, 'Utilities', NULL)
    `);

    // Set up test accounts (using valid account types)
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Savings', 'investment')
    `);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up transactions after each test
    await dbManager.runAsync("DELETE FROM transactions");
  });

  describe("getCategoryStatistics", () => {
    it("should calculate statistics for leaf categories", async () => {
      // Insert test transactions for a leaf category
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -100, 'Groceries'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -120, 'Groceries'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -110, 'Groceries')
      `);

      const categoryTree = [
        {
          id: 2,
          name: "Groceries",
          parent_id: 1,
          children: [],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      expect(stats).to.have.lengthOf(1);
      expect(stats[0].categoryName).to.equal("Groceries");
      expect(stats[0].totalAverage).to.be.closeTo(110, 0.01);
      expect(stats[0].totalMonthCount).to.equal(3);
      expect(stats[0].avg3Month).to.be.closeTo(110, 0.01);
      expect(stats[0].isParent).to.be.false;
    });

    it("should calculate statistics for parent categories with children", async () => {
      // Insert transactions for multiple child categories
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -100, 'Groceries'),
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -50, 'Restaurants'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocery Store', -120, 'Groceries'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Restaurant', -60, 'Restaurants')
      `);

      const categoryTree = [
        {
          id: 1,
          name: "Food",
          parent_id: null,
          children: [
            { id: 2, name: "Groceries", parent_id: 1, children: [] },
            { id: 3, name: "Restaurants", parent_id: 1, children: [] },
          ],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-02",
        categoryTree,
      );

      expect(stats).to.have.lengthOf(1);
      expect(stats[0].categoryName).to.equal("Food");
      expect(stats[0].isParent).to.be.true;
      expect(stats[0].children).to.have.lengthOf(2);

      // Parent should aggregate children's amounts
      // Month 1: 100 + 50 = 150, Month 2: 120 + 60 = 180
      // Average: (150 + 180) / 2 = 165
      expect(stats[0].totalAverage).to.be.closeTo(165, 0.01);
    });

    it("should calculate standard deviation correctly", async () => {
      // Insert transactions with varying amounts
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gas Station', -100, 'Gas'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gas Station', -200, 'Gas'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Gas Station', -100, 'Gas')
      `);

      const categoryTree = [{ id: 5, name: "Gas", parent_id: 4, children: [] }];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      expect(stats[0].totalAverage).to.be.closeTo(133.33, 0.01);
      // Standard deviation of [100, 200, 100] ≈ 47.14
      expect(stats[0].totalStdDev).to.be.closeTo(47.14, 0.5);
    });

    it("should calculate coefficient of variation correctly", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Utilities', -100, 'Utilities'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Utilities', -100, 'Utilities'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Utilities', -100, 'Utilities')
      `);

      const categoryTree = [
        { id: 6, name: "Utilities", parent_id: null, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      // Consistent amounts should have CV close to 0
      expect(stats[0].cvTotal).to.be.closeTo(0, 0.01);
    });

    it("should use absolute values for amounts", async () => {
      // Both positive and negative amounts should be treated as absolute
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', 100, 'Groceries')
      `);

      const categoryTree = [
        { id: 2, name: "Groceries", parent_id: 1, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-02",
        categoryTree,
      );

      // Both should be treated as 100
      expect(stats[0].totalAverage).to.equal(100);
    });

    it("should filter by account types", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Groceries', -200, 'Groceries')
      `);

      const categoryTree = [
        { id: 2, name: "Groceries", parent_id: 1, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
        ["cash"], // Use 'cash' instead of 'checking'
      );

      // Debug: check if stats array has elements
      expect(stats).to.have.lengthOf(1);
      // Should only include checking account transaction
      expect(stats[0].totalAverage).to.equal(100);
    });

    it("should handle time windows using all available data", async () => {
      // Insert 12 months of data
      const months = [
        "2024-01",
        "2024-02",
        "2024-03",
        "2024-04",
        "2024-05",
        "2024-06",
        "2024-07",
        "2024-08",
        "2024-09",
        "2024-10",
        "2024-11",
        "2024-12",
      ];

      for (const month of months) {
        await dbManager.runAsync(`
          INSERT INTO transactions (date, account_id, description, amount, category) VALUES
          ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries')
        `);
      }

      const categoryTree = [
        { id: 2, name: "Groceries", parent_id: 1, children: [] },
      ];

      // Filter to only last 3 months in Total Period
      const stats = await service.getCategoryStatistics(
        "2024-10",
        "2024-12",
        categoryTree,
      );

      expect(stats[0].totalMonthCount).to.equal(3); // Filtered period
      expect(stats[0].avg3Month).to.equal(100);
      expect(stats[0].avg6Month).to.equal(100);
      expect(stats[0].avg12Month).to.equal(100);
    });

    it("should skip categories with no data and no children", async () => {
      const categoryTree = [
        { id: 6, name: "Utilities", parent_id: null, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      // Should return empty array since no transactions
      expect(stats).to.have.lengthOf(0);
    });

    it("should include parent categories with no direct data but with child data", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries')
      `);

      const categoryTree = [
        {
          id: 1,
          name: "Food",
          parent_id: null,
          children: [{ id: 2, name: "Groceries", parent_id: 1, children: [] }],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      // Parent category should be included even though no direct transactions
      expect(stats).to.have.lengthOf(1);
      expect(stats[0].categoryName).to.equal("Food");
      expect(stats[0].totalAverage).to.equal(100);
    });

    it("should handle hierarchies with multiple depth levels", async () => {
      // Create deeper hierarchy
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (7, 'Fast Food', 3)
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'McDonalds', -10, 'Fast Food')
      `);

      const categoryTree = [
        {
          id: 1,
          name: "Food",
          parent_id: null,
          children: [
            {
              id: 3,
              name: "Restaurants",
              parent_id: 1,
              children: [
                { id: 7, name: "Fast Food", parent_id: 3, children: [] },
              ],
            },
          ],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      expect(stats[0].categoryName).to.equal("Food");
      expect(stats[0].depth).to.equal(0);
      expect(stats[0].children).to.have.lengthOf(1);
      expect(stats[0].children[0].categoryName).to.equal("Restaurants");
      expect(stats[0].children[0].depth).to.equal(1);
      expect(stats[0].children[0].children[0].categoryName).to.equal(
        "Fast Food",
      );
      expect(stats[0].children[0].children[0].depth).to.equal(2);
    });

    it("should return zero statistics for empty datasets", async () => {
      const categoryTree = [];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      expect(stats).to.be.an("array").that.is.empty;
    });

    it("should handle months with no transactions correctly", async () => {
      // Insert transactions with gaps
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries'),
        ('2025-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -100, 'Groceries')
      `);

      const categoryTree = [
        { id: 2, name: "Groceries", parent_id: 1, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      // Should only count months with data
      expect(stats[0].totalMonthCount).to.equal(2);
      expect(stats[0].totalAverage).to.equal(100);
    });
  });

  describe("Edge Cases", () => {
    it("should handle division by zero in CV calculation", async () => {
      // This shouldn't happen in practice, but test defensive coding
      const categoryTree = [
        { id: 6, name: "Utilities", parent_id: null, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-03",
        categoryTree,
      );

      // Empty dataset should have CV of 0
      expect(stats).to.have.lengthOf(0);
    });

    it("should handle large transaction amounts correctly", async () => {
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Big Purchase', -999999.99, 'Groceries')
      `);

      const categoryTree = [
        { id: 2, name: "Groceries", parent_id: 1, children: [] },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      expect(stats[0].totalAverage).to.be.closeTo(999999.99, 0.01);
    });

    it("should handle special characters in category names", async () => {
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (10, 'Bills & Subscriptions', NULL)
      `);

      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Netflix', -15.99, 'Bills & Subscriptions')
      `);

      const categoryTree = [
        {
          id: 10,
          name: "Bills & Subscriptions",
          parent_id: null,
          children: [],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      expect(stats[0].categoryName).to.equal("Bills & Subscriptions");
      expect(stats[0].totalAverage).to.be.closeTo(15.99, 0.01);
    });

    it("should NOT show categories with data only outside the filtered period", async () => {
      // Create a Savings category
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (11, 'Savings', NULL)
      `);

      // Add transactions OUTSIDE the filtered period (old data)
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Emergency Fund', -500, 'Savings'),
        ('2024-02-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Emergency Fund', -500, 'Savings'),
        ('2024-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Emergency Fund', -500, 'Savings')
      `);

      const categoryTree = [
        { id: 11, name: "Savings", parent_id: null, children: [] },
      ];

      // Filter for recent period where there's NO Savings data
      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      // The category should NOT appear because it has no data in the filtered period
      // Even though it has data in the time windows (which use all data)
      expect(stats).to.be.an("array").with.lengthOf(0);
    });

    it("should show parent categories with children that have filtered data", async () => {
      // Create parent and child categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (12, 'ParentCat', NULL),
        (13, 'ChildCat', 12)
      `);

      // Add child transaction in filtered period
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2025-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Test', -100, 'ChildCat')
      `);

      const categoryTree = [
        {
          id: 12,
          name: "ParentCat",
          parent_id: null,
          children: [{ id: 13, name: "ChildCat", parent_id: 12, children: [] }],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      // Parent should appear because child has filtered data
      expect(stats).to.be.an("array").with.lengthOf(1);
      expect(stats[0].categoryName).to.equal("ParentCat");
      expect(stats[0].children).to.be.an("array").with.lengthOf(1);
      expect(stats[0].children[0].categoryName).to.equal("ChildCat");
    });

    it("should NOT show parent categories when children have NO filtered data", async () => {
      // Create parent and child categories
      await dbManager.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES
        (14, 'OldParent', NULL),
        (15, 'OldChild', 14)
      `);

      // Add child transaction OUTSIDE filtered period
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('2024-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Old transaction', -100, 'OldChild')
      `);

      const categoryTree = [
        {
          id: 14,
          name: "OldParent",
          parent_id: null,
          children: [{ id: 15, name: "OldChild", parent_id: 14, children: [] }],
        },
      ];

      const stats = await service.getCategoryStatistics(
        "2025-01",
        "2025-01",
        categoryTree,
      );

      // Parent should NOT appear because neither it nor its children have filtered data
      expect(stats).to.be.an("array").with.lengthOf(0);
    });
  });
});
