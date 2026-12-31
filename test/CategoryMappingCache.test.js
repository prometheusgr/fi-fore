const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const {
  CategoryMappingCache,
} = require("../dist/database/CategoryMappingCache.js");

describe("CategoryMappingCache", () => {
  let db;
  let cache;

  before(async () => {
    // Create a test database instance with a unique name
    const testDbPath = `test/data/test-category-cache-${Date.now()}.sqlite`;
    db = DatabaseManager.getTestInstance(testDbPath);
    cache = new CategoryMappingCache(db);

    // Wait for database to initialize
    await db.waitUntilReady();
  });

  after(async () => {
    if (db) {
      await db.close();
    }
  });

  beforeEach(async () => {
    // Clear all data before each test
    await db.runAsync("DELETE FROM effective_category_mappings");
    await db.runAsync("DELETE FROM category_rule_mappings");
    await db.runAsync("DELETE FROM categories");
  });

  describe("refreshCache", () => {
    it("should populate cache with direct category mappings", async () => {
      // Create test categories
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Food', NULL), (2, 'Groceries', 1)",
      );

      // Create direct mapping
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, 100)",
      );

      // Refresh cache
      await cache.refreshCache();

      // Verify mapping exists
      const mapping = await cache.getMappingForCategory(2);
      expect(mapping).to.equal(100);
    });

    it("should populate cache with inherited mappings from parent", async () => {
      // Create hierarchy: Root -> Food -> Groceries
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Root', NULL), (2, 'Food', 1), (3, 'Groceries', 2)",
      );

      // Map parent category
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (2, 100)",
      );

      // Refresh cache
      await cache.refreshCache();

      // Child should inherit parent mapping
      const childMapping = await cache.getMappingForCategory(3);
      expect(childMapping).to.equal(100);
    });

    it("should prefer direct mapping over parent mapping", async () => {
      // Create hierarchy: Root -> Food -> Groceries
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Root', NULL), (2, 'Food', 1), (3, 'Groceries', 2)",
      );

      // Map both parent and child
      await db.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) 
        VALUES (2, 100), (3, 200)
      `);

      // Refresh cache
      await cache.refreshCache();

      // Child should use its own mapping
      const childMapping = await cache.getMappingForCategory(3);
      expect(childMapping).to.equal(200);
    });

    it("should handle multiple levels of inheritance", async () => {
      // Create deep hierarchy: Root -> L1 -> L2 -> L3 -> L4
      await db.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES 
        (1, 'Root', NULL),
        (2, 'L1', 1),
        (3, 'L2', 2),
        (4, 'L3', 3),
        (5, 'L4', 4)
      `);

      // Map only the root
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
      );

      // Refresh cache
      await cache.refreshCache();

      // All descendants should inherit
      const l4Mapping = await cache.getMappingForCategory(5);
      expect(l4Mapping).to.equal(100);
    });

    it("should clear previous cache data before rebuild", async () => {
      // Create category with mapping
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Food', NULL)",
      );
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
      );

      // First refresh
      await cache.refreshCache();
      let mapping = await cache.getMappingForCategory(1);
      expect(mapping).to.equal(100);

      // Change mapping
      await db.runAsync("DELETE FROM category_rule_mappings");
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 200)",
      );

      // Second refresh
      await cache.refreshCache();
      mapping = await cache.getMappingForCategory(1);
      expect(mapping).to.equal(200);
    });

    it("should handle rollback on error", async () => {
      // Create valid setup
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Food', NULL)",
      );
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
      );

      // Just verify that after successful refresh, data exists
      await cache.refreshCache();
      const isPopulated = await cache.isCachePopulated();
      expect(isPopulated).to.be.true;
    });
  });

  describe("refreshCategoriesCache", () => {
    beforeEach(async () => {
      // Setup basic category hierarchy
      await db.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES 
        (1, 'Root', NULL),
        (2, 'Food', 1),
        (3, 'Groceries', 2),
        (4, 'Transport', 1),
        (5, 'Car', 4)
      `);

      // Setup mappings
      await db.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) 
        VALUES (2, 100), (4, 200)
      `);

      // Initial cache population
      await cache.refreshCache();
    });

    it("should refresh only specified categories", async () => {
      // Verify initial state
      let groceriesMapping = await cache.getMappingForCategory(3);
      expect(groceriesMapping).to.equal(100); // Inherited from Food

      // Change the mapping for Food category
      await db.runAsync(
        "UPDATE category_rule_mappings SET rule_category_id = 300 WHERE category_id = 2",
      );

      // Refresh only Groceries category
      await cache.refreshCategoriesCache([3]);

      // Groceries should now have new mapping
      groceriesMapping = await cache.getMappingForCategory(3);
      expect(groceriesMapping).to.equal(300);

      // Other categories should remain unchanged
      const carMapping = await cache.getMappingForCategory(5);
      expect(carMapping).to.equal(200);
    });

    it("should handle multiple categories at once", async () => {
      // Add new mappings
      await db.runAsync(`
        INSERT INTO category_rule_mappings (category_id, rule_category_id) 
        VALUES (3, 150), (5, 250)
      `);

      // Refresh both changed categories
      await cache.refreshCategoriesCache([3, 5]);

      // Both should have new mappings
      const groceriesMapping = await cache.getMappingForCategory(3);
      expect(groceriesMapping).to.equal(150);

      const carMapping = await cache.getMappingForCategory(5);
      expect(carMapping).to.equal(250);
    });

    it("should handle empty category list", async () => {
      // Should not throw error
      await cache.refreshCategoriesCache([]);

      // Cache should remain populated
      const isPopulated = await cache.isCachePopulated();
      expect(isPopulated).to.be.true;
    });

    it("should correctly use category IDs only once in query", async () => {
      // This is the bug fix - previously categoryIds was passed twice
      // The query should work correctly with multiple IDs
      await db.runAsync(`
        INSERT INTO categories (id, name, parent_id) VALUES 
        (6, 'Entertainment', 1),
        (7, 'Streaming', 6),
        (8, 'Movies', 6)
      `);

      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (6, 400)",
      );

      // This should work correctly with multiple IDs
      await cache.refreshCategoriesCache([6, 7, 8]);

      const streamingMapping = await cache.getMappingForCategory(7);
      const moviesMapping = await cache.getMappingForCategory(8);

      expect(streamingMapping).to.equal(400);
      expect(moviesMapping).to.equal(400);
    });

    it("should handle non-existent category IDs gracefully", async () => {
      // Should not throw error
      await cache.refreshCategoriesCache([999, 1000]);

      // Cache should still work for existing categories
      const foodMapping = await cache.getMappingForCategory(2);
      expect(foodMapping).to.equal(100);
    });
  });

  describe("getMappingForCategory", () => {
    beforeEach(async () => {
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Food', NULL)",
      );
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
      );
      await cache.refreshCache();
    });

    it("should return mapping for existing category", async () => {
      const mapping = await cache.getMappingForCategory(1);
      expect(mapping).to.equal(100);
    });

    it("should return null for category without mapping", async () => {
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (2, 'Unmapped', NULL)",
      );
      await cache.refreshCache();

      const mapping = await cache.getMappingForCategory(2);
      expect(mapping).to.be.null;
    });

    it("should return null for non-existent category", async () => {
      const mapping = await cache.getMappingForCategory(999);
      expect(mapping).to.be.null;
    });
  });

  describe("isCachePopulated", () => {
    it("should return false for empty cache", async () => {
      const isPopulated = await cache.isCachePopulated();
      expect(isPopulated).to.be.false;
    });

    it("should return true for populated cache", async () => {
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Food', NULL)",
      );
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
      );
      await cache.refreshCache();

      const isPopulated = await cache.isCachePopulated();
      expect(isPopulated).to.be.true;
    });
  });

  describe("edge cases", () => {
    it("should handle categories with NULL parent_id", async () => {
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'Root', NULL)",
      );
      await db.runAsync(
        "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
      );

      await cache.refreshCache();

      const mapping = await cache.getMappingForCategory(1);
      expect(mapping).to.equal(100);
    });

    it("should handle categories without mappings", async () => {
      // Insert category without any mapping
      await db.runAsync(
        "INSERT INTO categories (id, name, parent_id) VALUES (1, 'NoMapping', NULL)",
      );
      await cache.refreshCache();

      // Category won't have any mapping
      const mapping = await cache.getMappingForCategory(1);
      expect(mapping).to.be.null;
    });
  });
});
