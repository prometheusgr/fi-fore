const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const { CategoryRepository } = require("../dist/repositories/CategoryRepository.js");
const {
  EFFECTIVE_BUCKET_CTES,
} = require("../dist/repositories/effectiveBucketSql.js");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Moving a category refreshes its descendants' bucket cache (#932)", function () {
  this.timeout(15000);

  let db;
  let repo;

  before(async () => {
    db = DatabaseManager.getTestInstance(
      getTestDatabasePath("category-move-descendants-cache"),
    );
    await db.waitUntilReady();
    repo = new CategoryRepository(db);
  });

  after(async () => {
    if (db) await db.close();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM effective_category_mappings");
    await db.runAsync("DELETE FROM category_rule_mappings");
    await db.runAsync("DELETE FROM categories");
    // Mapped (id 1) and unmapped (id 2) roots; C (3) under unmapped root with child K (4)
    await db.runAsync(
      `INSERT INTO categories (id, name, parent_id) VALUES
         (1, 'Mapped', NULL), (2, 'Unmapped', NULL), (3, 'C', 2), (4, 'K', 3)`,
    );
    await db.runAsync(
      "INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES (1, 100)",
    );
    await repo.mappingCache.refreshCache();
  });

  async function liveBucket(categoryId) {
    const row = await db.getAsync(
      `WITH RECURSIVE ${EFFECTIVE_BUCKET_CTES}
       SELECT mapped_rule_id FROM effective_mappings WHERE original_category_id = ?`,
      [categoryId],
    );
    return row ? Number(row.mapped_rule_id) : null;
  }

  async function cachedBucket(categoryId) {
    const row = await db.getAsync(
      "SELECT mapped_rule_category_id FROM effective_category_mappings WHERE original_category_id = ?",
      [categoryId],
    );
    return row ? Number(row.mapped_rule_category_id) : null;
  }

  it("updateCategoryParent: children follow the new ancestor", async () => {
    await repo.updateCategoryParent(3, 1);

    expect(await liveBucket(4)).to.equal(100);
    expect(await cachedBucket(4), "cache vs live").to.equal(await liveBucket(4));
  });

  it("updateCategory: children follow the new ancestor", async () => {
    await repo.updateCategory(3, "C", 1, 0);

    expect(await liveBucket(4)).to.equal(100);
    expect(await cachedBucket(4), "cache vs live").to.equal(await liveBucket(4));
  });
});
