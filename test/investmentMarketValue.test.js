const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { BankBalanceService } = require("../dist/services/BankBalanceService");
const { buildAccountSummary } = require("../dist/utils/accountSummary");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

function account(id, type, total, extra = {}) {
  return { id, name: `A${id}`, account_type: type, transaction_count: 1, total_balance: total, ...extra };
}

const balanceIn = (summary, type) => summary.groups.find((g) => g.type === type).accounts[0].balance;

describe("Investment accounts at the bank's value (#2420)", () => {
  it("adds the bank's market change to an investment account", () => {
    const summary = buildAccountSummary([account(1, "investment", 1000, { bank_opening_balance: 0, bank_gap: 250 })]);

    expect(balanceIn(summary, "investment")).to.equal(1250);
  });

  it("leaves a cash account's gap to the balance check", () => {
    const summary = buildAccountSummary([account(1, "cash", 1000, { bank_opening_balance: 0, bank_gap: 250 })]);

    expect(balanceIn(summary, "cash")).to.equal(1000);
  });

  it("keeps a statement balance ahead of the bank's value", () => {
    const summary = buildAccountSummary([account(1, "investment", 1000, { calculated_balance: 900, bank_gap: 250 })]);

    expect(balanceIn(summary, "investment")).to.equal(900);
  });
});

describe("Investment market value from SimpleFIN snapshots (#2420)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  const at = (balances, month, type) => balances.find((b) => b.month === month && b.account_type === type).balance;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("investment-market-value"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM bank_balance_snapshots");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Brokerage', 'investment'), (2, 'Checking', 'cash')");
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-05', 1, 'Deposit', 1000, 'Transfer'),
      ('2026-03-20', 1, 'Deposit', 100, 'Transfer'),
      ('2026-01-05', 2, 'Pay', 500, 'Income')
    `);
    await dbManager.runAsync(`
      INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total) VALUES
      (1, '2026-01-08', 1000, '2026-01-08', 0, 0),
      (1, '2026-02-10', 1200, '2026-02-10', NULL, 0),
      (1, '2026-02-20', 1300, '2026-02-20', NULL, 0),
      (1, '2026-03-15', 1250, '2026-03-15', NULL, 0),
      (2, '2026-01-08', 500, '2026-01-08', 0, 0),
      (2, '2026-03-15', 450, '2026-03-15', NULL, 0)
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("values the account at its latest bank balance plus rows posted after it", async () => {
    const totals = await services.accountService.getBalanceTotalsByType();

    expect(totals.investment).to.be.closeTo(1350, 0.001);
    expect(totals.cash).to.be.closeTo(500, 0.001);
  });

  it("lands each month's market change in that month's history", async () => {
    const balances = await services.accountService.getMonthlyBalancesByType();

    expect(at(balances, "2026-01", "investment")).to.be.closeTo(1000, 0.001);
    expect(at(balances, "2026-02", "investment")).to.be.closeTo(1300, 0.001);
    expect(at(balances, "2026-03", "investment")).to.be.closeTo(1350, 0.001);
    expect(at(balances, "2026-03", "cash")).to.be.closeTo(500, 0.001);
  });

  it("reports no balance gap for an investment account, whose value is the bank's", async () => {
    const container = ServiceContainer.forDatabase(dbManager);
    const checks = await new BankBalanceService(
      container.get("bankBalanceSnapshotRepository"),
      container.get("accountRepository"),
      () => new Date("2026-03-16T12:00:00"),
    ).getChecks();

    expect(checks[1].status).to.equal("matches");
    expect(checks[1].difference).to.equal(0);
    expect(checks[2].status).to.equal("bank_lower");
  });
});

describe("Investment market value edge cases (#2420)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  const investmentAt = (balances, month) => balances.find((b) => b.month === month && b.account_type === "investment").balance;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("investment-market-edges"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM bank_balance_snapshots");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
  });

  afterEach(async () => {
    if (dbManager) await dbManager.close();
  });

  it("counts a row dated on the bank's day but imported after its balance (#1972)", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Brokerage', 'investment')");
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category, created_at) VALUES
      ('2026-03-01', 1, 'Deposit', 1000, 'Transfer', '2026-03-01 10:00:00'),
      ('2026-03-15', 1, 'Deposit', 500, 'Transfer', '2026-03-15 15:00:00')
    `);
    await dbManager.runAsync(`
      INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total, updated_at) VALUES
      (1, '2026-03-02', 1000, '2026-03-02', 0, 0, '2026-03-02 09:00:00'),
      (1, '2026-03-15', 1100, '2026-03-15', NULL, 0, '2026-03-15 09:00:00')
    `);

    const totals = await services.accountService.getBalanceTotalsByType();

    expect(totals.investment).to.be.closeTo(1600, 0.001);
  });

  it("takes a closed account's later market change out in its close month", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type, closed_on) VALUES (1, 'Brokerage', 'investment', '2026-02-15')");
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', 1, 'Deposit', 1000, 'Transfer')");
    await dbManager.runAsync(`
      INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total) VALUES
      (1, '2026-01-08', 1000, '2026-01-08', 0, 0),
      (1, '2026-03-15', 1300, '2026-03-15', NULL, 0)
    `);

    const balances = await services.accountService.getMonthlyBalancesByType();

    expect(investmentAt(balances, "2026-01")).to.be.closeTo(1000, 0.001);
    expect(investmentAt(balances, "2026-02")).to.be.closeTo(0, 0.001);
    expect(balances.filter((b) => b.month > "2026-02" && b.account_type === "investment" && b.balance !== 0)).to.deep.equal([]);
  });

  it("closes an investment account its statement says is empty, whatever older bank balances say", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Brokerage', 'investment')");
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-05', 1, 'Deposit', 1000, 'Transfer')");
    await dbManager.runAsync("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (1, '2026-01-31', 0)");
    await dbManager.runAsync(
      "INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total) VALUES (1, '2026-01-20', 5000, '2026-01-20', NULL, 0)",
    );

    await services.accountService.closeAccount(1, "2026-02-20", { today: "2026-03-01" });

    expect((await dbManager.getAsync("SELECT closed_on FROM accounts WHERE id = 1")).closed_on).to.equal("2026-02-20");
  });

  it("reads month-end gaps for investment accounts only", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Brokerage', 'investment'), (2, 'Checking', 'cash')");
    await dbManager.runAsync(`
      INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total) VALUES
      (1, '2026-01-08', 1000, '2026-01-08', 0, 0),
      (2, '2026-01-08', 500, '2026-01-08', 0, 0)
    `);
    const repository = ServiceContainer.forDatabase(dbManager).get("accountRepository");

    expect((await repository.getInvestmentMonthEndGaps()).map((g) => g.account_id)).to.deep.equal([1]);
  });
});
