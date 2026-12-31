const path = require("path");
const fs = require("fs");
const { DatabaseManager } = require("../../dist/database/DatabaseManager");
const {
  TransactionRepository,
} = require("../../dist/repositories/TransactionRepository");
const {
  TransactionService,
} = require("../../dist/services/TransactionService");

// Counter to ensure unique database paths even when called in same millisecond
let dbCounter = 0;

/**
 * Creates a unique test database path for the current test suite
 * @param {string} testName - Name of the test suite (e.g., "validation", "clean-import")
 * @returns {string} Path to the test database
 */
function getTestDatabasePath(testName) {
  const testDir = path.join(process.cwd(), "test", "data");
  if (!fs.existsSync(testDir)) {
    fs.mkdirSync(testDir, { recursive: true });
  }
  // Use both timestamp and counter for uniqueness
  const uniqueId = `${Date.now()}-${process.pid}-${dbCounter++}`;
  return path.join(testDir, `test-${testName}-${uniqueId}.sqlite`);
}

/**
 * Creates a TransactionService with an isolated test database
 * @param {string} testName - Name of the test suite
 * @returns {{service: TransactionService, dbPath: string, cleanup: () => Promise<void>}}
 */
function createTestService(testName) {
  const dbPath = getTestDatabasePath(testName);
  const dbManager = DatabaseManager.getTestInstance(dbPath);
  const repository = new TransactionRepository(dbManager);
  const {
    CategoryRepository,
  } = require("../../dist/repositories/CategoryRepository");
  const { CategoryService } = require("../../dist/services/CategoryService");
  const {
    BudgetRuleRepository,
  } = require("../../dist/repositories/BudgetRuleRepository");
  const categoryRepo = new CategoryRepository(dbManager);
  const categoryService = new CategoryService(
    categoryRepo,
    new BudgetRuleRepository(dbManager),
  );
  const {
    CategoryRuleRepository,
  } = require("../../dist/repositories/CategoryRuleRepository");
  const { CategoryRuleService } = require("../../dist/services/CategoryRuleService");
  const service = new TransactionService(
    repository,
    categoryService,
    new CategoryRuleService(
      new CategoryRuleRepository(dbManager),
      repository,
      categoryService,
    ),
  );

  const cleanup = async () => {
    await service.cleanup();
    // Delete the test database file after cleanup
    try {
      if (fs.existsSync(dbPath)) {
        // Try multiple times due to Windows file locking
        for (let i = 0; i < 5; i++) {
          try {
            fs.unlinkSync(dbPath);
            break;
          } catch (e) {
            if (i === 4) throw e;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
      }
    } catch (e) {
      console.warn(`Failed to delete test database ${dbPath}:`, e.message);
    }
  };

  return { service, dbPath, cleanup };
}

/**
 * Creates all necessary repositories for a test database instance
 * @param {DatabaseManager} dbManager - The test database manager
 * @returns {Object} Object containing all repositories
 */
function createTestRepositories(dbManager) {
  const {
    TransactionRepository,
  } = require("../../dist/repositories/TransactionRepository");
  const {
    ReconciliationRepository,
  } = require("../../dist/repositories/ReconciliationRepository");
  const {
    ForecastRepository,
  } = require("../../dist/repositories/ForecastRepository");
  const {
    CategoryRepository,
  } = require("../../dist/repositories/CategoryRepository");
  const {
    BudgetRuleRepository,
  } = require("../../dist/repositories/BudgetRuleRepository");
  const {
    ScenarioRepository,
  } = require("../../dist/repositories/ScenarioRepository");
  const {
    AccountRepository,
  } = require("../../dist/repositories/AccountRepository");
  const {
    UserPreferenceRepository,
  } = require("../../dist/repositories/UserPreferenceRepository");
  const {
    CsvColumnMappingRepository,
  } = require("../../dist/repositories/CsvColumnMappingRepository");
  const {
    CategoryRuleRepository,
  } = require("../../dist/repositories/CategoryRuleRepository");

  return {
    transactionRepo: new TransactionRepository(dbManager),
    reconciliationRepo: new ReconciliationRepository(dbManager),
    forecastRepo: new ForecastRepository(dbManager),
    categoryRepo: new CategoryRepository(dbManager),
    budgetRuleRepo: new BudgetRuleRepository(dbManager),
    scenarioRepo: new ScenarioRepository(dbManager),
    accountRepo: new AccountRepository(dbManager),
    userPreferenceRepo: new UserPreferenceRepository(dbManager),
    csvColumnMappingRepo: new CsvColumnMappingRepository(dbManager),
    categoryRuleRepo: new CategoryRuleRepository(dbManager),
  };
}

// Short names tests already use, mapped to the ServiceContainer keys they resolve to.
const TEST_REPOSITORY_KEYS = {
  transactionRepo: "transactionRepository",
  reconciliationRepo: "reconciliationRepository",
  forecastRepo: "forecastRepository",
  categoryRepo: "categoryRepository",
  budgetRuleRepo: "budgetRuleRepository",
  scenarioRepo: "scenarioRepository",
  accountRepo: "accountRepository",
  userPreferenceRepo: "userPreferenceRepository",
  csvColumnMappingRepo: "csvColumnMappingRepository",
  categoryRuleRepo: "categoryRuleRepository",
};

const TEST_SERVICE_KEYS = [
  "starterOfferService",
  "categoryBudgetService",
  "transactionService",
  "reconciliationService",
  "forecastService",
  "categoryService",
  "accountService",
  "budgetRuleService",
  "scenarioService",
  "monthlySummaryService",
  "creditSpendingService",
  "userPreferenceService",
  "csvMappingService",
  "categoryRuleService",
  "getMonthlyReconciliationUseCase",
  "matchingService",
  "categoriesPageService",
  "householdClockService",
];

// The app's own wiring (ServiceContainer.forDatabase), so tests exercise what production runs.
function createTestServices(dbManager) {
  const { ServiceContainer } = require("../../dist/core/ServiceContainer");
  const container = ServiceContainer.forDatabase(dbManager);
  const services = Object.fromEntries(TEST_SERVICE_KEYS.map((key) => [key, container.get(key)]));
  const repos = Object.fromEntries(
    Object.entries(TEST_REPOSITORY_KEYS).map(([name, key]) => [name, container.get(key)]),
  );
  return { ...services, ...repos };
}

// A household on the stored-name schema (076 waits, #1724): setupSql runs at 075 and must leave an unlinked name.
async function openStoredNameDatabase(testName, setupSql) {
  const BetterSqlite3 = require("better-sqlite3");
  const { MigrationRunner } = require("../../dist/database/MigrationRunner");
  // Required here, not at the top: a suite that clears the require cache would leave a stale class (instanceof fails).
  const { DatabaseManager: CurrentDatabaseManager } = require("../../dist/database/DatabaseManager");
  const dbPath = getTestDatabasePath(testName);
  const raw = new BetterSqlite3(dbPath);
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try {
    await new MigrationRunner(raw, path.join(__dirname, "..", "..", "src", "database", "migrations"), true).runMigrations({ targetVersion: 75 });
    raw.exec(setupSql);
    raw.close();
    const dbManager = CurrentDatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    if (!(await dbManager.storesAccountNames())) throw new Error("openStoredNameDatabase: setupSql left no row naming a missing account");
    return dbManager;
  } finally {
    console.log = log;
    console.warn = warn;
  }
}

module.exports = {
  openStoredNameDatabase,
  getTestDatabasePath,
  createTestService,
  createTestRepositories,
  createTestServices,
};
