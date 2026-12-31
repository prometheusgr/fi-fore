const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("Cross-month matches in the month's totals (#1467)", () => {
  let service;
  let dbManager;
  let reconciliationRepo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("cross-month-note"));
    const services = createTestServices(dbManager);
    service = services.reconciliationService;
    reconciliationRepo = services.reconciliationRepo;
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Salary', 1), (3, 'Expenses', NULL), (4, 'Phone', 3)
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
  });

  async function threePaycheckMonth() {
    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
      (1, 'Salary', 2000, 'monthly', '2026-11', 'Paycheck')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
      (1, '2026-11-14', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ACME Payroll', 2000, 'Salary'),
      (2, '2026-11-28', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'ACME Payroll', 2000, 'Salary')
    `);
    await reconciliationRepo.createMatch(1, 1, "manual", 100, null, "2026-11");
    await reconciliationRepo.createMatch(1, 2, "manual", 100, null, "2026-12");
  }

  it("lists a transaction counted toward next month's plan on its own month", async () => {
    await threePaycheckMonth();

    const nov = await service.getMonthlyReconciliation("2026-11");

    expect(nov.summary.cross_month_matches).to.deep.equal([
      {
        flow: "income",
        direction: "out",
        date: "2026-11-28",
        description: "ACME Payroll",
        amount: 2000,
        other_month: "2026-12",
      },
    ]);
  });

  it("lists a forecast paid by the prior month's transaction on the forecast's month", async () => {
    await threePaycheckMonth();

    const dec = await service.getMonthlyReconciliation("2026-12");

    expect(dec.summary.cross_month_matches).to.deep.equal([
      {
        flow: "income",
        direction: "in",
        date: "2026-11-28",
        description: "ACME Payroll",
        amount: 2000,
        other_month: "2026-11",
      },
    ]);
  });

  it("puts a month-end bill matched to next month under spending", async () => {
    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
      (1, 'Phone', -80, 'monthly', '2026-10', 'Verizon')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
      (1, '2026-10-31', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'VERIZON', -80, 'Phone')
    `);
    await reconciliationRepo.createMatch(1, 1, "manual", 100, null, "2026-11");

    const oct = await service.getMonthlyReconciliation("2026-10");

    expect(oct.summary.cross_month_matches.map((m) => [m.flow, m.direction, m.other_month])).to.deep.equal([
      ["expenses", "out", "2026-11"],
    ]);
  });

  it("lists nothing when no match crosses the month edge", async () => {
    await threePaycheckMonth();
    await dbManager.runAsync("DELETE FROM reconciliation_matches WHERE transaction_id = 2");

    const nov = await service.getMonthlyReconciliation("2026-11");

    expect(nov.summary.cross_month_matches).to.deep.equal([]);
  });
});
