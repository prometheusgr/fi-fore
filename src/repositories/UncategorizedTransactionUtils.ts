import { DatabaseManager } from "../database/DatabaseManager";
import type { SqlParam } from "./BaseRepository";
import { EFFECTIVE_BUCKET_CTES } from "./effectiveBucketSql";
import { INCOME_CATEGORIES_CTE, NOT_A_TRANSFER_LEG, uncategorizedDepositSql } from "../utils/CategoryClassificationUtils";
import { roundMoney } from "../utils/moneyUtils";
import { monthBounds } from "../utils/dateUtils";

// Non-income spending on a category with no bucket; the ratio defaults it to Wants.
export async function calculateUncategorizedAmount(
  db: DatabaseManager,
  month: string,
  accountTypes?: string[]
): Promise<number> {
  let sql = `
    WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
    SELECT COALESCE(SUM(t.amount), 0) as uncategorized_amount
    FROM transactions t
    LEFT JOIN accounts a ON a.id = t.account_id
    INNER JOIN categories c ON +t.category = c.name -- unary + on a column keeps SQLite on the date index (#1708)
    LEFT JOIN effective_mappings em ON c.id = em.original_category_id
    WHERE t.date >= ? AND t.date < ?
      AND t.amount < 0
      AND ${NOT_A_TRANSFER_LEG}
      AND (
        -- Transaction override has priority
        +t.rule_category_override_id IS NULL
      )
      AND (
        -- Account default has next priority
        +t.rule_category_override_id IS NULL
        AND a.default_rule_category_id IS NULL
      )
      AND (
        -- Category mapping (including inherited) - must NOT exist
        em.mapped_rule_id IS NULL
      )
  `;

  const params: SqlParam[] = [...monthBounds(month)];

  // Exclude income categories using recursive CTE
  sql += ` AND c.id NOT IN (SELECT id FROM income_categories)`;

  // Add account type filtering if specified
  if (accountTypes && accountTypes.length > 0) {
    const placeholders = accountTypes.map(() => "?").join(", ");
    sql += ` AND a.account_type IN (${placeholders})`;
    params.push(...accountTypes.map((t) => t.toLowerCase()));
  }

  const result = await db.allAsync<{ uncategorized_amount: number }>(sql, params);
  return Math.abs(Number(result[0]?.uncategorized_amount || 0));
}

// Rows with no category row (bank-synced "Uncategorized"), less deposits counted as income (#1501); in no bucket (#1404).
export async function calculateNoCategoryAmount(
  db: DatabaseManager,
  month: string,
  accountTypes?: string[]
): Promise<number> {
  let sql = `
    SELECT COALESCE(-SUM(t.amount), 0) AS no_category_amount
    FROM transactions t
    LEFT JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON t.category = c.name
    WHERE t.date >= ? AND t.date < ?
      AND ${NOT_A_TRANSFER_LEG}
      AND c.id IS NULL
      AND NOT ${uncategorizedDepositSql("t.category", "t.amount")}
  `;
  const params: SqlParam[] = [...monthBounds(month)];
  if (accountTypes && accountTypes.length > 0) {
    sql += ` AND a.account_type IN (${accountTypes.map(() => "?").join(", ")})`;
    params.push(...accountTypes.map((t) => t.toLowerCase()));
  }
  const result = await db.allAsync<{ no_category_amount: number }>(sql, params);
  return Math.max(0, roundMoney(Number(result[0]?.no_category_amount || 0)));
}

// Absolute total of non-income spending that has a bucket by override, account default or category mapping.
export async function calculateCategorizedAmount(
  db: DatabaseManager,
  month: string,
  accountTypes?: string[]
): Promise<number> {
  let sql = `
    WITH RECURSIVE ${INCOME_CATEGORIES_CTE}, ${EFFECTIVE_BUCKET_CTES}
    SELECT COALESCE(SUM(t.amount), 0) as categorized_amount
    FROM transactions t
    LEFT JOIN accounts a ON a.id = t.account_id
    INNER JOIN categories c ON +t.category = c.name
    LEFT JOIN effective_mappings em ON c.id = em.original_category_id
    WHERE t.date >= ? AND t.date < ?
      AND t.amount < 0
      AND ${NOT_A_TRANSFER_LEG}
      AND (
        -- Transaction override has priority
        +t.rule_category_override_id IS NOT NULL
        OR (
          -- Account default has next priority
          +t.rule_category_override_id IS NULL
          AND a.default_rule_category_id IS NOT NULL
        )
        OR (
          -- Category mapping (including inherited) has lowest priority
          +t.rule_category_override_id IS NULL
          AND (a.default_rule_category_id IS NULL OR a.id IS NULL)
          AND em.mapped_rule_id IS NOT NULL
        )
      )
  `;

  const params: SqlParam[] = [...monthBounds(month)];

  // Exclude income categories using recursive CTE
  sql += ` AND c.id NOT IN (SELECT id FROM income_categories)`;

  // Add account type filtering if specified
  if (accountTypes && accountTypes.length > 0) {
    const placeholders = accountTypes.map(() => "?").join(", ");
    sql += ` AND a.account_type IN (${placeholders})`;
    params.push(...accountTypes.map((t) => t.toLowerCase()));
  }

  const result = await db.allAsync<{ categorized_amount: number }>(sql, params);
  return Math.abs(Number(result[0]?.categorized_amount || 0));
}
