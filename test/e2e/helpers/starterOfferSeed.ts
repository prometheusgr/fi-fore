import Database from "better-sqlite3";
// The unit suites' frozen v1 household, reused as is: the e2e database opens as the tree.
import { seedV1Household } from "../../helpers/starterV1Household";

type Params = unknown[];

// The fixture speaks DatabaseManager's async API; this answers it from the worker's sqlite file.
function asDatabaseManager(db: Database.Database) {
  return {
    runAsync: async (sql: string, params: Params = []) => db.prepare(sql).run(...params),
    getAsync: async (sql: string, params: Params = []) => db.prepare(sql).get(...params),
    allAsync: async (sql: string, params: Params = []) => db.prepare(sql).all(...params),
  };
}

/** The household as it stood before the starter tree, with one Mortgages transaction to follow a rename. */
export async function seedV1Categories(dbPath: string): Promise<void> {
  const db = new Database(dbPath);
  try {
    db.pragma("busy_timeout = 5000");
    await seedV1Household(asDatabaseManager(db));
    db.prepare(
      `INSERT INTO transactions (date, account_id, description, amount, category)
       VALUES ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Mortgage payment', -1200, 'Mortgages')`,
    ).run();
  } finally {
    db.close();
  }
}
