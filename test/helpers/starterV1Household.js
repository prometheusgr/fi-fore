// Households as they stood before the starter tree: the frozen v1 list (starterV1.js) under Expense,
// no starter_defaults_version row. The test database opens seeded with the tree, so this replaces it.
const { V1_SPENDING } = require("./starterV1");

const V1_BUCKETS = {
  Needs: ["Automotive", "Child/Dependent", "Childcare", "Education", "Gasoline/Fuel", "Groceries", "Healthcare/Medical",
    "Home Maintenance", "Insurance", "Loans", "Mortgages", "Rent", "Taxes", "Telephone", "Utilities"],
  Wants: ["Charitable Giving", "Clothing/Shoes", "Dues & Subscriptions", "Electronics", "Entertainment", "Gifts", "Hobbies",
    "Home Improvement", "Online Services", "Personal Care", "Restaurants", "Travel"],
  Savings: ["Investments", "Retirement Contributions", "Savings"],
};

async function clearStarterTree(db) {
  await db.runAsync(`DELETE FROM category_rule_mappings`);
  await db.runAsync(`DELETE FROM effective_category_mappings`);
  await db.runAsync(
    `DELETE FROM categories WHERE name NOT IN ('Income', 'Expense', 'Paycheck', 'Interest', 'Dividends', 'Other Income')`,
  );
  await db.runAsync(`DELETE FROM user_preferences WHERE preference_key = 'starter_defaults_version'`);
}

async function categoryId(db, name) {
  const row = await db.getAsync(`SELECT id FROM categories WHERE name = ?`, [name]);
  return row ? Number(row.id) : null;
}

/**
 * @param {object} db DatabaseManager
 * @param {{ mappings?: "assumed" | "chosen" | "none", names?: string[] }} options
 *   assumed: seeded flat (#757); chosen: imports only (#272 buckets, assumed = 0); none: no buckets
 */
async function seedV1Household(db, { mappings = "assumed", names = V1_SPENDING } = {}) {
  await clearStarterTree(db);
  const expense = await categoryId(db, "Expense");
  let order = 0;
  for (const name of names) {
    await db.runAsync(`INSERT INTO categories (name, parent_id, sort_order) VALUES (?, ?, ?)`, [name, expense, order++]);
  }
  if (mappings === "none") return;
  for (const [bucket, bucketNames] of Object.entries(V1_BUCKETS)) {
    const rule = await db.getAsync(
      `SELECT rc.id FROM rule_categories rc JOIN budget_rules br ON br.id = rc.budget_rule_id
       WHERE br.is_active = true AND LOWER(rc.name) = ? ORDER BY rc.id`,
      [bucket.toLowerCase()],
    );
    for (const name of bucketNames) {
      const id = await categoryId(db, name);
      if (id === null || !rule) continue;
      await db.runAsync(
        `INSERT INTO category_rule_mappings (category_id, rule_category_id, assumed) VALUES (?, ?, ?)`,
        [id, Number(rule.id), mappings === "assumed" ? 1 : 0],
      );
    }
  }
}

// Every table the offer must leave alone, as rows, so before and after can be compared.
async function snapshot(db) {
  const tables = ["categories", "category_rule_mappings", "transactions", "forecasts", "category_rules", "user_preferences",
    "category_reconciliation_notes", "effective_category_mappings"];
  const result = {};
  for (const table of tables) {
    try {
      result[table] = await db.allAsync(`SELECT * FROM ${table} ORDER BY 1, 2`);
    } catch {
      result[table] = null;
    }
  }
  return result;
}

module.exports = { seedV1Household, snapshot, categoryId };
