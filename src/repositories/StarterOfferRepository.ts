import { BaseRepository } from "./BaseRepository";
import { DatabaseManager } from "../database/DatabaseManager";
import { CategoryMappingCache } from "../database/CategoryMappingCache";
import {
  ACTIVE_RULE_BUCKETS_SQL,
  ASSUMED_MAPPING_SQL,
  ActiveRuleBucketRow,
  activeRuleBucketIds,
} from "../database/starterCategories";
import { StarterFollows } from "../models/StarterOffer";
import { categoryNameKey } from "../utils/categoryNameKey";

export class StarterOfferRepository extends BaseRepository {
  private mappingCache: CategoryMappingCache;

  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
    this.mappingCache = new CategoryMappingCache(this.db);
  }

  async inTransaction<T>(operations: () => Promise<T>): Promise<T> {
    return this.db.executeTransaction(operations);
  }

  async categoryIdByName(name: string): Promise<number | null> {
    const row = await this.getAsync<{ id: number }>(
      `SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?));`,
      [name],
    );
    return row ? Number(row.id) : null;
  }

  async expenseRootId(): Promise<number | null> {
    const row = await this.getAsync<{ id: number }>(
      `SELECT id FROM categories WHERE parent_id IS NULL AND LOWER(TRIM(name)) = 'expense';`,
    );
    return row ? Number(row.id) : null;
  }

  // Bucket name (lower-cased) to rule category id in the active budget rule, as seeding resolves it.
  async activeBucketIds(): Promise<Map<string, number>> {
    return activeRuleBucketIds(await this.allAsync<ActiveRuleBucketRow>(`${ACTIVE_RULE_BUCKETS_SQL};`));
  }

  async assumeBucket(categoryId: number, ruleCategoryId: number): Promise<void> {
    await this.runAsync(`${ASSUMED_MAPPING_SQL};`, [categoryId, ruleCategoryId]);
  }

  // Each child's own mapping (null when it has none).
  async childBucketIds(parentId: number): Promise<(number | null)[]> {
    const rows = await this.allAsync<{ rule_category_id: number | null }>(
      `SELECT crm.rule_category_id FROM categories c
       LEFT JOIN category_rule_mappings crm ON crm.category_id = c.id
       WHERE c.parent_id = ?;`,
      [parentId],
    );
    return rows.map((row) => (row.rule_category_id === null ? null : Number(row.rule_category_id)));
  }

  // The whole table: a new parent's mapping changes what unmapped descendants inherit. Caller's transaction.
  async rebuildBucketCache(): Promise<void> {
    await this.mappingCache.rebuildCacheInTransaction();
  }

  // The same LOWER(TRIM(...)) match CategoryRepository.propagateRename uses; rules follow by id.
  async followCounts(categoryId: number, name: string): Promise<StarterFollows> {
    const row = await this.getAsync<StarterFollows>(
      `SELECT
         (SELECT COUNT(*) FROM transactions WHERE LOWER(TRIM(category)) = LOWER(TRIM(?))) AS transactions,
         (SELECT COUNT(*) FROM forecasts WHERE LOWER(TRIM(category)) = LOWER(TRIM(?))) AS forecasts,
         (SELECT COUNT(*) FROM category_rules WHERE category_id = ?) AS rules,
         (SELECT COUNT(*) FROM category_reconciliation_notes WHERE LOWER(TRIM(category)) = LOWER(TRIM(?))) AS notes;`,
      [name, name, categoryId, name],
    );
    return {
      transactions: Number(row?.transactions ?? 0),
      forecasts: Number(row?.forecasts ?? 0),
      rules: Number(row?.rules ?? 0),
      notes: Number(row?.notes ?? 0),
    };
  }

  // Name keys of categories with a budget of their own (scenario what-ifs do not cover anything).
  async categoryForecastKeys(): Promise<Set<string>> {
    const rows = await this.allAsync<{ category: string }>(
      `SELECT DISTINCT category FROM forecasts WHERE forecast_type = 'category' AND scenario_id IS NULL;`,
    );
    return new Set(rows.map((row) => categoryNameKey(row.category)));
  }
}
