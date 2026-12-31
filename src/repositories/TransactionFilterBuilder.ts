/** TransactionFilterBuilder - Centralized filter logic for transaction queries */

import { rowsOfAccountNamed } from "./accountJoinSql";
import { DatabaseManager } from "../database/DatabaseManager";
import { uncategorizedSql } from "../utils/CategoryClassificationUtils";
import { UNCATEGORIZED_CATEGORY, UNCATEGORIZED_RULE_CATEGORY } from "../models/Category";
import { labelKey } from "../models/Label";
import { TRANSACTION_HAS_LABEL_SQL } from "./labelSql";

// Shared by both filters (#893); a bucket never fills a gap, and a paired transfer needs no category (#2460).
const UNCATEGORIZED_TRANSACTION = `(${uncategorizedSql("t.category")} AND t.transfer_id IS NULL)`;

export interface TransactionFilters {
  dateFrom?: string;
  dateTo?: string;
  category?: string;
  categoryLeaf?: string[];
  ruleCategory?: string;
  /** Only rows in a bucket fi-fore guessed, limited to that bucket (#758). */
  bucketAssumed?: string;
  account?: string;
  accountId?: number;
  accountType?: string | string[];
  description?: string;
  amountMin?: number;
  amountMax?: number;
  /** Only these rows: the unplanned set behind the Overview's typical figure (#1483). */
  transactionIds?: number[];
  /** Only rows carrying this label, their own or their matched plan's (#1141). */
  label?: string;
}

export class TransactionFilterBuilder {
  private whereConditions: string[] = [];
  private params: (string | number | boolean | null)[] = [];
  private ruleCategoryId: number | null = null;
  private filterUncategorized = false;
  private db: DatabaseManager;

  constructor(db: DatabaseManager) {
    this.db = db;
  }

  /** Apply date range filter */
  applyDateFilter(dateFrom?: string, dateTo?: string): this {
    if (dateFrom) {
      this.whereConditions.push("t.date >= ?");
      this.params.push(dateFrom);
    }
    if (dateTo) {
      this.whereConditions.push("t.date <= ?");
      this.params.push(dateTo);
    }
    return this;
  }

  /** Category filter: exact categoryLeaf names when given, else the category and its descendants */
  async applyCategoryFilter(category?: string, categoryLeaf?: string[]): Promise<this> {
    // If categoryLeaf is provided, use it exclusively (for parent category drill-down)
    if (categoryLeaf && categoryLeaf.length > 0) {
      const placeholders = categoryLeaf.map(() => "?").join(", ");
      this.whereConditions.push(`t.category IN (${placeholders})`);
      this.params.push(...categoryLeaf);
    } else if (category === UNCATEGORIZED_CATEGORY) {
      this.filterUncategorized = true;
    } else if (category) {
      const categoryFilter = await this.buildCategoryFilter(category);
      this.whereConditions.push(categoryFilter.condition);
      this.params.push(...categoryFilter.params);
    }
    return this;
  }

  /** Apply rule category filter */
  async applyRuleCategoryFilter(ruleCategory?: string): Promise<this> {
    if (!ruleCategory) {
      return this;
    }

    // Check for special uncategorized filter
    if (ruleCategory === UNCATEGORIZED_RULE_CATEGORY) {
      this.filterUncategorized = true;
    } else {
      const ruleCatResult = await this.db.allAsync<{ id: number }>(
        `SELECT id FROM rule_categories WHERE name = ? LIMIT 1`,
        [ruleCategory]
      );
      if (ruleCatResult.length > 0) {
        this.ruleCategoryId = ruleCatResult[0].id;
      }
    }
    return this;
  }

  /** Rows whose category has a bucket fi-fore guessed, and that bucket is the one asked for (#758). */
  applyAssumedBucketFilter(bucket?: string): this {
    if (!bucket) return this;
    this.whereConditions.push(`
      t.rule_category_override_id IS NULL
      AND t.category IN (
        SELECT c.name FROM categories c
        INNER JOIN category_rule_mappings crm ON crm.category_id = c.id
        INNER JOIN rule_categories rc ON rc.id = crm.rule_category_id
        WHERE crm.assumed = 1 AND LOWER(TRIM(rc.name)) = LOWER(TRIM(?))
      )
    `);
    this.params.push(bucket);
    return this;
  }

  /** The one account a name links to (exact name first, else lowest id); a name no account has, by its stored rows */
  async applyAccountFilter(account?: string): Promise<this> {
    if (account) {
      const { sql, params } = rowsOfAccountNamed("t", account, await this.db.storesAccountNames());
      this.whereConditions.push(sql);
      this.params.push(...params);
    }
    return this;
  }

  /** Apply account filter by id, so it cannot match another account's rows */
  applyAccountIdFilter(accountId?: number): this {
    if (accountId !== undefined) {
      this.whereConditions.push("t.account_id = ?");
      this.params.push(accountId);
    }
    return this;
  }

  /** Apply account type filter */
  applyAccountTypeFilter(accountType?: string | string[]): this {
    if (!accountType) {
      return this;
    }

    // Handle both single string and array of account types
    const accountTypes = Array.isArray(accountType) ? accountType : [accountType];

    if (accountTypes.length > 0) {
      const placeholders = accountTypes.map(() => "?").join(", ");
      // No accounts row counts as cash, like reconciliation (#1549).
      this.whereConditions.push(
        `COALESCE(NULLIF(a.account_type, ''), 'cash') IN (${placeholders})`
      );
      this.params.push(...accountTypes.map((a) => String(a).toLowerCase()));
    }
    return this;
  }

  /** The search box: words in the description or category, or an amount of either sign (#2429) */
  applyDescriptionFilter(description?: string): this {
    if (!description) return this;
    // SQLite LIKE is ASCII-only; LOWER() ensures Unicode letters match case-insensitively
    const words = "LOWER(t.description) LIKE LOWER(?) ESCAPE '\\' OR LOWER(COALESCE(t.category, '')) LIKE LOWER(?) ESCAPE '\\'";
    const pattern = `%${description.replace(/[\\%_]/g, "\\$&")}%`;
    this.params.push(pattern, pattern);
    const amount = searchedAmount(description);
    if (amount === null) {
      this.whereConditions.push(`(${words})`);
      return this;
    }
    this.whereConditions.push(`(${words} OR ROUND(ABS(t.amount), 2) = ?)`);
    this.params.push(amount);
    return this;
  }

  /** Apply amount range filter */
  applyAmountFilter(amountMin?: number, amountMax?: number): this {
    if (amountMin !== undefined) {
      this.whereConditions.push("t.amount >= ?");
      this.params.push(amountMin);
    }
    if (amountMax !== undefined) {
      this.whereConditions.push("t.amount <= ?");
      this.params.push(amountMax);
    }
    return this;
  }

  applyTransactionIdsFilter(ids?: number[]): this {
    if (!ids) return this;
    if (ids.length === 0) {
      this.whereConditions.push("0 = 1");
      return this;
    }
    // One JSON parameter, so a long list stays under SQLite's variable limit (#2483)
    this.whereConditions.push("t.id IN (SELECT value FROM json_each(?))");
    this.params.push(JSON.stringify(ids));
    return this;
  }

  applyLabelFilter(label?: string): this {
    if (!label) return this;
    this.whereConditions.push(TRANSACTION_HAS_LABEL_SQL);
    this.params.push(labelKey(label));
    return this;
  }

  /** Apply all filters from a filters object */
  async applyFilters(filters: TransactionFilters): Promise<this> {
    // Apply rule category filter first (sets internal state)
    await this.applyRuleCategoryFilter(filters.ruleCategory);
    this.applyAssumedBucketFilter(filters.bucketAssumed);

    // Apply all other filters
    this.applyDateFilter(filters.dateFrom, filters.dateTo);
    await this.applyCategoryFilter(filters.category, filters.categoryLeaf);
    await this.applyAccountFilter(filters.account);
    this.applyAccountIdFilter(filters.accountId);
    this.applyAccountTypeFilter(filters.accountType);
    this.applyDescriptionFilter(filters.description);
    this.applyAmountFilter(filters.amountMin, filters.amountMax);
    this.applyTransactionIdsFilter(filters.transactionIds);
    this.applyLabelFilter(filters.label);

    return this;
  }

  /** WHERE clause and params; a rule category resolves override, then category mapping, then account default */
  build(): { whereClause: string; params: (string | number | boolean | null)[] } {
    // Add rule category filter condition if needed
    if (this.ruleCategoryId !== null) {
      this.whereConditions.push(`
        (
          -- Priority 1: Transaction has explicit override
          t.rule_category_override_id = ?
          OR (
            -- Priority 2: Category mapping (either direct or inherited from parent)
            t.rule_category_override_id IS NULL
            AND EXISTS (
              SELECT 1 FROM effective_category_mappings ecm
              INNER JOIN categories c ON c.id = ecm.original_category_id
              WHERE c.name = t.category
              AND ecm.mapped_rule_category_id = ?
            )
          )
          OR (
            -- Priority 3: Account default (only when no category mapping exists)
            t.rule_category_override_id IS NULL
            AND a.default_rule_category_id = ?
            AND NOT EXISTS (
              SELECT 1 FROM effective_category_mappings ecm
              INNER JOIN categories c ON c.id = ecm.original_category_id
              WHERE c.name = t.category
            )
          )
        )
      `);
      this.params.push(this.ruleCategoryId, this.ruleCategoryId, this.ruleCategoryId);
    }

    if (this.filterUncategorized) {
      this.whereConditions.push(UNCATEGORIZED_TRANSACTION);
    }

    const whereClause =
      this.whereConditions.length > 0
        ? `WHERE ${this.whereConditions.join(" AND ")}`
        : "";

    return {
      whereClause,
      params: this.params
    };
  }

  /** Helper method to build category filter condition with hierarchical support */
  private async buildCategoryFilter(
    categoryName: string
  ): Promise<{ condition: string; params: (string | number)[] }> {
    // Check if the category exists in the database
    const categoryResult = await this.db.allAsync<{ id: number; parent_id: number | null }>(
      `SELECT id, parent_id FROM categories WHERE name = ?`,
      [categoryName]
    );

    if (categoryResult.length > 0) {
      const categoryId = categoryResult[0].id;
      const isParentCategory = categoryResult[0].parent_id === null;

      if (isParentCategory) {
        // If it's a parent category, find all child categories recursively
        const childCategories = await this.db.allAsync<{ name: string }>(
          `WITH RECURSIVE category_tree AS (
            SELECT id, name, parent_id
            FROM categories
            WHERE id = ?

            UNION ALL

            SELECT c.id, c.name, c.parent_id
            FROM categories c
            INNER JOIN category_tree ct ON c.parent_id = ct.id
          )
          SELECT name FROM category_tree WHERE id != ?`,
          [categoryId, categoryId]
        );

        if (childCategories.length > 0) {
          // Match transactions with any of the child categories (or the parent itself if transactions use it)
          const allCategoryNames = [categoryName, ...childCategories.map(c => c.name)];
          const placeholders = allCategoryNames.map(() => "?").join(", ");
          return {
            condition: `t.category IN (${placeholders})`,
            params: allCategoryNames,
          };
        } else {
          // Parent category with no children - just match the parent name
          return {
            condition: "t.category = ?",
            params: [categoryName],
          };
        }
      } else {
        // Leaf category - exact match
        return {
          condition: "t.category = ?",
          params: [categoryName],
        };
      }
    } else {
      // Category not in the table (statement-only or stale link): exact name, never a substring
      return {
        condition: "LOWER(TRIM(t.category)) = LOWER(TRIM(?))",
        params: [categoryName],
      };
    }
  }
}

// "$1,234.50" and "-42.17" both search for that amount; anything else is words only.
function searchedAmount(term: string): number | null {
  const cleaned = term.trim().replace(/[$,]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Math.round(Math.abs(Number(cleaned)) * 100) / 100;
}
