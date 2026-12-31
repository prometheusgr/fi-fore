const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestRepositories,
} = require("./helpers/testDatabase");

describe("AccountRepository.getAccountImportStatuses", () => {
  let accountRepo;
  let dbManager;

  const DB_INIT_DELAY_MS = 1000;

  before(async () => {
    const testDbPath = getTestDatabasePath("account-import-status");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    const repos = createTestRepositories(dbManager);
    accountRepo = repos.accountRepo;

    await new Promise((resolve) => setTimeout(resolve, DB_INIT_DELAY_MS));

    // Clean up default data
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM bank_live_connections");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  it("should return empty array when no accounts exist", async () => {
    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses).to.be.an("array").that.is.empty;
  });

  it("should return null dates for accounts with no transactions", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses).to.have.lengthOf(1);
    expect(statuses[0].account_id).to.equal(1);
    expect(statuses[0].account_name).to.equal("Checking");
    expect(statuses[0].account_type).to.equal("cash");
    expect(statuses[0].last_transaction_date).to.be.null;
    expect(statuses[0].last_imported_date).to.be.null;
  });

  it("should return correct last transaction date", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Payment 1', -50, 'Food')"
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-10', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Payment 2', -30, 'Food')"
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-02-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Payment 3', -20, 'Food')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses).to.have.lengthOf(1);
    expect(statuses[0].last_transaction_date).to.equal("2026-03-10");
  });

  it("should return correct last imported date based on created_at", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')"
    );
    // Insert transactions - created_at defaults to CURRENT_TIMESTAMP
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Payment 1', -50, 'Food')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses).to.have.lengthOf(1);
    // last_imported_date should be a non-null timestamp string (today's date)
    expect(statuses[0].last_imported_date).to.not.be.null;
    expect(statuses[0].last_imported_date).to.be.a("string");
  });

  it("should return statuses for multiple accounts", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Credit Card', 'credit')"
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', -50, 'Food')"
    );
    // Credit Card has no transactions

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses).to.have.lengthOf(2);

    const checking = statuses.find((s) => s.account_name === "Checking");
    const credit = statuses.find((s) => s.account_name === "Credit Card");

    expect(checking.last_transaction_date).to.equal("2026-03-01");
    expect(checking.last_imported_date).to.not.be.null;

    expect(credit.last_transaction_date).to.be.null;
    expect(credit.last_imported_date).to.be.null;
  });

  it("should be ordered by account name", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Zeta', 'cash'), (2, 'Alpha', 'credit')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses[0].account_name).to.equal("Alpha");
    expect(statuses[1].account_name).to.equal("Zeta");
  });

  it("should update last_imported_date when touchLastImportedAt is called", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')"
    );

    // Before touch: no import date
    let statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses[0].last_imported_date).to.be.null;

    // Touch
    await accountRepo.touchLastImportedAt(1);

    // After touch: has import date
    statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses[0].last_imported_date).to.not.be.null;
    expect(statuses[0].last_imported_date).to.be.a("string");
  });

  it("should use last_imported_at over created_at when more recent", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')"
    );
    // Insert a transaction with an old created_at
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category, created_at) VALUES ('2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', -50, 'Food', '2026-01-15 10:00:00')"
    );

    // Touch last_imported_at (will be CURRENT_TIMESTAMP, which is newer)
    await accountRepo.touchLastImportedAt(1);

    const statuses = await accountRepo.getAccountImportStatuses();
    // last_imported_date should be from the touch (recent), not from 2026-01-15
    expect(statuses[0].last_imported_date).to.not.include("2026-01-15");
    // Should be a recent timestamp (within current year at minimum)
    const currentYear = new Date().getFullYear().toString();
    expect(statuses[0].last_imported_date).to.include(currentYear);
  });

  it("should handle case-insensitive account name matching", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-02-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('checking')) ORDER BY name = 'checking' DESC, id LIMIT 1), 'Pay', -50, 'Food')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses).to.have.lengthOf(1);
    expect(statuses[0].last_transaction_date).to.equal("2026-02-15");
  });

  it("reports the live provider as the source of a linked account (#699)", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Savings', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id) VALUES (1, 'simplefin', 'ext-1')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses.map((s) => [s.account_name, s.source])).to.deep.equal([
      ["Checking", "simplefin"],
      ["Savings", null],
    ]);
  });
  it("carries the live connection's sync status and error (#740)", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Savings', 'cash')"
    );
    await dbManager.runAsync(
      "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_error) VALUES (1, 'simplefin', 'ext-1', 'needs_reauth', 'SimpleFIN: Authentication required')"
    );

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses.map((s) => [s.account_name, s.sync_status, s.last_error])).to.deep.equal([
      ["Checking", "needs_reauth", "SimpleFIN: Authentication required"],
      ["Savings", null, null],
    ]);
  });

  it("carries how each account's last import arrived, kept by an import check that names none (#2397)", async () => {
    await dbManager.runAsync(
      "INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Savings', 'cash'), (3, 'Visa', 'credit')"
    );

    await accountRepo.touchLastImportedAt(1, "bank-browser");
    await accountRepo.touchLastImportedAt(2, "upload");
    await accountRepo.touchLastImportedAt(1);

    const statuses = await accountRepo.getAccountImportStatuses();
    expect(statuses.map((s) => [s.account_name, s.import_route])).to.deep.equal([
      ["Checking", "bank-browser"],
      ["Savings", "upload"],
      ["Visa", null],
    ]);
  });
});
