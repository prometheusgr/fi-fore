const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  TransactionRepository,
} = require("../dist/repositories/TransactionRepository");
const { summarizeCashChurn } = require("../dist/utils/cashStatusMath");
const {
  getTestDatabasePath,
} = require("./helpers/testDatabase");

describe("TransactionRepository.getCashChurnTransactionsForMonth, summed as Cash Status sums it", () => {
  let dbManager;
  let repo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("cash-churn"),
    );
    await dbManager.waitUntilReady();
    repo = new TransactionRepository(dbManager);

    // Create test accounts
    await dbManager.runAsync(`
      INSERT INTO accounts (name, account_type) VALUES
      ('Checking', 'cash'),
      ('Savings', 'cash'),
      ('Credit Card', 'credit'),
      ('Brokerage', 'investment')
    `);
  });

  after(async () => {
    await repo.cleanup();
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM transactions");
  });

  it("should return zeros when no transactions exist", async () => {
    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(0);
    expect(result.totalOutflows).to.equal(0);
    expect(result.inflowCount).to.equal(0);
    expect(result.outflowCount).to.equal(0);
  });

  it("should separate inflows and outflows for cash accounts", async () => {
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 5000, 'Income'),
      ('2026-03-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -1500, 'Housing'),
      ('2026-03-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -300, 'Food'),
      ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Transfer In', 1000, 'Transfer'),
      ('2026-03-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Freelance', 800, 'Income')
    `);

    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(6800); // 5000 + 1000 + 800
    expect(result.totalOutflows).to.equal(-1800); // -1500 + -300
    expect(result.inflowCount).to.equal(3);
    expect(result.outflowCount).to.equal(2);
  });

  it("should exclude credit and investment account transactions", async () => {
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Salary', 3000, 'Income'),
      ('2026-03-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Credit Card')) ORDER BY name = 'Credit Card' DESC, id LIMIT 1), 'Purchase', -200, 'Shopping'),
      ('2026-03-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Brokerage')) ORDER BY name = 'Brokerage' DESC, id LIMIT 1), 'Dividend', 500, 'Income'),
      ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bill', -100, 'Utilities')
    `);

    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(3000); // Only Checking salary
    expect(result.totalOutflows).to.equal(-100); // Only Checking bill
    expect(result.inflowCount).to.equal(1);
    expect(result.outflowCount).to.equal(1);
  });

  it("should only include transactions from the specified month", async () => {
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-02-28', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Feb Income', 1000, 'Income'),
      ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Mar Income', 2000, 'Income'),
      ('2026-03-31', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Mar Expense', -500, 'Food'),
      ('2026-04-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Apr Income', 3000, 'Income')
    `);

    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(2000);
    expect(result.totalOutflows).to.equal(-500);
    expect(result.inflowCount).to.equal(1);
    expect(result.outflowCount).to.equal(1);
  });

  it("should handle multiple cash accounts", async () => {
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Deposit', 2000, 'Income'),
      ('2026-03-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Deposit', 500, 'Income'),
      ('2026-03-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Withdrawal', -300, 'Expenses'),
      ('2026-03-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Withdrawal', -100, 'Expenses')
    `);

    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(2500); // 2000 + 500
    expect(result.totalOutflows).to.equal(-400); // -300 + -100
    expect(result.inflowCount).to.equal(2);
    expect(result.outflowCount).to.equal(2);
  });

  it("should leave both legs of a checking-to-savings transfer out of inflows and outflows", async () => {
    await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (1, (SELECT id FROM accounts WHERE name = 'Checking'), (SELECT id FROM accounts WHERE name = 'Savings'))");
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category, transfer_id) VALUES
      ('2026-03-01', (SELECT id FROM accounts WHERE name = 'Checking'), 'Salary', 5000, 'Income', NULL),
      ('2026-03-10', (SELECT id FROM accounts WHERE name = 'Checking'), 'Groceries', -300, 'Food', NULL),
      ('2026-03-15', (SELECT id FROM accounts WHERE name = 'Checking'), 'To savings', -5000, 'Transfer', 1),
      ('2026-03-15', (SELECT id FROM accounts WHERE name = 'Savings'), 'From checking', 5000, 'Transfer', 1)
    `);

    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(5000);
    expect(result.totalOutflows).to.equal(-300);
    expect(result.inflowCount).to.equal(1);
    expect(result.outflowCount).to.equal(1);
  });

  const transferBetween = async (from, to, amount, date) => {
    await dbManager.runAsync(
      "INSERT INTO transfers (from_account_id, to_account_id) VALUES ((SELECT id FROM accounts WHERE name = ?), (SELECT id FROM accounts WHERE name = ?))",
      [from, to],
    );
    const { id } = (await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers"))[0];
    for (const [name, amt] of [[from, -amount], [to, amount]]) {
      await dbManager.runAsync(
        "INSERT INTO transactions (date, account_id, description, amount, category, transfer_id) VALUES (?, (SELECT id FROM accounts WHERE name = ?), 'Transfer', ?, 'Transfer', ?)",
        [date, name, amt, id],
      );
    }
  };

  it("should count a checking-to-card payment as outflow", async () => {
    await transferBetween("Checking", "Credit Card", 400, "2026-03-12");
    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalOutflows).to.equal(-400);
    expect(result.outflowCount).to.equal(1);
    expect(result.totalInflows).to.equal(0);
  });

  it("should count a checking-to-brokerage move as outflow", async () => {
    await transferBetween("Checking", "Brokerage", 1000, "2026-03-12");
    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalOutflows).to.equal(-1000);
    expect(result.outflowCount).to.equal(1);
    expect(result.totalInflows).to.equal(0);
  });

  it("should count a brokerage-to-checking move as inflow", async () => {
    await transferBetween("Brokerage", "Checking", 700, "2026-03-12");
    const result = summarizeCashChurn(await repo.getCashChurnTransactionsForMonth("2026-03"));
    expect(result.totalInflows).to.equal(700);
    expect(result.inflowCount).to.equal(1);
    expect(result.totalOutflows).to.equal(0);
  });
});
