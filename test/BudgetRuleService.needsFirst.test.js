const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("BudgetRuleService.getNeedsFirstReading (#616)", () => {
  let service;
  let dbManager;
  const months = ["2026-07", "2026-08", "2026-09"];
  const BENCHMARK = 67.8;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("needs-first"));
    service = createTestServices(dbManager).budgetRuleService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of ["transactions", "forecasts", "category_rule_mappings", "rule_categories", "budget_rules", "categories", "accounts"]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    await service.createBudgetRule("50/30/20", "", [
      { name: "Needs", percentage: 50 },
      { name: "Wants", percentage: 30 },
      { name: "Savings", percentage: 20 },
    ]).then((id) => service.setActiveBudgetRule(id));
    const rule = await service.getActiveBudgetRule();
    const bucket = (name) => rule.categories.find((c) => c.name === name).id;
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Rent', NULL), (3, 'Car payment', NULL), (4, 'Childcare', NULL),
      (5, 'Groceries', NULL), (6, 'Dining', NULL)
    `);
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    await dbManager.runAsync(`
      INSERT INTO category_rule_mappings (category_id, rule_category_id) VALUES
      (2, ${bucket("Needs")}), (3, ${bucket("Needs")}), (4, ${bucket("Needs")}), (5, ${bucket("Needs")}),
      (6, ${bucket("Wants")})
    `);
  });

  const seedMonth = (month, { rent = 2000 } = {}) =>
    dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('${month}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
      ('${month}-02', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -${rent}, 'Rent'),
      ('${month}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Car', -500, 'Car payment'),
      ('${month}-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Daycare', -400, 'Childcare'),
      ('${month}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Food', -100, 'Groceries'),
      ('${month}-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -200, 'Dining')
    `);

  it("reads needs above the band for three months from the same figures as the Mix", async () => {
    for (const month of months) await seedMonth(month);

    const reading = await service.getNeedsFirstReading("2026-09", BENCHMARK);
    const mix = await service.getMonthMix("2026-09");

    expect(reading.months).to.deep.equal(months);
    expect(reading.needsRatio).to.equal((mix.actual.actualAmounts.needs / mix.actual.averageIncome) * 100);
    expect(reading.needsRatio).to.equal(75);
    expect(reading.needs).to.equal(mix.actual.actualAmounts.needs);
    expect(reading.parts.map((part) => part.category)).to.deep.equal(["Rent", "Car payment", "Childcare"]);
  });

  it("gives no reading when one month in the window is under the band", async () => {
    await seedMonth(months[0]);
    await seedMonth(months[1], { rent: 1000 });
    await seedMonth(months[2]);

    expect(await service.getNeedsFirstReading("2026-09", BENCHMARK)).to.equal(null);
  });

  it("gives no reading with no band", async () => {
    for (const month of months) await seedMonth(month);

    expect(await service.getNeedsFirstReading("2026-09", null)).to.equal(null);
  });
});
