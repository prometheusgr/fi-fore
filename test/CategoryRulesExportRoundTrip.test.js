/**
 * Category rules round-trip through the full export (#773)
 *
 * The full export is the SQLite backup file: DatabaseManager.backup() uses
 * better-sqlite3's Online Backup API, and every export path (desktop's
 * POST /api/backup, server-mode's GET /api/backup/download and POST
 * /api/backup, close-up automatic backups) goes through it. Restore
 * (POST /api/restore, both modes) swaps that same file back. category_rules
 * rows and the transactions.category_source / pre_rule_category columns are
 * plain tables and columns that ride along with the file copy — this test is
 * the lock that they keep doing so: export, restore into a fresh database,
 * and the rule offer's Undo still restores the previous category.
 */

const { expect } = require("chai");
const fs = require("fs");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

async function removeWithRetry(filePath) {
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(filePath, { force: true });
      return;
    } catch (err) {
      if (err.code === "EPERM" && i < 9) {
        await new Promise((r) => setTimeout(r, 200));
      } else {
        return; // leaked file is disposable; clean-test-databases sweeps it
      }
    }
  }
}

describe("Category rules round-trip through the full export (#773)", function () {
  this.timeout(30000);

  // Managers and files this suite opened, tracked for afterEach cleanup.
  const managers = [];
  const paths = [];

  async function openManager(label) {
    const dbPath = getTestDatabasePath(label);
    paths.push(dbPath, `${dbPath}-wal`, `${dbPath}-shm`);
    const dbManager = DatabaseManager.getTestInstance(dbPath);
    managers.push({ dbManager, dbPath });
    await dbManager.waitUntilReady();
    return { dbManager, dbPath };
  }

  async function createCategory(services, name) {
    await services.categoryService.createCategory(name, null, 0);
    const all = await services.categoryService.getAllCategories();
    return all.find((c) => c.name === name);
  }

  async function readTransaction(dbManager, id) {
    const rows = await dbManager.allAsync(
      `SELECT category, original_category, category_source, pre_rule_category
       FROM transactions WHERE id = ?`,
      [id],
    );
    return rows[0];
  }

  /**
   * A household with one contains rule and one transaction it categorized.
   * The bank's own category ("GROCERY STORE") matches no category name, so a
   * later undo landing on "Merchandise" can only come from pre_rule_category.
   */
  async function seedHouseholdWithRule() {
    const { dbManager } = await openManager("rules-export-src");
    const services = createTestServices(dbManager);
    const groceries = await createCategory(services, "Groceries");
    await createCategory(services, "Merchandise");

    const inserted = await dbManager.allAsync(
      `INSERT INTO transactions
         (date, account_id, description, amount, category, original_category, category_source, reviewed)
       VALUES ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'VONS #2103 05/12', -42, 'Merchandise', 'GROCERY STORE', 'bank', 0)
       RETURNING id`,
    );
    const transactionId = inserted[0].id;

    const { rule, changed } = await services.categoryRuleService.saveAndApply(
      "VONS",
      groceries.id,
    );
    expect(changed.map((c) => c.id)).to.include(transactionId);
    const row = await readTransaction(dbManager, transactionId);
    expect(row).to.include({
      category: "Groceries",
      category_source: "rule",
      pre_rule_category: "Merchandise",
    });
    return { dbManager, rule, transactionId };
  }

  /** The full export, exactly as every backup route calls it. */
  async function exportFull(dbManager) {
    const backupPath = getTestDatabasePath("rules-export-file");
    paths.push(backupPath, `${backupPath}-wal`, `${backupPath}-shm`);
    await dbManager.backup(backupPath);
    return backupPath;
  }

  afterEach(async function () {
    while (managers.length) {
      const { dbManager, dbPath } = managers.pop();
      try {
        await dbManager.close();
      } catch (_) {
        /* best effort cleanup */
      }
      DatabaseManager.clearTestInstance(dbPath);
    }
    while (paths.length) {
      await removeWithRetry(paths.pop());
    }
  });

  it("the exported file contains the rule and the transaction's rule columns", async function () {
    const { dbManager, rule, transactionId } = await seedHouseholdWithRule();
    const backupPath = await exportFull(dbManager);

    const backup = DatabaseManager.getTestInstance(backupPath);
    managers.push({ dbManager: backup, dbPath: backupPath });
    await backup.waitUntilReady();
    const services = createTestServices(backup);

    const rules = await services.categoryRuleService.listRules();
    expect(rules).to.have.length(1);
    expect(rules[0]).to.include({
      id: rule.id,
      match_type: "contains",
      pattern: "VONS",
      category_id: rule.category_id,
      category_name: "Groceries",
    });
    expect(rules[0].created_at).to.be.a("string");

    expect(await readTransaction(backup, transactionId)).to.include({
      category: "Groceries",
      original_category: "GROCERY STORE",
      category_source: "rule",
      pre_rule_category: "Merchandise",
    });
  });

  it("restore into a fresh database keeps the rule, and Undo still restores the previous category", async function () {
    const { dbManager, transactionId } = await seedHouseholdWithRule();
    const backupPath = await exportFull(dbManager);

    // The server-mode restore path: POST /api/restore uploads the file and
    // calls restoreFromBackup({ applyImmediately: true }); the connection
    // reopens transparently on the next request.
    const { dbManager: target } = await openManager("rules-export-target");
    await target.restoreFromBackup(backupPath, { applyImmediately: true });

    const restored = createTestServices(target);
    const rules = await restored.categoryRuleService.listRules();
    expect(rules).to.have.length(1);
    expect(rules[0]).to.include({
      match_type: "contains",
      pattern: "VONS",
      category_name: "Groceries",
    });

    // The restored rule still governs: the same match and winner logic works.
    const matcher = await restored.categoryRuleService.getMatcher();
    expect(matcher("VONS #2103 05/19")).to.include({
      match_type: "contains",
      pattern: "VONS",
    });

    // The rule offer's Undo, on the restored database.
    const { restored: undone } = await restored.categoryRuleService.undoRule(
      rules[0].id,
    );
    expect(undone.map((r) => r.id)).to.include(transactionId);
    expect(await readTransaction(target, transactionId)).to.include({
      category: "Merchandise",
      category_source: "bank",
      pre_rule_category: null,
    });
    expect(await restored.categoryRuleService.listRules()).to.have.length(0);
  });

  it("a desktop staged restore hands the next launch a file with the rules in it", async function () {
    const { dbManager, rule, transactionId } = await seedHouseholdWithRule();
    const backupPath = await exportFull(dbManager);

    // The desktop restore path: restoreFromBackup without applyImmediately
    // closes the live database and stages a .pending-restore file the next
    // launch swaps in. The staged file is what carries the rules across.
    const { dbManager: live } = await openManager("rules-export-live");
    const { pendingPath } = await live.restoreFromBackup(backupPath);
    expect(pendingPath).to.equal(`${live.getDatabasePath()}.pending-restore`);
    paths.push(pendingPath, `${pendingPath}-wal`, `${pendingPath}-shm`);

    const staged = DatabaseManager.getTestInstance(pendingPath);
    managers.push({ dbManager: staged, dbPath: pendingPath });
    await staged.waitUntilReady();
    const services = createTestServices(staged);

    const rules = await services.categoryRuleService.listRules();
    expect(rules).to.have.length(1);
    expect(rules[0]).to.include({
      id: rule.id,
      match_type: "contains",
      pattern: "VONS",
      category_name: "Groceries",
    });
    expect(await readTransaction(staged, transactionId)).to.include({
      category: "Groceries",
      category_source: "rule",
      pre_rule_category: "Merchandise",
    });
  });
});
