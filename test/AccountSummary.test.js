const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { buildAccountSummary } = require("../dist/utils/accountSummary");
const { buildAccountBalances } = require("../dist/utils/accountBalances");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

function account(id, name, type, balance, extra = {}) {
  return {
    id,
    name,
    account_type: type,
    transaction_count: 1,
    total_balance: balance,
    ...extra,
  };
}

describe("buildAccountSummary (#1073)", () => {
  it("returns Cash, Cards and Investment groups in that order", () => {
    const summary = buildAccountSummary([account(1, "Brokerage", "investment", 10)]);

    expect(summary.groups.map((g) => g.type)).to.deep.equal(["cash", "credit", "investment"]);
  });

  it("makes each group total the sum of its listed account rows", () => {
    const summary = buildAccountSummary([
      account(1, "Checking", "cash", 1200.5),
      account(2, "Savings", "cash", 300.25),
      account(3, "Visa", "credit", -450),
      account(4, "Amex", "credit", -50.1),
      account(5, "Brokerage", "investment", 9000),
    ]);

    for (const group of summary.groups) {
      const rowSum = group.accounts.reduce((sum, row) => sum + row.balance, 0);
      expect(group.total, group.type).to.equal(rowSum);
    }
    const cash = summary.groups.find((g) => g.type === "cash");
    expect(cash.accounts.map((a) => a.name)).to.deep.equal(["Checking", "Savings"]);
    expect(cash.total).to.be.closeTo(1500.75, 0.001);
  });

  it("uses the statement-anchored balance when an account has one", () => {
    const summary = buildAccountSummary([
      account(1, "Checking", "cash", 100, { calculated_balance: 250 }),
    ]);

    expect(summary.groups[0].accounts[0].balance).to.equal(250);
    expect(summary.groups[0].total).to.equal(250);
  });

  it("adds the bank's opening balance to a transaction-only account (#1099)", () => {
    const summary = buildAccountSummary([
      account(1, "360 Performance", "cash", -6460.65, { bank_opening_balance: 9000 }),
    ]);

    expect(summary.groups[0].accounts[0].balance).to.be.closeTo(2539.35, 0.001);
    expect(summary.groups[0].total).to.be.closeTo(2539.35, 0.001);
  });

  it("ignores the opening balance once a statement anchors the account (#1099)", () => {
    const summary = buildAccountSummary([
      account(1, "Checking", "cash", 100, { calculated_balance: 250, bank_opening_balance: 9000 }),
    ]);

    expect(summary.groups[0].accounts[0].balance).to.equal(250);
  });

  it("keeps account ids so rows link by id", () => {
    const summary = buildAccountSummary([account(7, "Checking", "cash", 1)]);

    expect(summary.groups[0].accounts[0].id).to.equal(7);
  });

  it("says when the household has no accounts", () => {
    expect(buildAccountSummary([]).hasAccounts).to.equal(false);
    expect(buildAccountSummary([account(1, "Checking", "cash", 0)]).hasAccounts).to.equal(true);
  });
});

describe("buildAccountSummary freshness facts (#1440)", () => {
  const { pinTimezone } = require("./helpers/pinTimezone");
  pinTimezone("UTC");
  const today = new Date(2026, 10, 19);

  function status(id, extra = {}) {
    return { account_id: id, account_name: "x", account_type: "cash", last_transaction_date: null, last_imported_date: null, last_synced_at: null, source: null, ...extra };
  }

  it("joins each row's newest transaction, last pull and source from its import status", () => {
    const summary = buildAccountSummary(
      [account(1, "Checking", "cash", 10)],
      [status(1, { last_transaction_date: "2026-11-12", last_imported_date: "2026-11-10 09:00:00", last_synced_at: "2026-11-13 15:00:00", source: "simplefin" })],
      today,
    );
    const row = summary.groups[0].accounts[0];
    expect(row.lastTransactionDate).to.equal("2026-11-12");
    expect(row.lastPulledAt).to.equal("2026-11-13 15:00:00");
    expect(row.source).to.equal("simplefin");
    expect(row.statementDate).to.equal(null);
  });

  it("names the live source only when a sync ran on the last-updated day", () => {
    const source = (extra) =>
      buildAccountSummary(
        [account(1, "Checking", "cash", 10)],
        [status(1, { source: "simplefin", ...extra })],
        today,
      ).groups[0].accounts[0].source;
    expect(source({ last_synced_at: "2026-11-10 08:00:00", last_imported_date: "2026-11-18 09:00:00" })).to.equal(null);
    expect(source({ last_synced_at: "2026-11-18 08:00:05", last_imported_date: "2026-11-18 08:00:07" })).to.equal("simplefin");
    expect(source({ last_synced_at: null, last_imported_date: "2026-11-18 08:00:07" })).to.equal(null);
  });

  it("carries the statement date only when the statement anchors the balance", () => {
    const summary = buildAccountSummary(
      [
        account(1, "Anchored", "cash", 10, { calculated_balance: 20, latest_statement_date: "2026-11-01" }),
        account(2, "Unanchored", "cash", 10, { latest_statement_date: "2026-11-01" }),
      ],
      [],
      today,
    );
    const [anchored, unanchored] = summary.groups[0].accounts;
    expect(anchored.statementDate).to.equal("2026-11-01");
    expect(unanchored.statementDate).to.equal(null);
  });

  it("leaves every fact empty for an account without an import status", () => {
    const row = buildAccountSummary([account(1, "Checking", "cash", 10)]).groups[0].accounts[0];
    expect(row).to.include({ lastTransactionDate: null, lastPulledAt: null, source: null, statementDate: null });
  });
});

describe("buildAccountSummary update source and action (#2382)", () => {
  const today = new Date(2026, 11, 13, 12, 0, 0);
  const status = (id, extra = {}) => ({ account_id: id, account_name: "x", account_type: "cash", last_transaction_date: "2026-12-12", last_imported_date: "2026-12-13 08:00:00", last_synced_at: null, source: null, ...extra });
  const banks = [{ id: 1, name: "Ally Bank", url: "https://ally.example/login" }, { id: 2, name: "Chase", url: null }];
  const accounts = [
    account(1, "Rainy Day Savings", "cash", 10, { bank_id: 2 }),
    account(2, "Brokerage", "investment", 10, { bank_id: 1 }),
    account(3, "Synced Card", "credit", -5, { bank_id: 2 }),
    account(4, "Cash Jar", "cash", 5),
  ];
  const statuses = [status(1), status(2), status(3, { source: "simplefin", sync_status: "needs_reauth" }), status(4)];

  function updates(bankSite) {
    const rows = buildAccountSummary(accounts, statuses, today, { banks, bankSite }).groups.flatMap((g) => g.accounts);
    return Object.fromEntries(rows.map((row) => [row.name, [row.update.source, row.update.bankName, row.update.action]]));
  }

  it("decides each row's source and action with the helper Home uses", () => {
    expect(updates(true)).to.deep.equal({
      "Rainy Day Savings": ["csv", "Chase", "import-csv"],
      "Cash Jar": ["csv", null, "import-csv"],
      "Synced Card": ["sync", "Chase", "reconnect"],
      Brokerage: ["bank-site", "Ally Bank", "bank-site"],
    });
  });

  it("offers no bank site where the bank browser can't open", () => {
    expect(updates(false).Brokerage).to.deep.equal(["csv", "Ally Bank", "import-csv"]);
  });

  it("reads a recorded uploaded CSV as a CSV import, though the bank has a website (#2397)", () => {
    const uploaded = statuses.map((s) => (s.account_id === 2 ? { ...s, import_route: "upload" } : s));
    const brokerage = buildAccountSummary(accounts, uploaded, today, { banks, bankSite: true }).groups.flatMap((g) => g.accounts).find((row) => row.name === "Brokerage");
    expect(brokerage.update).to.include({ source: "csv", bankName: "Ally Bank", action: "import-csv" });
  });

  it("defaults to no banks and no bank browser", () => {
    expect(buildAccountSummary([account(1, "Checking", "cash", 1)]).groups[0].accounts[0].update).to.deep.equal({ source: "csv", provider: null, bankName: null, action: "import-csv" });
  });
});

describe("AccountService.getAccountSummary (#1073)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("account-summary"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Checking', 'cash'),
      (2, 'Savings', 'cash'),
      (3, 'Visa', 'credit'),
      (4, 'Brokerage', 'investment')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Opening', 1000, 'Income'),
      ('2026-01-15', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Groceries', -120.4, 'Food'),
      ('2026-01-20', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Savings')) ORDER BY name = 'Savings' DESC, id LIMIT 1), 'Transfer in', 500, 'Transfer'),
      ('2026-01-22', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Visa')) ORDER BY name = 'Visa' DESC, id LIMIT 1), 'Dinner', -80, 'Food'),
      ('2026-01-25', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Brokerage')) ORDER BY name = 'Brokerage' DESC, id LIMIT 1), 'Deposit', 2000, 'Invest')
    `);
    await dbManager.runAsync(
      "INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (2, '2026-01-01', 700)",
    );
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("matches Days current cash for the same data", async () => {
    const month = getCurrentMonth();
    const accountTypes = ["cash", "credit", "investment"];
    const reconciliation = await services.reconciliationService.getMonthlyReconciliation(
      month,
      accountTypes,
    );
    const daysSummary = await services.monthlySummaryService.getUnifiedMonthlySummary({
      accountTypes,
      priorMonthCount: 0,
      futureMonthCount: 0,
      focusMonth: month,
      currentMonthReconciliation: reconciliation,
    });
    const days = buildAccountBalances(daysSummary, month);

    const summary = await services.accountService.getAccountSummary();
    const total = (type) => summary.groups.find((g) => g.type === type).total;

    expect(total("cash")).to.be.closeTo(days.cash.actual, 0.001);
    expect(total("credit")).to.be.closeTo(days.credit.actual, 0.001);
    expect(total("investment")).to.be.closeTo(days.investment.actual, 0.001);
    // Savings carries a statement balance, so the basis is not a plain transaction sum.
    expect(total("cash")).to.be.closeTo(1000 - 120.4 + 1200, 0.001);
  });

  it("gives each row its newest transaction day and statement date (#1440)", async () => {
    const summary = await services.accountService.getAccountSummary();
    const cash = summary.groups.find((g) => g.type === "cash");
    const checking = cash.accounts.find((a) => a.id === 1);
    const savings = cash.accounts.find((a) => a.id === 2);
    expect(checking.lastTransactionDate).to.equal("2026-01-15");
    expect(checking.statementDate).to.equal(null);
    expect(checking.lastPulledAt).to.be.a("string");
    expect(savings.statementDate).to.equal("2026-01-01");
  });

  it("says how each account updates from its bank, the bank browser only where asked (#2382)", async () => {
    await dbManager.runAsync("INSERT INTO banks (id, name, url) VALUES (91, 'Vanguard', 'https://vanguard.example/login')");
    await dbManager.runAsync("UPDATE accounts SET bank_id = 91 WHERE id = 4");
    try {
      const brokerage = async (options) =>
        (await services.accountService.getAccountSummary(options)).groups.find((g) => g.type === "investment").accounts.find((a) => a.id === 4).update;
      expect(await brokerage({ bankSite: true })).to.include({ source: "bank-site", bankName: "Vanguard", action: "bank-site" });
      expect(await brokerage()).to.include({ source: "csv", bankName: "Vanguard", action: "import-csv" });
    } finally {
      await dbManager.runAsync("UPDATE accounts SET bank_id = NULL WHERE id = 4");
      await dbManager.runAsync("DELETE FROM banks WHERE id = 91");
    }
  });

  it("reads every balance in a fixed number of queries, however many accounts", async () => {
    const countQueries = async () => {
      const original = dbManager.allAsync.bind(dbManager);
      let calls = 0;
      dbManager.allAsync = (...args) => {
        calls += 1;
        return original(...args);
      };
      try {
        await services.accountService.getAccountSummary();
      } finally {
        dbManager.allAsync = original;
      }
      return calls;
    };

    const before = await countQueries();
    await dbManager.runAsync(`
      INSERT INTO accounts (name, account_type) VALUES
      ('Extra 1', 'cash'), ('Extra 2', 'credit'), ('Extra 3', 'investment')
    `);
    await dbManager.runAsync(
      "INSERT INTO statement_balances (account_id, statement_date, balance) SELECT id, '2026-01-01', 10 FROM accounts WHERE name LIKE 'Extra %'",
    );
    const after = await countQueries();

    expect(after).to.equal(before);
    // Accounts, import statuses, statements, and the banks that say how each updates (#2382).
    expect(after).to.be.at.most(4);
  });
});

describe("AccountService balances with a bank opening balance (#1099)", function () {
  this.timeout(15000);

  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("account-summary-opening"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM statement_balances");
    await dbManager.runAsync("DELETE FROM bank_balance_snapshots");
    await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO accounts (id, name, account_type) VALUES
      (1, 'Bank Cash', 'cash'),
      (2, 'Anchored', 'cash'),
      (3, 'Hand Imported', 'cash')
    `);
    await dbManager.runAsync(`
      INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Bank Cash')) ORDER BY name = 'Bank Cash' DESC, id LIMIT 1), 'Rent', -600, 'Housing'),
      ('2026-01-06', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Anchored')) ORDER BY name = 'Anchored' DESC, id LIMIT 1), 'Coffee', -10, 'Food'),
      ('2026-01-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Hand Imported')) ORDER BY name = 'Hand Imported' DESC, id LIMIT 1), 'Pay', 50, 'Income')
    `);
    await dbManager.runAsync(
      "INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (2, '2026-01-01', 300)",
    );
    await dbManager.runAsync(`
      INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, pending_total) VALUES
      (1, '2026-01-08', 1400, '2026-01-08', 2000, 0),
      (2, '2026-01-08', 290, '2026-01-08', 5000, 0)
    `);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("shows the bank balance for an account with no statement, not the transaction sum", async () => {
    const summary = await services.accountService.getAccountSummary();
    const cash = summary.groups.find((g) => g.type === "cash");
    const balanceOf = (id) => cash.accounts.find((a) => a.id === id).balance;

    expect(balanceOf(1)).to.be.closeTo(1400, 0.001);
    expect(balanceOf(2)).to.be.closeTo(290, 0.001);
    expect(balanceOf(3)).to.be.closeTo(50, 0.001);
  });

  it("feeds the same balance to the account totals", async () => {
    const totals = await services.accountService.getBalanceTotalsByType();

    expect(totals.cash).to.be.closeTo(1400 + 290 + 50, 0.001);
  });
});
