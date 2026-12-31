const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestRepositories } = require("./helpers/testDatabase");

describe("AccountRepository statement gap (#2315)", () => {
  let accountRepo;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("statement-gap"));
    accountRepo = createTestRepositories(dbManager).accountRepo;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (201, 'Gap Checking', 'cash')");
  });

  const tx = (date, amount) =>
    dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 201, 'row', ?, 'Misc')", [date, amount]);
  const statement = (date, balance) =>
    dbManager.runAsync("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (201, ?, ?)", [date, balance]);
  const batch = async () => {
    const [row] = await accountRepo.getBatchBalanceDiscrepancies([{ id: 201, statementDate: "2026-06-01", statementBalance: 3800 }]);
    return row;
  };

  it("an opening statement with later transactions is no discrepancy", async () => {
    await statement("2026-06-01", 3800);
    await tx("2026-06-05", -100);
    const single = await accountRepo.getBalanceWithDiscrepancy(201);
    expect(single.calculated_balance).to.equal(3700);
    expect(single.balance_discrepancy).to.equal(0);
    expect((await batch()).balance_discrepancy).to.equal(0);
  });

  it("an opening statement with transactions dated before it is no discrepancy", async () => {
    await tx("2026-05-20", -50);
    await statement("2026-06-01", 3800);
    expect((await accountRepo.getBalanceWithDiscrepancy(201)).balance_discrepancy).to.equal(0);
  });

  it("a later statement that matches the previous one plus the transactions between is no discrepancy", async () => {
    await statement("2026-06-01", 3800);
    await tx("2026-06-10", -300);
    await statement("2026-06-30", 3500);
    await tx("2026-07-02", -20);
    expect((await accountRepo.getBalanceWithDiscrepancy(201)).balance_discrepancy).to.equal(0);
  });

  it("a later statement that disagrees reports the gap", async () => {
    await statement("2026-06-01", 3800);
    await tx("2026-06-10", -300);
    await statement("2026-06-30", 3400);
    const single = await accountRepo.getBalanceWithDiscrepancy(201);
    expect(single.balance_discrepancy).to.equal(100);
    const [row] = await accountRepo.getBatchBalanceDiscrepancies([{ id: 201, statementDate: "2026-06-30", statementBalance: 3400 }]);
    expect(row.balance_discrepancy).to.equal(100);
    expect(row.calculated_balance).to.equal(3400);
  });
});
