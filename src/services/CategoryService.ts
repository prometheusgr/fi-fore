import {
  Category,
  CategoryWithPath,
  ImportedCategory,
  withoutSubtree,
} from "../models/Category";
import {
  CategoryRepository,
  SyncedCategory,
  CategoryListOptions,
} from "../repositories/CategoryRepository";
import { BudgetRuleRepository } from "../repositories/BudgetRuleRepository";
import { resolveEffectiveBuckets } from "./effectiveBucket";
import { bucketKey, defaultBucketFor, FALLBACK_BUCKET } from "./defaultCategoryBuckets";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import type { CategoryMerge, CategoryMergeCounts, CategoryMergeUndo, DeletedCategory, MergeChildren } from "../models/CategoriesPage";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";

type RuleBucket = { ruleCategoryId: number; name: string };

function syncMessage(addedCount: number): string {
  if (addedCount === 0) return "Synced 0 new categories from transactions";
  return addedCount === 1
    ? "Synced 1 new category. fi-fore picked a bucket for it (shown as Assumed). Confirm or change it below."
    : `Synced ${addedCount} new categories. fi-fore picked a bucket for each (shown as Assumed). Confirm or change them below.`;
}

export class CategoryService {
  private repository: CategoryRepository;
  private budgetRuleRepository: BudgetRuleRepository;

  // Category cache for performance - instance-level to avoid test pollution
  private categoryCache: Map<string, string> | null = null;
  private cacheTimestamp: number = 0;
  private readonly CACHE_TTL = 60000; // 1 minute cache

  // Default categories that must always exist
  private readonly DEFAULT_CATEGORIES = [
    { name: "Income", sortOrder: -100 },
    { name: "Expense", sortOrder: 100 },
  ];

  constructor(
    repository: CategoryRepository,
    budgetRuleRepository: BudgetRuleRepository,
  ) {
    this.repository = repository;
    this.budgetRuleRepository = budgetRuleRepository;
  }

  /** Ensures default categories (Income, Expense) exist in the database */
  private async ensureDefaultCategories(): Promise<void> {
    for (const defaultCat of this.DEFAULT_CATEGORIES) {
      const existing = await this.repository.getCategoryByName(defaultCat.name);
      if (!existing) {
        console.log(`Creating missing default category: ${defaultCat.name}`);
        await this.repository.createCategory(
          defaultCat.name,
          null,
          defaultCat.sortOrder
        );
      }
    }
  }

  /** Check if a category is a default category that cannot be deleted */
  private isDefaultCategory(name: string): boolean {
    return this.DEFAULT_CATEGORIES.some(
      (cat) => cat.name.toLowerCase() === name.toLowerCase()
    );
  }

  /** Every category with its full path; Income and Expense are created first if missing */
  async getAllCategories(options: CategoryListOptions = {}): Promise<CategoryWithPath[]> {
    await this.ensureDefaultCategories();
    return this.repository.getAllCategoriesWithPaths(options);
  }

  /** The category list with each row's own bucket (#758) and the effective one the ratio counts (#875). */
  async getAllCategoriesWithBuckets(options: CategoryListOptions = {}): Promise<CategoryWithPath[]> {
    const [categories, markings, bucketRows] = await Promise.all([
      this.getAllCategories(options),
      this.budgetRuleRepository.getCategoryRuleMappings(),
      this.repository.effectiveBucketRows(),
    ]);
    const effective = resolveEffectiveBuckets(bucketRows);
    const markingByCategory = new Map(
      markings.map((mapping) => [Number(mapping.category_id), mapping]),
    );
    return categories.map((category) => {
      const marking = markingByCategory.get(Number(category.id));
      return {
        ...category,
        bucket: marking?.rule_category_name ?? null,
        ruleCategoryId: marking ? Number(marking.rule_category_id) : null,
        assumed: Number(marking?.assumed) === 1,
        effectiveBucket: effective.get(Number(category.id)),
      };
    });
  }

  async getCategoryNames(): Promise<string[]> {
    return this.repository.getCategoryNames();
  }

  /** Get a single category by ID */
  async getCategoryById(id: number): Promise<Category | null> {
    return this.repository.getCategoryById(id);
  }

  /** Create a new category */
  async createCategory(
    name: string,
    parentId: number | null = null,
    sortOrder: number = 0
  ): Promise<{
    success: boolean;
    message: string;
    categoryId?: number;
  }> {
    // Validate name
    if (!name || name.trim().length === 0) {
      return {
        success: false,
        message: "Category name cannot be empty",
      };
    }

    // Check if category already exists
    const existing = await this.repository.getCategoryByName(name.trim());
    if (existing) {
      return {
        success: false,
        message: "A category with this name already exists",
      };
    }

    // If parentId is provided, validate it exists
    if (parentId !== null) {
      const parent = await this.repository.getCategoryById(parentId);
      if (!parent) {
        return {
          success: false,
          message: "Parent category not found",
        };
      }
    }

    try {
      const categoryId = await this.repository.createCategory(
        name.trim(),
        parentId,
        sortOrder
      );
      return {
        success: true,
        message: "Category created successfully",
        categoryId,
      };
    } catch (error) {
      console.error("Error creating category:", error);
      return {
        success: false,
        message: "Failed to create category",
      };
    }
  }

  /** Update a category's parent (move it in the hierarchy) */
  async updateCategoryParent(
    id: number,
    newParentId: number | null
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Check if category exists
    const category = await this.repository.getCategoryById(id);
    if (!category) {
      return {
        success: false,
        message: "Category not found",
      };
    }

    // If newParentId is provided, validate it
    if (newParentId !== null) {
      // Check if parent exists
      const parent = await this.repository.getCategoryById(newParentId);
      if (!parent) {
        return {
          success: false,
          message: "Parent category not found",
        };
      }

      // Prevent setting a category as its own parent
      if (id === newParentId) {
        return {
          success: false,
          message: "A category cannot be its own parent",
        };
      }

      // Prevent circular references - check if newParentId is a descendant of id
      const isDescendant = await this.repository.isAncestor(id, newParentId);
      if (isDescendant) {
        return {
          success: false,
          message:
            "Cannot create circular reference - the selected parent is a descendant of this category",
        };
      }
    }

    try {
      await this.repository.updateCategoryParent(id, newParentId);
      this.clearCache(); // Clear cache after modification
      return {
        success: true,
        message: "Category parent updated successfully",
      };
    } catch (error) {
      console.error("Error updating category parent:", error);
      return {
        success: false,
        message: "Failed to update category parent",
      };
    }
  }

  /** Rename a category */
  async renameCategory(
    id: number,
    newName: string
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Validate name
    if (!newName || newName.trim().length === 0) {
      return {
        success: false,
        message: "Category name cannot be empty",
      };
    }

    // Check if category exists
    const category = await this.repository.getCategoryById(id);
    if (!category) {
      return {
        success: false,
        message: "Category not found",
      };
    }

    // Prevent renaming of default categories
    if (this.isDefaultCategory(category.name)) {
      return {
        success: false,
        message: `Cannot rename "${category.name}" - it is a required default category.`,
      };
    }

    // Check if new name already exists (and it's not the same category)
    const existing = await this.repository.getCategoryByName(newName.trim());
    if (existing && existing.id !== id) {
      return {
        success: false,
        message: "A category with this name already exists",
      };
    }

    try {
      await this.repository.renameCategory(id, newName.trim());
      this.clearCache(); // Clear cache after modification
      return {
        success: true,
        message: "Category renamed successfully",
      };
    } catch (error) {
      console.error("Error renaming category:", error);
      return {
        success: false,
        message: "Failed to rename category",
      };
    }
  }

  /** Delete a category */
  async deleteCategory(id: number): Promise<{
    success: boolean;
    message: string;
    // Set when rules block the delete, so the caller can link to them.
    ruleCount?: number;
    deleted?: DeletedCategory;
  }> {
    // Check if category exists
    const category = await this.repository.getCategoryById(id);
    if (!category) {
      return {
        success: false,
        message: "Category not found",
      };
    }

    // Prevent deletion of default categories
    if (this.isDefaultCategory(category.name)) {
      return {
        success: false,
        message: `Cannot delete "${category.name}" - it is a required default category.`,
      };
    }

    const children = (await this.repository.getChildCategories(id)).length;
    if (children > 0) {
      return {
        success: false,
        message: `Cannot delete category - it has ${children} ${children === 1 ? "category" : "categories"} under it. Move or delete those first.`,
      };
    }

    const planItems = await this.repository.getCategoryPlanItemCount(category.name);
    if (planItems > 0) {
      return {
        success: false,
        message: `Cannot delete category - ${planItems} plan ${planItems === 1 ? "item uses" : "items use"} it. Change or remove those plan items first.`,
      };
    }

    const ruleCount = await this.repository.getCategoryRuleCount(id);
    const usageCount = await this.repository.getCategoryUsageCount(
      category.name
    );
    const rules = `${ruleCount} ${ruleCount === 1 ? "rule" : "rules"}`;
    const transactions = `${usageCount} transaction(s)`;

    if (ruleCount > 0 && usageCount > 0) {
      return {
        success: false,
        ruleCount,
        message: `Cannot delete category - it is used by ${rules} and ${transactions}. Please change or remove those rules and reassign or delete those transactions first.`,
      };
    }

    if (ruleCount > 0) {
      return {
        success: false,
        ruleCount,
        message: `Cannot delete category - it is used by ${rules}. Please change or remove those rules first.`,
      };
    }

    if (usageCount > 0) {
      return {
        success: false,
        message: `Cannot delete category - it is used by ${transactions}. Please reassign or delete those transactions first.`,
      };
    }

    try {
      const deleted: DeletedCategory = {
        name: category.name,
        parentId: category.parent_id,
        sortOrder: category.sort_order,
        mapping: await this.budgetRuleRepository.getOwnCategoryBucket(id),
      };
      await this.repository.removals.deleteWithBucket(id);
      this.clearCache(); // Clear cache after modification
      return {
        success: true,
        message: "Category deleted successfully",
        deleted,
      };
    } catch (error) {
      console.error("Error deleting category:", error);
      return {
        success: false,
        message: "Failed to delete category",
      };
    }
  }

  /** Delete's Undo: the category back where it was, with its own bucket, in one transaction (#2520) */
  async restoreCategory(deleted: DeletedCategory): Promise<{ id: number }> {
    await this.checkRestorable(deleted);
    const id = await this.repository.removals.restore({ ...deleted, name: deleted.name.trim() });
    this.clearCache();
    return { id };
  }

  private async checkRestorable(deleted: DeletedCategory): Promise<void> {
    if (deleted.mapping) {
      const rule = await this.budgetRuleRepository.getActiveBudgetRule();
      if (!rule?.categories.some((bucket) => Number(bucket.id) === deleted.mapping?.ruleCategoryId)) {
        throw new ValidationError("That bucket isn't in the active budget rule");
      }
    }
    if (!deleted.name.trim()) throw new ValidationError("Category name cannot be empty");
    if (await this.repository.getCategoryByName(deleted.name.trim())) throw new ConflictError("A category with this name already exists");
    if (deleted.parentId !== null && !(await this.repository.getCategoryById(deleted.parentId))) {
      throw new ConflictError("Its parent category is gone");
    }
  }

  /** Merge into… (#2478): charges, plan lines, rules and children move to the target, and the category goes, in one transaction */
  async mergeCategory(sourceId: number, targetId: number, children: MergeChildren): Promise<CategoryMerge> {
    const source = await this.repository.getCategoryById(sourceId);
    if (!source) throw new NotFoundError("Category", sourceId);
    const target = await this.repository.getCategoryById(targetId);
    if (!target) throw new NotFoundError("Category", targetId);
    if (this.isDefaultCategory(source.name)) throw new ValidationError(`fi-fore needs ${source.name}, so it can't be merged`);
    if (sourceId === targetId) throw new ValidationError("A category can't merge into itself");
    if (await this.repository.isAncestor(sourceId, targetId)) {
      throw new ValidationError(`${target.name} is under ${source.name}; pick a category outside it`);
    }
    const undo = await this.repository.removals.merge(source, targetId, children);
    this.clearCache();
    return {
      sourceName: source.name,
      targetName: target.name,
      counts: {
        charges: undo.transactionIds.length,
        planItems: undo.forecastIds.length,
        rules: undo.ruleIds.length,
        children: undo.childIds.length,
      },
      undo,
    };
  }

  /** Merge's Undo: the category back with its bucket, and the rows that moved, where still on the target */
  async undoMerge(undo: CategoryMergeUndo): Promise<{ id: number }> {
    if (!(await this.repository.getCategoryById(undo.targetId))) throw new NotFoundError("Category", undo.targetId);
    await this.checkRestorable(undo.category);
    const id = await this.repository.removals.undoMerge({ ...undo, category: { ...undo.category, name: undo.category.name.trim() } });
    this.clearCache();
    return { id };
  }

  /** What Merge into… says before it acts: what moves, where kept children stay, and every category it can merge into */
  async mergePreview(id: number): Promise<{ counts: CategoryMergeCounts; keepUnder: string | null; categories: CategoryWithPath[] }> {
    const [all, tree, rules] = await Promise.all([this.getAllCategories({ usage: true }), this.getCategoryTree({ usage: true }), this.repository.getCategoryRuleCount(id)]);
    const category = all.find((c) => c.id === id);
    if (!category) throw new NotFoundError("Category", id);
    return {
      counts: {
        charges: category.charges ?? 0,
        planItems: category.planItems ?? 0,
        rules,
        children: all.filter((c) => c.parent_id === id).length,
      },
      keepUnder: all.find((c) => c.id === category.parent_id)?.name ?? null,
      categories: withoutSubtree(tree, id),
    };
  }

  /** Get child categories of a parent */
  async getChildCategories(parentId: number): Promise<Category[]> {
    return this.repository.getChildCategories(parentId);
  }

  /** Get root categories (categories without parents) */
  async getRootCategories(): Promise<Category[]> {
    return this.repository.getRootCategories();
  }

  /** Sync categories from transactions table, giving new expense categories their default 50/30/20 bucket */
  async syncCategoriesFromTransactions(): Promise<{
    success: boolean;
    message: string;
    addedCount?: number;
    newCategories?: ImportedCategory[];
  }> {
    try {
      const { addedCount, created } =
        await this.repository.syncCategoriesFromTransactions();
      const newCategories = await this.assignDefaultBuckets(created);
      return {
        success: true,
        message: syncMessage(addedCount),
        addedCount,
        newCategories,
      };
    } catch (error) {
      console.error("Error syncing categories:", error);
      return {
        success: false,
        message: "Failed to sync categories from transactions",
      };
    }
  }

  /** + New Category on a row: a chosen bucket is the user's; left alone, a top-level category gets the assumed default and a child keeps its parent's (#2424). */
  async createCategoryFromRow(
    name: string,
    parentId: number | null,
    ruleCategoryId: number | null,
  ): Promise<{ success: boolean; message: string; categoryId?: number }> {
    if (ruleCategoryId !== null) {
      const rule = await this.budgetRuleRepository.getActiveBudgetRule();
      if (!rule?.categories.some((rc) => Number(rc.id) === ruleCategoryId)) {
        return { success: false, message: "That bucket isn't in the active budget rule" };
      }
    }
    const result = await this.createCategory(name, parentId);
    const categoryId = result.categoryId;
    if (!result.success || categoryId === undefined) return result;
    if (ruleCategoryId !== null) {
      await this.budgetRuleRepository.bulkSetCategoryRuleMappings([{ categoryId, ruleCategoryId }]);
    } else if (parentId === null) {
      await this.mapToActiveRuleBuckets([{ id: categoryId, name: name.trim(), isIncome: false }]);
    }
    return result;
  }

  // Named default, else Wants, both assumed (#758); Uncategorized and a rule lacking the bucket stay unassigned (#756).
  private async mapToActiveRuleBuckets(
    created: SyncedCategory[],
  ): Promise<Map<number, RuleBucket>> {
    const mapped = new Map<number, RuleBucket>();
    const activeRule = await this.budgetRuleRepository.getActiveBudgetRule();
    const bucketByName = new Map(
      (activeRule?.categories ?? []).map((rc) => [
        bucketKey(rc.name),
        { ruleCategoryId: Number(rc.id), name: rc.name },
      ]),
    );
    for (const category of created) {
      if (category.isIncome || isUncategorized(category.name)) continue;
      const bucketName = defaultBucketFor(category.name) ?? FALLBACK_BUCKET;
      const bucket = bucketByName.get(bucketKey(bucketName));
      if (bucket) mapped.set(category.id, bucket);
    }

    // Category ids can be reused after a delete; writing every created id (null = unassigned) clears stale mappings.
    await this.budgetRuleRepository.bulkSetCategoryRuleMappings(
      created.map((category) => ({
        categoryId: category.id,
        ruleCategoryId: mapped.get(category.id)?.ruleCategoryId ?? null,
        assumed: mapped.has(category.id),
      })),
    );
    return mapped;
  }

  private async assignDefaultBuckets(
    created: SyncedCategory[],
  ): Promise<ImportedCategory[]> {
    let buckets = new Map<number, RuleBucket>();
    try {
      buckets = await this.mapToActiveRuleBuckets(created);
    } catch (error) {
      // Categories already exist; report them unassigned rather than losing them.
      console.warn("Failed to assign default buckets to new categories:", error);
    }

    return created.map((category) => {
      const bucket = buckets.get(category.id);
      return {
        ...category,
        bucket: bucket?.name ?? null,
        ruleCategoryId: bucket?.ruleCategoryId ?? null,
        assumed: bucket !== undefined,
      };
    });
  }

  /** Get category usage statistics */
  async getCategoryUsage(categoryName: string): Promise<number> {
    return this.repository.getCategoryUsageCount(categoryName);
  }

  /** Get category tree with hierarchical structure */
  async getCategoryTree(options: CategoryListOptions = {}): Promise<CategoryWithPath[]> {
    return this.repository.getCategoryTree(options);
  }

  /** Get all descendant category names for a given category */
  async getAllDescendantCategoryNames(categoryName: string): Promise<string[]> {
    const tree = await this.getCategoryTree();
    const categoryNames: string[] = [];

    // Recursively collect category names
    const collectNames = (categories: CategoryWithPath[]) => {
      for (const cat of categories) {
        categoryNames.push(cat.name);
        if (cat.children && cat.children.length > 0) {
          collectNames(cat.children);
        }
      }
    };

    // Find the category in the tree
    const findAndCollect = (categories: CategoryWithPath[]): boolean => {
      for (const cat of categories) {
        if (cat.name === categoryName) {
          // Found it! Collect this category and all descendants
          collectNames([cat]);
          return true;
        }
        // Search in children
        if (cat.children && cat.children.length > 0) {
          if (findAndCollect(cat.children)) {
            return true;
          }
        }
      }
      return false;
    };

    findAndCollect(tree);
    return categoryNames;
  }

  /** Update a category's sort order */
  async updateCategorySortOrder(
    id: number,
    sortOrder: number
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Check if category exists
    const category = await this.repository.getCategoryById(id);
    if (!category) {
      return {
        success: false,
        message: "Category not found",
      };
    }

    try {
      await this.repository.updateCategorySortOrder(id, sortOrder);
      this.clearCache();
      return {
        success: true,
        message: "Category sort order updated successfully",
      };
    } catch (error) {
      console.error("Error updating category sort order:", error);
      return {
        success: false,
        message: "Failed to update category sort order",
      };
    }
  }

  /** Update a category (name, parent, and sort order) */
  async updateCategory(
    id: number,
    name: string,
    parentId: number | null,
    sortOrder: number
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Validate name
    if (!name || name.trim().length === 0) {
      return {
        success: false,
        message: "Category name cannot be empty",
      };
    }

    // Check if category exists
    const category = await this.repository.getCategoryById(id);
    if (!category) {
      return {
        success: false,
        message: "Category not found",
      };
    }

    // Check if new name already exists (and it's not the same category)
    const existing = await this.repository.getCategoryByName(name.trim());
    if (existing && existing.id !== id) {
      return {
        success: false,
        message: "A category with this name already exists",
      };
    }

    // If parentId is provided, validate it
    if (parentId !== null) {
      // Check if parent exists
      const parent = await this.repository.getCategoryById(parentId);
      if (!parent) {
        return {
          success: false,
          message: "Parent category not found",
        };
      }

      // Prevent setting a category as its own parent
      if (id === parentId) {
        return {
          success: false,
          message: "A category cannot be its own parent",
        };
      }

      // Prevent circular references
      const isDescendant = await this.repository.isAncestor(id, parentId);
      if (isDescendant) {
        return {
          success: false,
          message:
            "Cannot create circular reference - the selected parent is a descendant of this category",
        };
      }
    }

    try {
      await this.repository.updateCategory(
        id,
        name.trim(),
        parentId,
        sortOrder
      );
      this.clearCache();
      return {
        success: true,
        message: "Category updated successfully",
      };
    } catch (error) {
      console.error("Error updating category:", error);
      return {
        success: false,
        message: "Failed to update category",
      };
    }
  }
  // ==================== Category Path Utilities ====================

  /** Get category full path from category name */
  async getCategoryPath(categoryName: string): Promise<string> {
    // Check if cache is valid
    if (this.categoryCache && Date.now() - this.cacheTimestamp < this.CACHE_TTL) {
      return this.categoryCache.get(categoryName) || categoryName;
    }

    // Rebuild cache
    await this.rebuildCategoryCache();

    return this.categoryCache?.get(categoryName) || categoryName;
  }

  /** Get multiple category paths at once (more efficient) */
  async getCategoryPaths(
    categoryNames: string[]
  ): Promise<Map<string, string>> {
    // Check if cache is valid
    if (!this.categoryCache || Date.now() - this.cacheTimestamp > this.CACHE_TTL) {
      await this.rebuildCategoryCache();
    }

    const result = new Map<string, string>();
    for (const name of categoryNames) {
      result.set(name, this.categoryCache?.get(name) || name);
    }

    return result;
  }

  /** Rebuild the category cache */
  private async rebuildCategoryCache(): Promise<void> {
    const categoriesWithPaths =
      await this.repository.getAllCategoriesWithPaths();

    this.categoryCache = new Map<string, string>();
    for (const cat of categoriesWithPaths) {
      this.categoryCache.set(cat.name, cat.path);
    }

    this.cacheTimestamp = Date.now();
  }

  /** Clear the category cache (call after category updates) */
  clearCache(): void {
    this.categoryCache = null;
    this.cacheTimestamp = 0;
  }

  /** Build category path from a category and its ancestors */
  buildPathFromCategories(
    category: Category,
    allCategories: Category[]
  ): string {
    const categoryMap = new Map<number, Category>();
    allCategories.forEach((cat) => categoryMap.set(cat.id, cat));

    const path: string[] = [category.name];
    let current = category;

    while (current.parent_id) {
      const parent = categoryMap.get(current.parent_id);
      if (!parent) break;
      path.unshift(parent.name);
      current = parent;
    }

    return path.join(" > ");
  }
}
