import { BaseRepository } from "../repositories/BaseRepository";
import { REBUILD_EFFECTIVE_MAPPINGS_SQL } from "./effectiveMappingsSql";

/** Manages the effective_category_mappings cache table as a materialized view */
export class CategoryMappingCache extends BaseRepository {
  /**
   * Refresh the entire cache
   * Call this when categories or category_rule_mappings change
   */
  async refreshCache(): Promise<void> {
    await this.runAsync("BEGIN TRANSACTION;");

    try {
      await this.rebuildCacheInTransaction();
      await this.runAsync("COMMIT;");
    } catch (error) {
      await this.runAsync("ROLLBACK;");
      throw error;
    }
  }

  /** Rebuild the entire cache inside the caller's transaction (SQLite cannot nest BEGIN) */
  async rebuildCacheInTransaction(): Promise<void> {
    await this.runAsync("DELETE FROM effective_category_mappings;");

    await this.runAsync(REBUILD_EFFECTIVE_MAPPINGS_SQL);
  }

  /**
   * Refresh cache for specific categories
   * More efficient when only a few categories changed
   */
  async refreshCategoriesCache(categoryIds: number[]): Promise<void> {
    if (categoryIds.length === 0) return;

    await this.runAsync("BEGIN TRANSACTION;");
    
    try {
      // Delete existing mappings for these categories
      const placeholders = categoryIds.map(() => "?").join(",");
      await this.runAsync(
        `DELETE FROM effective_category_mappings WHERE original_category_id IN (${placeholders});`,
        categoryIds
      );
      
      // Rebuild mappings for affected categories
      await this.runAsync(
        `
        INSERT INTO effective_category_mappings (original_category_id, mapped_rule_category_id)
        WITH RECURSIVE effective_mappings AS (
          SELECT
            c.id as original_category_id,
            c.id as category_id,
            c.parent_id,
            crm.rule_category_id as mapped_rule_id,
            0 as depth
          FROM categories c
          LEFT JOIN category_rule_mappings crm ON c.id = crm.category_id
          WHERE c.id IN (${placeholders})

          UNION ALL

          SELECT
            em.original_category_id,
            p.id as category_id,
            p.parent_id,
            COALESCE(em.mapped_rule_id, crm.rule_category_id) as mapped_rule_id,
            em.depth + 1
          FROM effective_mappings em
          INNER JOIN categories p ON em.parent_id = p.id
          LEFT JOIN category_rule_mappings crm ON p.id = crm.category_id
          WHERE em.mapped_rule_id IS NULL
        )
        SELECT 
          original_category_id,
          MIN(mapped_rule_id) as mapped_rule_category_id
        FROM effective_mappings 
        WHERE mapped_rule_id IS NOT NULL
        GROUP BY original_category_id;
        `,
        categoryIds
      );
      
      await this.runAsync("COMMIT;");
    } catch (error) {
      await this.runAsync("ROLLBACK;");
      throw error;
    }
  }

  /** Get cached mapping for a category */
  async getMappingForCategory(categoryId: number): Promise<number | null> {
    const result = await this.getAsync<{ mapped_rule_category_id: number | null }>(
      "SELECT mapped_rule_category_id FROM effective_category_mappings WHERE original_category_id = ?;",
      [categoryId]
    );
    
    return result?.mapped_rule_category_id ?? null;
  }

  /** Check if cache exists and is populated */
  async isCachePopulated(): Promise<boolean> {
    const result = await this.getAsync<{ count: number }>(
      "SELECT COUNT(*) as count FROM effective_category_mappings;"
    );
    
    return (result?.count ?? 0) > 0;
  }
}
