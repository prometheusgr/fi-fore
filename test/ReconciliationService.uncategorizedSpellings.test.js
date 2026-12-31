const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

const MONTH = "2025-01";

describe("Categories tables put every spelling of Uncategorized on one row (#1590)", () => {
  let dbManager;
  let service;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("uncategorized-spellings"));
    service = createTestServices(dbManager).reconciliationService;
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (1, 'Income', NULL), (2, 'Salary', 1), (3, 'Expenses', NULL), (4, 'Groceries', 3)
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed) VALUES
      (1, '${MONTH}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Shop A', -10, 'Uncategorized', 0),
      (2, '${MONTH}-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Shop B', -20, 'uncategorized', 0),
      (3, '${MONTH}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Shop C', -30, ' Uncategorized ', 0),
      (4, '${MONTH}-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Shop D', -40, '  ', 0),
      (5, '${MONTH}-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit A', 100, 'Uncategorized', 0),
      (6, '${MONTH}-08', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit B', 200, 'UNCATEGORIZED', 0),
      (7, '${MONTH}-09', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit C', 300, '', 0)
    `);
  });

  after(async () => {
    await dbManager.close();
  });

  it("lists one Uncategorized row under Other Categories on the spending table", async () => {
    const spend = await service.getCategoryReconciliation(MONTH);
    const other = spend.find((row) => row.category === "Other Categories");
    expect(other.children.map((row) => row.category)).to.deep.equal(["Uncategorized"]);
    expect(other.children[0].actual_total).to.equal(-100);
    expect(other.children[0].transaction_count).to.equal(4);
  });

  it("lists one Uncategorized row on the income table", async () => {
    const income = await service.getIncomeCategoryReconciliation(MONTH);
    const uncategorized = income.filter((row) => row.category.trim().toLowerCase() === "uncategorized" || row.category.trim() === "");
    expect(uncategorized.map((row) => row.category)).to.deep.equal(["Uncategorized"]);
    expect(uncategorized[0].actual_total).to.equal(600);
  });
});
