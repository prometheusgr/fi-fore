const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");
const { BALANCE_MATCH_TOLERANCE, compareBalances } = require("../dist/utils/balanceCheck");

const TODAY = new Date("2026-10-19T15:00:00Z");

describe("compareBalances (#748)", function () {
  it("names the tolerance as one cent, for rounding only", function () {
    expect(BALANCE_MATCH_TOLERANCE).to.equal(0.01);
  });

  it("matches when equal, and within a cent either way", function () {
    expect(compareBalances(100, 100)).to.deep.equal({ status: "matches", difference: 0 });
    expect(compareBalances(100.01, 100).status).to.equal("matches");
    expect(compareBalances(100, 100.01).status).to.equal("matches");
  });

  it("absorbs float noise at the tolerance edge", function () {
    expect(compareBalances(0.3, 0.1 + 0.2).status).to.equal("matches");
    expect(compareBalances(10.01, 10).status).to.equal("matches");
  });

  it("reports the amount and direction beyond the tolerance", function () {
    expect(compareBalances(60, 100)).to.deep.equal({ status: "bank_lower", difference: 40 });
    expect(compareBalances(220, 100)).to.deep.equal({ status: "bank_higher", difference: 120 });
    expect(compareBalances(100.02, 100)).to.deep.equal({ status: "bank_higher", difference: 0.02 });
  });
});

describe("bank balance snapshots (#748)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let accounts;
  let service;
  let repo;
  let statements;
  let counter = 0;

  async function newAccount(type = "cash") {
    counter++;
    const name = `Balance ${counter}`;
    const id = await accounts.createAccount(name, type);
    await container.get("bankLiveConnectionService").createConnection(id, "simplefin", `EXT-BAL-${counter}`);
    return { id, name };
  }

  async function addTxn(account, date, amount) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'Row', ?, 'Misc')",
      [date, account, amount],
    );
  }

  async function snapshotRows(accountId) {
    return dbManager.allAsync(
      "SELECT balance_date, balance, opening_balance FROM bank_balance_snapshots WHERE account_id = ? ORDER BY balance_date",
      [accountId],
    );
  }

  async function checkFor(accountId) {
    return (await service.getChecks())[accountId];
  }

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("bank-balance"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    accounts = container.get("accountRepository");
    statements = container.get("statementBalanceRepository");
    repo = container.get("bankBalanceSnapshotRepository");
    const { BankBalanceService } = require("../dist/services/BankBalanceService");
    service = new BankBalanceService(repo, accounts, () => TODAY);
  });

  after(async function () {
    await dbManager.close();
  });

  describe("storage", function () {
    it("keeps the snapshots in their own table, apart from statement_balances", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, 250, "2026-10-19");

      expect(await snapshotRows(id)).to.have.length(1);
      const statementRows = await dbManager.allAsync("SELECT * FROM statement_balances WHERE account_id = ?", [id]);
      expect(statementRows).to.have.length(0);
    });

    it("updates the snapshot when the same date syncs again, never duplicating it", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, 250, "2026-10-19");
      await service.recordSnapshot(id, 275.5, "2026-10-19");

      const rows = await snapshotRows(id);
      expect(rows).to.have.length(1);
      expect(rows[0].balance).to.equal(275.5);
    });

    it("keeps one snapshot per date as the bank's date moves on", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, 250, "2026-10-18");
      await service.recordSnapshot(id, 260, "2026-10-19");

      expect((await snapshotRows(id)).map((r) => r.balance_date)).to.deep.equal(["2026-10-18", "2026-10-19"]);
    });

    it("drops an account's snapshots with the account", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, 250, "2026-10-19");
      await dbManager.runAsync("DELETE FROM accounts WHERE id = ?", [id]);

      expect(await snapshotRows(id)).to.have.length(0);
    });

    it("ignores a balance that is not a number", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, Number.NaN, "2026-10-19");

      expect(await snapshotRows(id)).to.have.length(0);
    });
  });

  describe("false gaps (#1009)", function () {
    it("ignores ledger rows dated after the bank's balance-date", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await addTxn(name, "2026-10-19", -30);
      await service.recordSnapshot(id, 800, "2026-10-18");

      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("keeps ledger rows dated on the balance-date", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-18", -200);
      await service.recordSnapshot(id, 800, "2026-10-18");

      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("nets pending charges the bank already took off its balance", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 775, "2026-10-19", -25);

      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("still flags a real gap beside a pending charge", async function () {
      const { id } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await service.recordSnapshot(id, 700, "2026-10-19", -25);

      expect(await checkFor(id)).to.include({ status: "bank_lower", difference: 275 });
    });

    it("derives a first-sync starting balance from the settled ledger, not pending or later rows", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-10", -100);
      await addTxn(name, "2026-10-19", -30);
      await service.recordSnapshot(id, 875, "2026-10-18", -25);

      expect((await snapshotRows(id))[0].opening_balance).to.equal(1000);
      expect((await checkFor(id)).status).to.equal("baseline");
    });
  });

  describe("the check against a statement balance", function () {
    it("matches a cash account whose bank balance equals the calculated balance", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 800, "2026-10-19");

      const check = await checkFor(id);
      expect(check.status).to.equal("matches");
      expect(check.bankBalance).to.equal(800);
      expect(check.balanceDate).to.equal("2026-10-19");
    });

    it("reports the amount and direction past the tolerance", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);

      await service.recordSnapshot(id, 760, "2026-10-19");
      expect(await checkFor(id)).to.include({ status: "bank_lower", difference: 40 });

      await service.recordSnapshot(id, 920, "2026-10-19");
      expect(await checkFor(id)).to.include({ status: "bank_higher", difference: 120 });
    });

    it("treats a difference within a cent as a match", async function () {
      const { id } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await service.recordSnapshot(id, 1000.01, "2026-10-19");

      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("compares a credit card's negative bank balance with its owed ledger balance, without a sign-induced mismatch", async function () {
      const { id, name } = await newAccount("credit");
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: -300 });
      await addTxn(name, "2026-10-05", -50);
      await service.recordSnapshot(id, -350, "2026-10-19");

      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("flags a credit card so the view can word the gap as owed", async function () {
      const credit = await newAccount("credit");
      const cash = await newAccount("cash");
      await service.recordSnapshot(credit.id, -350, "2026-10-19");
      await service.recordSnapshot(cash.id, 350, "2026-10-19");

      expect((await checkFor(credit.id)).isCredit).to.equal(true);
      expect((await checkFor(cash.id)).isCredit).to.equal(false);
    });

    it("compares an account whose balance crosses zero", async function () {
      const { id, name } = await newAccount("credit");
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: -40 });
      await addTxn(name, "2026-10-05", 100);
      await service.recordSnapshot(id, 60, "2026-10-19");

      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("never changes the calculated balance", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      const before = await accounts.getBalanceWithDiscrepancy(id);

      await service.recordSnapshot(id, 12345, "2026-10-19");

      expect(await accounts.getBalanceWithDiscrepancy(id)).to.deep.equal(before);
      expect(before.calculated_balance).to.equal(800);
    });

    it("has no check for an account the bank never reported on", async function () {
      const { id } = await newAccount();
      expect(await checkFor(id)).to.equal(undefined);
    });
  });

  describe("unlinking", function () {
    it("forgets the account's snapshots, so a relink starts a fresh check", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, 250, "2026-10-19");
      expect(await checkFor(id)).to.not.equal(undefined);

      await container.get("bankLiveConnectionService").deleteConnection(id);

      expect(await checkFor(id)).to.equal(undefined);
      expect(await snapshotRows(id)).to.have.length(0);
    });

    it("forgets them when the provider is disconnected", async function () {
      const { id } = await newAccount();
      await service.recordSnapshot(id, 250, "2026-10-19");

      await container.get("bankLiveConnectionService").deleteProviderConnections("simplefin");

      expect(await snapshotRows(id)).to.have.length(0);
    });
  });

  describe("the opening balance derived from the bank", function () {
    it("backs out the starting balance on the first snapshot of an account with no statement balance", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await addTxn(name, "2026-10-06", 50);
      await service.recordSnapshot(id, 650, "2026-10-19");

      const rows = await snapshotRows(id);
      expect(rows[0].opening_balance).to.equal(800);
      const check = await checkFor(id);
      expect(check.status).to.equal("baseline");
      expect(check.startingBalance).to.equal(800);
    });

    it("checks later syncs against that starting balance and flags a later gap", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");

      await addTxn(name, "2026-10-20", -30);
      await service.recordSnapshot(id, 570, "2026-10-21");
      const matched = await checkFor(id);
      expect(matched.status).to.equal("matches");
      expect(matched.startingBalance).to.equal(null);

      await service.recordSnapshot(id, 520, "2026-10-22");
      expect(await checkFor(id)).to.include({ status: "bank_lower", difference: 50 });
    });

    it("keeps the starting balance when the first date re-syncs, and reports a drift on it", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");
      await service.recordSnapshot(id, 590, "2026-10-19");

      expect((await snapshotRows(id))[0].opening_balance).to.equal(800);
      expect(await checkFor(id)).to.include({ status: "bank_lower", difference: 10 });
    });

    it("derives nothing when a statement balance exists, so the check stays a real one", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 700, "2026-10-19");

      expect((await snapshotRows(id))[0].opening_balance).to.equal(null);
      expect(await checkFor(id)).to.include({ status: "bank_lower", difference: 100 });
    });

    it("derives the starting balance on a later sync once the statement balances are deleted (#1010)", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 800, "2026-10-19");
      expect((await snapshotRows(id))[0].opening_balance).to.equal(null);

      await dbManager.runAsync("DELETE FROM statement_balances WHERE account_id = ?", [id]);
      await service.recordSnapshot(id, 800, "2026-10-20");

      const rows = await snapshotRows(id);
      expect(rows[1].opening_balance).to.equal(1000);
      expect((await checkFor(id)).status).to.equal("matches");
    });

    it("derives the starting balance when the only statement balance is deleted, with no sync after (#1968)", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 800, "2026-10-19");
      const [statement] = await container.get("statementBalanceService").getStatementBalancesByAccount(id);

      await container.get("statementBalanceService").deleteStatementBalance(statement.id);

      expect((await snapshotRows(id))[0].opening_balance).to.equal(1000);
      expect((await checkFor(id)).status).to.not.equal("bank_lower");
      expect((await service.getCashGaps()).map((gap) => gap.accountName)).to.not.include(name);
    });

    it("keeps the statement-anchored check when another statement balance is left (#1968)", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-09-01", balance: 900 });
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 800, "2026-10-19");
      const newest = (await container.get("statementBalanceService").getStatementBalancesByAccount(id))[0];

      await container.get("statementBalanceService").deleteStatementBalance(newest.id);

      expect((await snapshotRows(id))[0].opening_balance).to.equal(null);
    });

    it("fills the starting balance when the same date re-syncs after the statement balances are deleted (#1010)", async function () {
      const { id, name } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 1000 });
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 800, "2026-10-19");

      await dbManager.runAsync("DELETE FROM statement_balances WHERE account_id = ?", [id]);
      await service.recordSnapshot(id, 800, "2026-10-19");

      expect((await snapshotRows(id))[0].opening_balance).to.equal(1000);
      expect((await checkFor(id)).status).to.not.equal("bank_lower");
    });

    it("leaves the calculated balance and discrepancy as the transactions' sum", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");

      expect(await accounts.getBalanceWithDiscrepancy(id)).to.deep.equal({ calculated_balance: -200, balance_discrepancy: 0 });
      const listed = (await container.get("accountService").getAllAccountsWithStats()).find((a) => a.id === id);
      expect(listed.total_balance).to.equal(-200);
    });

    it("moves the opening by history added through its day, and lets later rows move the balance (#1971)", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");

      await service.keepingBankAnchor(id, async () => {
        await addTxn(name, "2026-03-01", -100);
        await addTxn(name, "2026-10-20", -30);
      });

      expect((await snapshotRows(id))[0].opening_balance).to.equal(900);
      expect((await checkFor(id)).status).to.equal("baseline");
    });

    it("settles the opening on the next sync when the write after the import failed (#1991)", async function () {
      const { BankBalanceService } = require("../dist/services/BankBalanceService");
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");
      const failing = Object.create(repo);
      failing.settleOpening = async () => { throw new Error("database is locked"); };

      await new BankBalanceService(failing, accounts, () => TODAY).keepingBankAnchor(id, () => addTxn(name, "2026-03-01", -100));
      expect((await snapshotRows(id))[0].opening_balance).to.equal(800);

      await service.recordSnapshot(id, 600, "2026-10-19");
      expect((await snapshotRows(id))[0].opening_balance).to.equal(900);
      expect((await checkFor(id)).status).to.equal("baseline");

      await service.recordSnapshot(id, 600, "2026-10-19");
      expect((await snapshotRows(id))[0].opening_balance).to.equal(900);
    });

    it("holds history added under a statement balance and moves the opening once it is deleted (#1991)", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 800 });

      await service.keepingBankAnchor(id, () => addTxn(name, "2026-03-01", -100));
      await service.keepingBankAnchor(id, () => addTxn(name, "2026-02-01", -50));
      expect((await snapshotRows(id))[0].opening_balance).to.equal(800);

      await dbManager.runAsync("DELETE FROM statement_balances WHERE account_id = ?", [id]);
      await service.recordSnapshot(id, 600, "2026-10-19");

      expect((await snapshotRows(id))[0].opening_balance).to.equal(950);
      expect((await checkFor(id)).status).to.equal("baseline");
    });

    it("still adds the history when the opening can't be read (#1971)", async function () {
      const { BankBalanceService } = require("../dist/services/BankBalanceService");
      const locked = { lockScope: () => "locked-stub", getOpeningAnchor: async () => { throw new Error("database is locked"); } };
      const failing = new BankBalanceService(locked, accounts, () => TODAY);

      expect(await failing.keepingBankAnchor(1, async () => "imported")).to.equal("imported");
    });

    describe("anchor work that overlaps (#2083)", function () {
      const settled = async () => {
        for (let i = 0; i < 25; i++) await new Promise((resolve) => setImmediate(resolve));
      };
      const gate = () => {
        let open;
        const opened = new Promise((resolve) => (open = resolve));
        return { opened, open };
      };
      const otherContainerService = () => {
        const { BankBalanceService } = require("../dist/services/BankBalanceService");
        const other = ServiceContainer.forDatabase(dbManager);
        return new BankBalanceService(other.get("bankBalanceSnapshotRepository"), other.get("accountRepository"), () => TODAY);
      };

      it("absorbs a CSV import's rows though a sync records the balance between its mark and its insert", async function () {
        const { id, name } = await newAccount();
        await addTxn(name, "2026-10-05", -200);
        await service.recordSnapshot(id, 600, "2026-10-19");
        const rows = gate();
        const marked = gate();

        const importing = service.keepingBankAnchors(async () => {
          marked.open();
          await rows.opened;
          await addTxn(name, "2026-03-01", -100);
        });
        await marked.opened;
        const syncing = otherContainerService().recordSnapshot(id, 600, "2026-10-19");
        await settled();
        rows.open();
        await Promise.all([importing, syncing]);

        expect((await snapshotRows(id))[0].opening_balance).to.equal(900);
        expect((await checkFor(id)).status).to.equal("baseline");
      });

      it("absorbs both of two backfill windows that overlap", async function () {
        const { id, name } = await newAccount();
        await addTxn(name, "2026-10-05", -200);
        await service.recordSnapshot(id, 600, "2026-10-19");
        const first = gate();
        const marked = gate();

        const older = service.keepingBankAnchor(id, async () => {
          marked.open();
          await first.opened;
          await addTxn(name, "2026-02-01", -50);
        });
        await marked.opened;
        const newer = otherContainerService().keepingBankAnchor(id, () => addTxn(name, "2026-03-01", -100));
        await settled();
        first.open();
        await Promise.all([older, newer]);

        expect((await snapshotRows(id))[0].opening_balance).to.equal(950);
        expect((await checkFor(id)).status).to.equal("baseline");
      });

      it("takes a first balance after a CSV import already landing, not part-way through it", async function () {
        const { id, name } = await newAccount();
        await addTxn(name, "2026-10-05", -200);
        const rows = gate();
        const started = gate();

        const importing = service.keepingBankAnchors(async () => {
          started.open();
          await rows.opened;
          await addTxn(name, "2026-03-01", -100);
        });
        await started.opened;
        const syncing = otherContainerService().recordSnapshot(id, 600, "2026-10-19");
        await settled();
        rows.open();
        await Promise.all([importing, syncing]);

        expect((await snapshotRows(id))[0].opening_balance).to.equal(900);
        expect((await checkFor(id)).status).to.equal("baseline");
      });

      it("lets the next sync record its balance after an import that failed", async function () {
        const { id } = await newAccount();
        await service.recordSnapshot(id, 600, "2026-10-19");

        const failed = await service.keepingBankAnchor(id, async () => { throw new Error("import failed"); }).catch((err) => err.message);
        await service.recordSnapshot(id, 650, "2026-10-20");

        expect(failed).to.equal("import failed");
        expect((await snapshotRows(id)).map((row) => row.balance)).to.deep.equal([600, 650]);
      });
    });

    it("ignores the starting balance once the user adds a statement balance", async function () {
      const { id, name } = await newAccount();
      await addTxn(name, "2026-10-05", -200);
      await service.recordSnapshot(id, 600, "2026-10-19");
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 800 });

      expect((await checkFor(id)).status).to.equal("matches");
    });
  });

  describe("staleness", function () {
    it("is not stale when the bank's balance is dated the day it was recorded", async function () {
      const { id } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 100 });
      await service.recordSnapshot(id, 100, "2026-10-19");

      expect((await checkFor(id)).staleDays).to.equal(null);
    });

    it("calls a balance old once no sync has refreshed it for two days, even if it was current when recorded", async function () {
      const { id } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 100 });
      await service.recordSnapshot(id, 100, "2026-10-17");
      await dbManager.runAsync("UPDATE bank_balance_snapshots SET recorded_on = '2026-10-17' WHERE account_id = ?", [id]);

      expect((await checkFor(id)).staleDays).to.equal(2);
    });

    it("counts the days since a balance dated before the sync that recorded it", async function () {
      const { id } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 100 });
      await service.recordSnapshot(id, 100, "2026-10-16");

      const check = await checkFor(id);
      expect(check.status).to.equal("matches");
      expect(check.staleDays).to.equal(3);
    });
  });

  describe("the local day (#1890)", function () {
    pinTimezone("America/Los_Angeles");

    it("is not stale when this evening's balance is dated today locally, though UTC is already tomorrow", async function () {
      const { BankBalanceService } = require("../dist/services/BankBalanceService");
      const evening = new BankBalanceService(repo, accounts, () => new Date("2026-11-01T03:00:00Z"));
      const { id } = await newAccount();
      await statements.createStatementBalance({ account_id: id, statement_date: "2026-10-01", balance: 100 });
      await evening.recordSnapshot(id, 100, "2026-10-31");

      expect((await evening.getChecks())[id].staleDays).to.equal(null);
    });
  });
});
