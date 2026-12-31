import { DatabaseManager } from "../database/DatabaseManager";
import { CategoryWithPath } from "../models/Category";

// `t` is not a transfer leg (#805); unary + keeps SQLite off the mostly-NULL transfer index so the date index wins (#1708).
export const NOT_A_TRANSFER_LEG = "+t.transfer_id IS NULL";

/** SQL CTE that resolves all income category IDs by recursively descending from the root "Income" category */
export const INCOME_CATEGORIES_CTE = `
  income_categories AS (
    SELECT id FROM categories WHERE name = 'Income' AND parent_id IS NULL
    UNION ALL
    SELECT c.id FROM categories c
    INNER JOIN income_categories ic ON c.parent_id = ic.id
  )
`;

/** Get all income category IDs from the database using a recursive query */
export async function getIncomeCategoryIds(
  db: DatabaseManager,
): Promise<number[]> {
  const rows = await db.allAsync<{ id: number }>(
    `WITH RECURSIVE ${INCOME_CATEGORIES_CTE}
     SELECT id FROM income_categories`,
  );
  return rows.map((r) => r.id);
}

/** The top-level Income category of an in-memory category tree */
export function findIncomeRoot(
  categoryTree: CategoryWithPath[],
): CategoryWithPath | undefined {
  return categoryTree.find((c) => c.name === "Income" && c.parent_id === null);
}

/** Build a Set of income category names from an in-memory category tree */
export function buildIncomeCategorySet(
  categoryTree: CategoryWithPath[],
): Set<string> {
  const incomeNames = new Set<string>();

  const incomeRoot = findIncomeRoot(categoryTree);

  if (!incomeRoot) {
    return incomeNames;
  }

  const collectNames = (category: CategoryWithPath) => {
    incomeNames.add(category.name);
    if (category.children) {
      for (const child of category.children) {
        collectNames(child);
      }
    }
  };

  collectNames(incomeRoot);
  return incomeNames;
}

const UNCATEGORIZED_KEY = "uncategorized";

// Trims spaces only, as SQLite's TRIM does, so uncategorizedSql() agrees row for row.
export function isUncategorized(category: string | null | undefined): boolean {
  const name = (category ?? "").replace(/^ +| +$/g, "");
  return name === "" || name.toLowerCase() === UNCATEGORIZED_KEY;
}

// Owner rule (#1502): a row counts in the category it is tagged to; an untagged deposit is income until categorized.
export function countsAsIncome(
  category: string | null | undefined,
  amount: number,
  incomeCategoryNames: Set<string>,
): boolean {
  return incomeCategoryNames.has(category ?? "") || isUncategorizedDeposit(category, amount);
}

export function isUncategorizedDeposit(category: string | null | undefined, amount: number): boolean {
  return isUncategorized(category) && amount > 0;
}

/** SQL twin of isUncategorized() for a category name column. */
export function uncategorizedSql(column: string): string {
  return `(${column} IS NULL OR TRIM(${column}) = '' OR LOWER(TRIM(${column})) = '${UNCATEGORIZED_KEY}')`;
}

/** SQL twin of countsAsIncome(); needs INCOME_CATEGORIES_CTE in scope. COALESCE keeps NOT (...) true for a row with no category row. */
export function countsAsIncomeSql(categoryId: string, category: string, amount: string): string {
  return `(COALESCE(${categoryId} IN (SELECT id FROM income_categories), 0) OR ${uncategorizedDepositSql(category, amount)})`;
}

export function uncategorizedDepositSql(category: string, amount: string): string {
  return `(${uncategorizedSql(category)} AND ${amount} > 0)`;
}
