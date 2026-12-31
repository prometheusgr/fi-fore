import { Category, CategoryWithPath } from "../models/Category";
import { DatabaseManager } from "../database/DatabaseManager";
import { BaseRepository } from "./BaseRepository";
import { CategoryMappingCache } from "../database/CategoryMappingCache";
import { EFFECTIVE_BUCKET_ROWS_SQL } from "./effectiveBucketSql";
import { EffectiveBucketRow } from "../services/effectiveBucket";
import { starterAliasTarget } from "../services/defaultCategoryBuckets";
import { categoryNameKey, categoryNamesByKey, rootSpelling } from "../utils/categoryNameKey";
import { uncategorizedSql } from "../utils/CategoryClassificationUtils";
import { CategoryRemovalRepository } from "./CategoryRemovalRepository";
import { NOTE_MERGE_SEPARATOR } from "./noteMerge";

export interface SyncedCategory {
  id: number;
  name: string;
  isIncome: boolean;
}

export interface CategorySyncResult {
  // Includes any Income/Expense roots created on demand.
  addedCount: number;
  created: SyncedCategory[];
}

// One row per charge and category name it holds: filed on it (filed = 1) or a rule moved it out of it. The page and the delete check both read this.
const CHARGE_HOLDS = `
  SELECT LOWER(TRIM(category)) AS name, date, 1 AS filed FROM transactions WHERE category IS NOT NULL
  UNION ALL
  SELECT LOWER(TRIM(pre_rule_category)) AS name, date, 0 AS filed FROM transactions
  WHERE pre_rule_category IS NOT NULL AND LOWER(TRIM(pre_rule_category)) IS NOT LOWER(TRIM(category))`;

export interface CategoryListOptions {
  usage?: boolean;
}

export class CategoryRepository extends BaseRepository {
  private mappingCache: CategoryMappingCache;
  readonly removals: CategoryRemovalRepository;

  async effectiveBucketRows(): Promise<EffectiveBucketRow[]> {
    return this.allAsync<EffectiveBucketRow>(`${EFFECTIVE_BUCKET_ROWS_SQL};`);
  }

  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
    this.mappingCache = new CategoryMappingCache(this.db);
    this.removals = new CategoryRemovalRepository(this.db);
  }

  /** Get all categories */
  async getAllCategories(): Promise<Category[]> {
    try {
      const rows = await this.allAsync<Category>(`
        SELECT id, name, parent_id, sort_order, created_at, updated_at
        FROM categories
        ORDER BY sort_order, name;
      `);

      return rows.map((row) => ({
        ...row,
        id: Number(row.id),
        parent_id: row.parent_id ? Number(row.parent_id) : null,
        sort_order: Number(row.sort_order || 0),
      }));
    } catch (err) {
      // Fallback if sort_order column doesn't exist yet
      if (err instanceof Error && err.message.includes("does not have a column")) {
        console.warn("sort_order column not found, using fallback query");
        const rows = await this.allAsync<Category>(`
          SELECT id, name, parent_id, created_at, updated_at
          FROM categories
          ORDER BY name;
        `);

        return rows.map((row) => ({
          ...row,
          id: Number(row.id),
          parent_id: row.parent_id ? Number(row.parent_id) : null,
          sort_order: 0,
        }));
      }
      throw err;
    }
  }

  /** Per category name, charges filed on it and charges that hold it, which also counts those a rule moved out and Undo would restore (#2519). */
  private async categoryUsage(): Promise<Map<string, { charges: number; held: number; lastCharge: string | null }>> {
    const rows = await this.allAsync<{ name: string; charges: number; held: number; last_charge: string | null }>(
      `SELECT name, SUM(filed) AS charges, COUNT(*) AS held, MAX(CASE WHEN filed = 1 THEN date END) AS last_charge
       FROM (${CHARGE_HOLDS}) GROUP BY name;`,
    );
    return new Map(rows.map((row) => [row.name, { charges: Number(row.charges), held: Number(row.held), lastCharge: row.last_charge }]));
  }

  private async planItemUsage(): Promise<Map<string, number>> {
    const rows = await this.allAsync<{ name: string; items: number }>(
      `SELECT LOWER(TRIM(category)) AS name, COUNT(*) AS items FROM forecasts GROUP BY LOWER(TRIM(category));`,
    );
    return new Map(rows.map((row) => [row.name, Number(row.items)]));
  }

  /** Plan items (`forecasts`) that name this category, ignoring case and spaces (#2521) */
  async getCategoryPlanItemCount(categoryName: string): Promise<number> {
    const result = await this.allAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM forecasts WHERE LOWER(TRIM(category)) = LOWER(TRIM(?));`,
      [categoryName],
    );
    return Number(result[0]?.count || 0);
  }

  /** Get all categories with their full paths; `usage` adds the charge and plan item counts, one scan of every charge (#2522) */
  async getAllCategoriesWithPaths({ usage: withUsage = false }: CategoryListOptions = {}): Promise<CategoryWithPath[]> {
    const [categories, usage, planItems] = await Promise.all([
      this.getAllCategories(),
      withUsage ? this.categoryUsage() : null,
      withUsage ? this.planItemUsage() : null,
    ]);
    const categoryMap = new Map<number, Category>();

    categories.forEach((cat) => categoryMap.set(cat.id, cat));

    return categories
      .map((cat) => {
        const path = this.buildCategoryPath(cat, categoryMap);
        const depth = this.getCategoryDepth(cat, categoryMap);
        if (!usage || !planItems) return { ...cat, path, depth };
        const key = cat.name.trim().toLowerCase();
        const used = usage.get(key);
        return {
          ...cat,
          path,
          depth,
          charges: used?.charges ?? 0,
          heldCharges: used?.held ?? 0,
          lastCharge: used?.lastCharge ?? null,
          planItems: planItems.get(key) ?? 0,
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Build the full category path (e.g., "Parent > Child > Grandchild") */
  private buildCategoryPath(
    category: Category,
    categoryMap: Map<number, Category>,
  ): string {
    const path: string[] = [category.name];
    let current = category;

    // Traverse up the hierarchy
    while (current.parent_id) {
      const parent = categoryMap.get(current.parent_id);
      if (!parent) break;
      path.unshift(parent.name);
      current = parent;
    }

    return path.join(" > ");
  }

  /** Get the depth of a category in the hierarchy (0 for root categories) */
  private getCategoryDepth(
    category: Category,
    categoryMap: Map<number, Category>,
  ): number {
    let depth = 0;
    let current = category;

    while (current.parent_id) {
      const parent = categoryMap.get(current.parent_id);
      if (!parent) break;
      depth++;
      current = parent;
    }

    return depth;
  }

  /** Get a category by ID */
  async getCategoryById(id: number): Promise<Category | null> {
    const rows = await this.allAsync<Category>(
      `SELECT id, name, parent_id, sort_order, created_at, updated_at
       FROM categories
       WHERE id = ?;`,
      [id],
    );

    if (rows.length === 0) return null;

    return {
      ...rows[0],
      id: Number(rows[0].id),
      parent_id: rows[0].parent_id ? Number(rows[0].parent_id) : null,
      sort_order: Number(rows[0].sort_order || 0),
    };
  }

  async getCategoryNames(): Promise<string[]> {
    const rows = await this.allAsync<{ name: string }>(
      `SELECT name FROM categories;`,
    );
    return rows.map((r) => r.name);
  }

  /** Get a category by name */
  async getCategoryByName(name: string): Promise<Category | null> {
    const rows = await this.allAsync<Category>(
      `SELECT id, name, parent_id, sort_order, created_at, updated_at
       FROM categories
       WHERE LOWER(TRIM(name)) = LOWER(TRIM(?));`,
      [name],
    );

    if (rows.length === 0) return null;

    return {
      ...rows[0],
      id: Number(rows[0].id),
      parent_id: rows[0].parent_id ? Number(rows[0].parent_id) : null,
      sort_order: Number(rows[0].sort_order || 0),
    };
  }

  /** Create a new category */
  async createCategory(
    name: string,
    parentId: number | null = null,
    sortOrder: number = 0,
  ): Promise<number> {
    const result = await this.allAsync<{ id: number }>(
      `INSERT INTO categories (name, parent_id, sort_order, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP) RETURNING id;`,
      [name, parentId, sortOrder],
    );

    const newId = Number(result[0].id);

    // Refresh cache for the new category
    await this.mappingCache.refreshCategoriesCache([newId]);

    return newId;
  }

  // Last among its siblings. The caller's transaction owns the cache refresh (SQLite cannot nest BEGIN).
  async insertCategoryInTransaction(name: string, parentId: number): Promise<number> {
    const rows = await this.allAsync<{ id: number }>(
      `INSERT INTO categories (name, parent_id, sort_order, updated_at)
       VALUES (?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM categories WHERE parent_id = ?), 0), CURRENT_TIMESTAMP)
       RETURNING id;`,
      [name, parentId, parentId],
    );
    return Number(rows[0].id);
  }

  // A pure move (same name) writes no transaction, forecast or note row. Cache and transaction are the caller's.
  async renameAndMoveInTransaction(id: number, name: string, parentId: number): Promise<void> {
    const current = await this.getAsync<{ name: string }>(`SELECT name FROM categories WHERE id = ?;`, [id]);
    if (!current) throw new Error(`Category ${id} not found`);
    if (current.name !== name) await this.propagateRename(id, name);
    await this.runAsync(
      `UPDATE categories SET name = ?, parent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?;`,
      [name, parentId, id],
    );
  }

  /** Update a category's parent */
  async updateCategoryParent(
    id: number,
    parentId: number | null,
  ): Promise<void> {
    await this.runAsync(
      `UPDATE categories 
       SET parent_id = ?, updated_at = CURRENT_TIMESTAMP 
       WHERE id = ?;`,
      [parentId, id],
    );

    // Refresh cache when parent changes (affects rule category inheritance)
    await this.refreshWithDescendants(id);
  }

  /** Rename a category */
  async renameCategory(id: number, newName: string): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.propagateRename(id, newName);
      await this.runAsync(
        `UPDATE categories
         SET name = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?;`,
        [newName, id],
      );
    });
  }

  // Transactions, forecasts and notes reference categories by name (#536); callers wrap this in the rename's transaction.
  private async propagateRename(id: number, newName: string): Promise<void> {
    const current = await this.allAsync<{ name: string }>(
      `SELECT name FROM categories WHERE id = ?;`,
      [id],
    );
    if (current.length === 0) return;
    const oldName = current[0].name;

    for (const table of ["transactions", "forecasts"]) {
      await this.runAsync(
        `UPDATE ${table}
         SET category = ?
         WHERE LOWER(TRIM(category)) = LOWER(TRIM(?));`,
        [newName, oldName],
      );
    }
    // Undo restores this, so it follows the category the rule replaced (#707).
    await this.runAsync(
      `UPDATE transactions
       SET pre_rule_category = ?
       WHERE LOWER(TRIM(pre_rule_category)) = LOWER(TRIM(?));`,
      [newName, oldName],
    );
    await this.mergeNotesSharingMonth(oldName, newName);
    await this.runAsync(
      `UPDATE category_reconciliation_notes
       SET category = ?
       WHERE LOWER(TRIM(category)) = LOWER(TRIM(?));`,
      [newName, oldName],
    );
  }

  // UNIQUE(month, category) would reject the rename; fold same-month notes into one row so no text is lost (#580).
  private async mergeNotesSharingMonth(
    oldName: string,
    newName: string,
  ): Promise<void> {
    const rows = await this.allAsync<{
      id: number;
      month: string;
      notes: string | null;
    }>(
      `SELECT id, month, notes
       FROM category_reconciliation_notes
       WHERE LOWER(TRIM(category)) = LOWER(TRIM(?)) OR category = ?
       ORDER BY month, (category = ?) DESC, id;`,
      [oldName, newName, newName],
    );

    const byMonth = new Map<string, typeof rows>();
    for (const row of rows) {
      byMonth.set(row.month, [...(byMonth.get(row.month) ?? []), row]);
    }

    for (const [keep, ...merged] of byMonth.values()) {
      if (merged.length === 0) continue;
      const text = [keep, ...merged]
        .map((row) => row.notes ?? "")
        .filter((notes) => notes.trim().length > 0)
        .join(NOTE_MERGE_SEPARATOR);
      await this.runAsync(
        `UPDATE category_reconciliation_notes
         SET notes = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?;`,
        [text, keep.id],
      );
      for (const row of merged) {
        await this.runAsync(
          `DELETE FROM category_reconciliation_notes WHERE id = ?;`,
          [row.id],
        );
      }
    }
  }

  /** Update a category's sort order */
  async updateCategorySortOrder(id: number, sortOrder: number): Promise<void> {
    await this.runAsync(
      `UPDATE categories 
       SET sort_order = ?, updated_at = CURRENT_TIMESTAMP 
       WHERE id = ?;`,
      [sortOrder, id],
    );
  }

  /** Update a category (name, parent, and sort order) */
  async updateCategory(
    id: number,
    name: string,
    parentId: number | null,
    sortOrder: number,
  ): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.propagateRename(id, name);
      await this.runAsync(
        `UPDATE categories
         SET name = ?, parent_id = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?;`,
        [name, parentId, sortOrder, id],
      );
    });

    // Refresh cache when category changes (parent changes affect rule inheritance)
    await this.refreshWithDescendants(id);
  }

  /** Get all child categories of a given category */
  async getChildCategories(parentId: number): Promise<Category[]> {
    const rows = await this.allAsync<Category>(
      `SELECT id, name, parent_id, sort_order, created_at, updated_at
       FROM categories
       WHERE parent_id = ?
       ORDER BY sort_order, name;`,
      [parentId],
    );

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      parent_id: row.parent_id ? Number(row.parent_id) : null,
      sort_order: Number(row.sort_order || 0),
    }));
  }

  // A moved category changes the inherited bucket of everything beneath it.
  private async refreshWithDescendants(id: number): Promise<void> {
    const descendants = await this.getAllDescendants(id);
    await this.mappingCache.refreshCategoriesCache([id, ...descendants]);
  }

  // One recursive CTE instead of a query per level.
  async getAllDescendants(parentId: number): Promise<number[]> {
    const rows = await this.allAsync<{ id: number }>(
      `WITH RECURSIVE category_hierarchy AS (
        SELECT id, parent_id, 0 as depth
        FROM categories
        WHERE id = ?

        UNION ALL

        SELECT c.id, c.parent_id, ch.depth + 1
        FROM categories c
        INNER JOIN category_hierarchy ch ON c.parent_id = ch.id
      )
      SELECT id FROM category_hierarchy WHERE id != ?`,
      [parentId, parentId],
    );

    return rows.map((row) => Number(row.id));
  }

  /** Check if a category is an ancestor of another (to prevent circular references) */
  async isAncestor(
    potentialAncestorId: number,
    categoryId: number,
  ): Promise<boolean> {
    const category = await this.getCategoryById(categoryId);
    if (!category || !category.parent_id) return false;

    if (category.parent_id === potentialAncestorId) return true;

    return this.isAncestor(potentialAncestorId, category.parent_id);
  }

  /** Get all root categories (categories without parents) */
  async getRootCategories(): Promise<Category[]> {
    const rows = await this.allAsync<Category>(`
      SELECT id, name, parent_id, created_at, updated_at
      FROM categories
      WHERE parent_id IS NULL
      ORDER BY name;
    `);

    return rows.map((row) => ({
      ...row,
      id: Number(row.id),
      parent_id: null,
    }));
  }

  // Leaves the mapping cache to the caller so batch inserts refresh once.
  private async findOrInsertCategory(
    name: string,
  ): Promise<{ id: number; wasCreated: boolean }> {
    const existing = await this.getCategoryByName(name);
    if (existing) {
      return { id: existing.id, wasCreated: false };
    }

    const inserted = await this.allAsync<{ id: number }>(
      `INSERT INTO categories (name, parent_id, sort_order, updated_at)
       VALUES (?, NULL, 0, CURRENT_TIMESTAMP) RETURNING id;`,
      [name],
    );
    return { id: Number(inserted[0].id), wasCreated: true };
  }

  /** Sync categories from transactions table */
  async syncCategoriesFromTransactions(): Promise<CategorySyncResult> {
    // Discovery runs inside the transaction so overlapping syncs can't both insert the same name.
    const { added, created, touchedIds } = await this.db.executeTransaction(
      () => this.insertNewTransactionCategories(),
    );
    if (touchedIds.length > 0) {
      await this.mappingCache.refreshCategoriesCache(touchedIds);
    }
    return { addedCount: added, created };
  }

  private async insertNewTransactionCategories(): Promise<{
    added: number;
    created: SyncedCategory[];
    touchedIds: number[];
  }> {
    // Exact misses only, one scan; a spelling of an existing category is filed under it, not created (#661).
    const unfiled = await this.allAsync<{
      name: string;
      row_count: number;
      positive_count: number;
      negative_count: number;
    }>(`
      SELECT category AS name,
        COUNT(*) AS row_count,
        SUM(CASE WHEN amount > 0 THEN 1 ELSE 0 END) AS positive_count,
        SUM(CASE WHEN amount < 0 THEN 1 ELSE 0 END) AS negative_count
      FROM transactions
      WHERE category IS NOT NULL
        AND NOT ${uncategorizedSql("category")}
        AND category NOT IN (SELECT name FROM categories)
      GROUP BY category;
    `);
    if (unfiled.length === 0) {
      return { added: 0, created: [], touchedIds: [] };
    }

    const existingNames = new Map(
      (await this.getCategoryNames()).map((name) => [categoryNameKey(name), name]),
    );
    const existingKeys = new Set(existingNames.keys());
    const signs = new Map<string, { positive: number; negative: number }>();
    for (const row of unfiled) {
      const key = categoryNameKey(row.name);
      const sign = signs.get(key) ?? { positive: 0, negative: 0 };
      sign.positive += Number(row.positive_count || 0);
      sign.negative += Number(row.negative_count || 0);
      signs.set(key, sign);
    }
    const names = categoryNamesByKey(
      unfiled.map((row) => ({ name: row.name, count: Number(row.row_count) })),
    );

    // A bank name with a starter alias files under that leaf when it exists; original_category keeps the bank's text.
    const aliased = [...names]
      .filter(([key]) => !existingKeys.has(key))
      .flatMap(([, name]) => {
        const target = starterAliasTarget(name);
        const leaf = target && existingNames.get(categoryNameKey(target));
        return leaf ? [{ name, leaf }] : [];
      });
    const aliasedKeys = new Set(aliased.map(({ name }) => categoryNameKey(name)));
    for (const { name, leaf } of aliased) {
      await this.fileTransactionsUnderAlias(name, leaf);
    }

    // Majority sign decides the root; ties and all-zero default to Expense.
    const classified = [...names]
      .filter(([key]) => !existingKeys.has(key) && !aliasedKeys.has(key))
      .map(([key, name]) => ({
        key,
        name,
        parentRoot: signs.get(key)!.positive > signs.get(key)!.negative ? "Income" : "Expense",
      }));

    let added = 0;
    const touchedIds: number[] = [];
    const rootIds = new Map<string, number>();
    const neededRoots = classified.map((c) => rootSpelling(c.key) ?? c.parentRoot);
    for (const rootName of new Set(neededRoots)) {
      const root = await this.findOrInsertCategory(rootName);
      rootIds.set(rootName, root.id);
      if (root.wasCreated) {
        added++;
        touchedIds.push(root.id);
      }
    }

    const pending = classified.filter((c) => !rootSpelling(c.key));
    const inserted =
      pending.length === 0
        ? []
        : await this.allAsync<{ id: number; name: string }>(
            `INSERT INTO categories (name, parent_id, sort_order, updated_at)
             VALUES ${pending.map(() => "(?, ?, 0, CURRENT_TIMESTAMP)").join(", ")}
             RETURNING id, name;`,
            pending.flatMap((c) => [c.name, rootIds.get(c.parentRoot)!]),
          );
    const idByName = new Map(inserted.map((r) => [r.name, Number(r.id)]));
    const created = pending.map((category) => ({
      id: idByName.get(category.name)!,
      name: category.name,
      isIncome: category.parentRoot === "Income",
    }));
    for (const category of created) touchedIds.push(category.id);
    added += created.length;

    const createdNames = new Set(pending.map((c) => c.name));
    if (unfiled.some((row) => !createdNames.has(row.name))) {
      await this.fileTransactionsUnderCategoryNames();
    }
    return { added, created, touchedIds };
  }

  private async fileTransactionsUnderAlias(bankName: string, leaf: string): Promise<void> {
    await this.runAsync(
      `UPDATE transactions SET category = ?
       WHERE category NOT IN (SELECT name FROM categories)
         AND LOWER(TRIM(category)) = LOWER(TRIM(?));`,
      [leaf, bankName],
    );
  }

  // Joins elsewhere match t.category = c.name exactly, so other spellings take the category's own name (#661).
  private async fileTransactionsUnderCategoryNames(): Promise<void> {
    await this.runAsync(`
      UPDATE transactions
      SET category = c.name
      FROM categories c
      WHERE transactions.category NOT IN (SELECT name FROM categories)
        AND LOWER(TRIM(transactions.category)) = LOWER(TRIM(c.name));
    `);
  }

  /** Get category usage statistics */
  async getCategoryUsageCount(categoryName: string): Promise<number> {
    const result = await this.allAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM (${CHARGE_HOLDS}) WHERE name = LOWER(TRIM(?));`,
      [categoryName],
    );

    return Number(result[0]?.count || 0);
  }

  async getCategoryRuleCount(categoryId: number): Promise<number> {
    const result = await this.allAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM category_rules WHERE category_id = ?;`,
      [categoryId],
    );
    return Number(result[0]?.count || 0);
  }

  /** Build a hierarchical tree structure of categories */
  async getCategoryTree(options: CategoryListOptions = {}): Promise<CategoryWithPath[]> {
    const allCategories = await this.getAllCategoriesWithPaths(options);
    const categoryMap = new Map<number, CategoryWithPath>();

    // Build a map for quick lookup
    allCategories.forEach((cat) => {
      categoryMap.set(cat.id, { ...cat, children: [] });
    });

    // Build the tree structure
    const rootCategories: CategoryWithPath[] = [];

    allCategories.forEach((cat) => {
      const categoryWithChildren = categoryMap.get(cat.id)!;

      if (cat.parent_id === null) {
        // This is a root category
        rootCategories.push(categoryWithChildren);
      } else {
        // This is a child category, add it to its parent
        const parent = categoryMap.get(cat.parent_id);
        if (parent) {
          if (!parent.children) {
            parent.children = [];
          }
          parent.children.push(categoryWithChildren);
        } else {
          // Parent not found, treat as root
          rootCategories.push(categoryWithChildren);
        }
      }
    });

    // Sort root categories and their children recursively
    const sortTree = (categories: CategoryWithPath[]) => {
      categories.sort((a, b) => {
        // First sort by sort_order (ascending - smaller numbers first)
        if (a.sort_order !== b.sort_order) {
          return a.sort_order - b.sort_order;
        }
        // Then by name alphabetically
        return a.name.localeCompare(b.name);
      });
      categories.forEach((cat) => {
        if (cat.children && cat.children.length > 0) {
          sortTree(cat.children);
        }
      });
    };

    sortTree(rootCategories);
    return rootCategories;
  }
}
