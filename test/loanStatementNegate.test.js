// A loan statement balance entered as positive is auto-negated to match the codebase convention (#2749).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { StatementBalanceRepository } = require("../dist/repositories/StatementBalanceRepository");
const { StatementBalanceService } = require("../dist/services/StatementBalanceService");
const { AccountRepository } = require("../dist/repositories/AccountRepository");
const { LoanRepository } = require("../dist/repositories/LoanRepository");

describe("loan statement auto-negate (#2749)", () => {
  let service;
  let repository;
  let accountRepo;
  let loanRepo;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("loan-stmt-negate"));
    repository = new StatementBalanceRepository(dbManager);
    accountRepo = new AccountRepository(dbManager);
    loanRepo = new LoanRepository(dbManager);
    service = new StatementBalanceService(repository, accountRepo, undefined, loanRepo);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM loans");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM loans");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  async function insertLoanAccount(id, name) {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (?, ?, 'credit')", [id, name]);
    await dbManager.runAsync("INSERT INTO loans (account_id, annual_rate) VALUES (?, 5.0)", [id]);
  }

  async function insertCashAccount(id, name) {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (?, ?, 'cash')", [id, name]);
  }

  async function insertCreditCard(id, name) {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (?, ?, 'credit')", [id, name]);
  }

  it("negates a positive balance on a loan statement", async () => {
    await insertLoanAccount(1, "Mortgage");
    const result = await service.createStatementBalance({
      account_id: 1,
      statement_date: "2026-12-10",
      balance: 150000.5,
    });
    expect(result.success).to.be.true;
    const statement = await repository.getLatestStatementBalance(1);
    expect(statement.balance).to.equal(-150000.5);
  });

  it("keeps a negative balance on a loan statement unchanged", async () => {
    await insertLoanAccount(1, "Mortgage");
    const result = await service.createStatementBalance({
      account_id: 1,
      statement_date: "2026-12-10",
      balance: -50000,
    });
    expect(result.success).to.be.true;
    const statement = await repository.getLatestStatementBalance(1);
    expect(statement.balance).to.equal(-50000);
  });

  it("keeps zero balance on a loan unchanged", async () => {
    await insertLoanAccount(1, "Mortgage");
    const result = await service.createStatementBalance({
      account_id: 1,
      statement_date: "2026-12-10",
      balance: 0,
    });
    expect(result.success).to.be.true;
    const statement = await repository.getLatestStatementBalance(1);
    expect(statement.balance).to.equal(0);
  });

  it("does not negate a positive balance on a cash account", async () => {
    await insertCashAccount(1, "Checking");
    const result = await service.createStatementBalance({
      account_id: 1,
      statement_date: "2026-12-10",
      balance: 5000,
    });
    expect(result.success).to.be.true;
    const statement = await repository.getLatestStatementBalance(1);
    expect(statement.balance).to.equal(5000);
  });

  it("does not negate a positive balance on a credit card (not a loan)", async () => {
    await insertCreditCard(1, "Visa");
    const result = await service.createStatementBalance({
      account_id: 1,
      statement_date: "2026-12-10",
      balance: 100,
    });
    expect(result.success).to.be.true;
    const statement = await repository.getLatestStatementBalance(1);
    expect(statement.balance).to.equal(100);
  });

  it("auto-negates on createOrUpdate too", async () => {
    await insertLoanAccount(1, "Mortgage");
    const result = await service.createOrUpdateStatementBalance({
      account_id: 1,
      statement_date: "2026-12-10",
      balance: 80000,
    });
    expect(result.success).to.be.true;
    const statement = await repository.getLatestStatementBalance(1);
    expect(statement.balance).to.equal(-80000);
  });
});
