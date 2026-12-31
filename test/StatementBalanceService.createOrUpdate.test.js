const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
} = require("./helpers/testDatabase");
const {
  StatementBalanceRepository,
} = require("../dist/repositories/StatementBalanceRepository");
const {
  StatementBalanceService,
} = require("../dist/services/StatementBalanceService");
const {
  AccountRepository,
} = require("../dist/repositories/AccountRepository");

describe("StatementBalanceService.createOrUpdateStatementBalance", () => {
  let service;
  let repository;
  let accountRepo;
  let dbManager;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    const testDbPath = getTestDatabasePath("sb-create-or-update");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    repository = new StatementBalanceRepository(dbManager);
    accountRepo = new AccountRepository(dbManager);
    service = new StatementBalanceService(repository, accountRepo);

    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    // Clean up default data
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  it("should create a new statement balance when none exists for account+date", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Savings', 'cash')"
    );

    const result = await service.createOrUpdateStatementBalance({
      account_id: 1,
      statement_date: "2026-03-15",
      balance: 1500.50,
      notes: "Auto-imported from CSV",
    });

    expect(result.success).to.be.true;
    expect(result.message).to.include("created");

    const stored = await repository.getByAccountAndDate(1, "2026-03-15");
    expect(stored).to.not.be.null;
    expect(stored.balance).to.equal(1500.50);
    expect(stored.notes).to.equal("Auto-imported from CSV");
  });

  it("should update existing statement balance for same account+date", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Savings', 'cash')"
    );

    // Create initial balance
    await service.createOrUpdateStatementBalance({
      account_id: 1,
      statement_date: "2026-03-15",
      balance: 1500.50,
      notes: "Auto-imported from CSV",
    });

    // Update with new balance
    const result = await service.createOrUpdateStatementBalance({
      account_id: 1,
      statement_date: "2026-03-15",
      balance: 1750.00,
      notes: "Auto-imported from CSV",
    });

    expect(result.success).to.be.true;
    expect(result.message).to.include("updated");

    const stored = await repository.getByAccountAndDate(1, "2026-03-15");
    expect(stored).to.not.be.null;
    expect(stored.balance).to.equal(1750.00);
  });

  it("should fail when account does not exist", async () => {
    const result = await service.createOrUpdateStatementBalance({
      account_id: 999,
      statement_date: "2026-03-15",
      balance: 1500.50,
    });

    expect(result.success).to.be.false;
    expect(result.message).to.include("Account not found");
  });

  it("should not affect other accounts' statement balances", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Savings', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (2, 'Checking', 'cash')"
    );

    await service.createOrUpdateStatementBalance({
      account_id: 1,
      statement_date: "2026-03-15",
      balance: 1000.00,
    });
    await service.createOrUpdateStatementBalance({
      account_id: 2,
      statement_date: "2026-03-15",
      balance: 2000.00,
    });

    const sb1 = await repository.getByAccountAndDate(1, "2026-03-15");
    const sb2 = await repository.getByAccountAndDate(2, "2026-03-15");
    expect(sb1.balance).to.equal(1000.00);
    expect(sb2.balance).to.equal(2000.00);
  });
});

describe("StatementBalanceRepository.getByAccountAndDate", () => {
  let repository;
  let dbManager;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    const testDbPath = getTestDatabasePath("sb-get-by-acct-date");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    repository = new StatementBalanceRepository(dbManager);

    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  it("should return null when no balance exists for account+date", async () => {
    const result = await repository.getByAccountAndDate(1, "2026-03-15");
    expect(result).to.be.null;
  });

  it("should return the statement balance for matching account+date", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Savings', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO statement_balances (account_id, statement_date, balance, notes) VALUES (1, '2026-03-15', 1500.50, 'test')"
    );

    const result = await repository.getByAccountAndDate(1, "2026-03-15");
    expect(result).to.not.be.null;
    expect(result.account_id).to.equal(1);
    expect(result.statement_date).to.equal("2026-03-15");
    expect(result.balance).to.equal(1500.50);
    expect(result.notes).to.equal("test");
  });

  it("should not return balances for different dates", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Savings', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (1, '2026-03-15', 1500.50)"
    );

    const result = await repository.getByAccountAndDate(1, "2026-03-16");
    expect(result).to.be.null;
  });
});
