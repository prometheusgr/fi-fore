import BetterSqlite3 from "better-sqlite3";
import {
  STARTER_DEFAULTS_VERSION,
  STARTER_DEFAULTS_VERSION_KEY,
  bucketKey,
  starterBuckets,
  starterCategories,
} from "../services/defaultCategoryBuckets";
import { REBUILD_EFFECTIVE_MAPPINGS_SQL } from "./effectiveMappingsSql";

// A refund is a negative expense in its spending category, so it is not here: income would inflate the ratio denominator.
const INCOME_CHILDREN = ["Paycheck", "Interest", "Dividends", "Other Income"];

interface NewCategory {
  name: string;
  parentId: number;
  sortOrder: number;
}

// sort_order is the position among siblings, so the tree's order survives.
function withSiblingOrder(
  rows: { name: string; parentId: number }[],
): NewCategory[] {
  const next = new Map<number, number>();
  return rows.map(({ name, parentId }) => {
    const sortOrder = next.get(parentId) ?? 0;
    next.set(parentId, sortOrder + 1);
    return { name, parentId, sortOrder };
  });
}

/**
 * Give a database that never existed before its starter categories (#757).
 *
 * Only the first open of a new file reaches this — desktop first run and
 * HouseholdRegistry.provisionHouseholdDatabase() — never a migration, which
 * also runs on existing households and would add categories there.
 *
 * Runs inside DatabaseManager's initialization, so it takes the raw handle:
 * a query through the manager would wait on its own initialization.
 * One transaction, the starter defaults version row included: a failure leaves no partial rows.
 */
export function seedStarterCategories(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    insertStarterCategories(db);
    recordStarterDefaultsVersion(db);
  })();
}

function recordStarterDefaultsVersion(db: BetterSqlite3.Database): void {
  db.prepare(`INSERT INTO user_preferences (preference_key, preference_value) VALUES (?, ?)`).run(
    STARTER_DEFAULTS_VERSION_KEY,
    String(STARTER_DEFAULTS_VERSION),
  );
}

function insertStarterCategories(db: BetterSqlite3.Database): void {
  const roots = db
    .prepare(
      `SELECT id, name FROM categories WHERE parent_id IS NULL AND name IN ('Income', 'Expense')`,
    )
    .all() as { id: number; name: string }[];
  const rootIds = new Map(roots.map((root) => [root.name, Number(root.id)]));

  const idByName = new Map<string, number>();
  const insert = (rows: NewCategory[]) => {
    const created = db
      .prepare(
        `INSERT INTO categories (name, parent_id, sort_order, updated_at)
         VALUES ${rows.map(() => "(?, ?, ?, CURRENT_TIMESTAMP)").join(", ")}
         RETURNING id, name`,
      )
      .all(...rows.flatMap((row) => [row.name, row.parentId, row.sortOrder])) as {
      id: number;
      name: string;
    }[];
    for (const row of created) idByName.set(row.name, Number(row.id));
  };

  const starters = starterCategories();
  insert([
    ...withSiblingOrder(INCOME_CHILDREN.map((name) => ({ name, parentId: rootIds.get("Income")! }))),
    ...withSiblingOrder(
      starters
        .filter(({ parent }) => parent === null)
        .map(({ name }) => ({ name, parentId: rootIds.get("Expense")! })),
    ),
  ]);
  insert(
    withSiblingOrder(
      starters
        .filter(({ parent }) => parent !== null)
        .map(({ name, parent }) => ({ name, parentId: idByName.get(parent!)! })),
    ),
  );

  const bucketIds = activeRuleBucketIds(
    db.prepare(ACTIVE_RULE_BUCKETS_SQL).all() as ActiveRuleBucketRow[],
  );
  // Seeded buckets are fi-fore's guess until the household confirms them (#758).
  const insertMapping = db.prepare(ASSUMED_MAPPING_SQL);
  for (const { name, bucket } of starterBuckets()) {
    const ruleCategoryId = bucketIds.get(bucketKey(bucket));
    // An active rule missing a bucket leaves those categories unassigned, as import does.
    if (ruleCategoryId === undefined) continue;
    insertMapping.run(idByName.get(name)!, ruleCategoryId);
  }
  db.exec("DELETE FROM effective_category_mappings;");
  db.exec(REBUILD_EFFECTIVE_MAPPINGS_SQL);
}

export const ASSUMED_MAPPING_SQL = `INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (?, ?, 1)`;

export const ACTIVE_RULE_BUCKETS_SQL = `SELECT rc.id, rc.name, rc.budget_rule_id FROM rule_categories rc
       JOIN budget_rules br ON br.id = rc.budget_rule_id
       WHERE br.is_active = true
       ORDER BY br.id, rc.id`;

export interface ActiveRuleBucketRow {
  id: number;
  name: string;
  budget_rule_id: number;
}

// bucketKey() of each bucket name to rule category id, for the rule getActiveBudgetRule() resolves to when several are flagged active.
export function activeRuleBucketIds(rows: ActiveRuleBucketRow[]): Map<string, number> {
  const activeRuleId = rows[0]?.budget_rule_id;
  return new Map(
    rows
      .filter((row) => row.budget_rule_id === activeRuleId)
      .map((row) => [bucketKey(row.name), Number(row.id)]),
  );
}
