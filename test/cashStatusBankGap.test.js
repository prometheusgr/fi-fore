// Cash Status names each cash account whose fi-fore balance and bank balance differ beyond the tolerance (#1886).
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { CASH_GAP_TOLERANCE } = require("../dist/services/BankBalanceService");

const TODAY = "2026-11-10";
const MONTH = "2026-11";

describe("Cash Status fi-fore versus bank gap (#1886)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;
  let counter = 0;

  beforeEach(async function () {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
    counter++;
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(`cash-status-bank-gap-${counter}`));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  afterEach(async function () {
    clock.restore();
    await dbManager.close();
  });

  const unlinkedAccount = async (name, type = "cash") => (await container.get("accountService").createAccount(name, type)).accountId;
  const account = async (name, type = "cash") => {
    const id = await unlinkedAccount(name, type);
    await container.get("bankLiveConnectionService").createConnection(id, "simplefin", `EXT-${name}`);
    return id;
  };
  const addTxn = (accountId, date, amount) =>
    dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Misc')",
      [date, accountId, amount],
    );
  const record = (accountId, date, balance, pendingTotal = 0, pendingCount = 0) =>
    container.get("bankBalanceService").recordSnapshot(accountId, balance, date, pendingTotal, pendingCount);
  const gaps = () => container.get("bankBalanceService").getCashGaps();

  // The first snapshot sets the opening at $4,000; a later $250 deposit the bank does not show opens the gap.
  async function checkingOffBy250(pendingTotal = 0) {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", 250);
    await record(checking, "2026-11-09", 4000, pendingTotal, pendingTotal === 0 ? 0 : 1);
    return checking;
  }

  it("names the tolerance as one dollar", function () {
    expect(CASH_GAP_TOLERANCE).to.equal(1);
  });

  it("lists nothing when fi-fore and the bank match", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", 250);
    await record(checking, "2026-11-09", 4250);

    expect(await gaps()).to.deep.equal([]);
  });

  it("lists one account that is off, with both figures", async function () {
    const checking = await checkingOffBy250();

    expect(await gaps()).to.deep.equal([{ accountId: checking, accountName: "Checking", fiFore: 4250, bank: 4000, pending: 0, unexplained: 250 }]);
  });

  // SimpleFIN's balance-date is the moment the balance became what it is and says nothing about which posted rows it holds (#1972).
  describe("a row dated on the bank's own day", function () {
    const addImportedRow = (accountId, date, amount, createdAt) =>
      dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category, created_at) VALUES (?, ?, 'Row', ?, 'Misc', ?)", [date, accountId, amount, createdAt]);
    const FAR_FUTURE = "2999-01-01 00:00:00";
    const FAR_PAST = "2000-01-01 00:00:00";

    async function checkingWithBalanceOn(day) {
      const checking = await account("Checking");
      await record(checking, "2026-11-01", 4000);
      await record(checking, day, 4000);
      return checking;
    }

    it("imported after the balance was recorded is not a gap", async function () {
      const checking = await checkingWithBalanceOn("2026-11-09");
      await addImportedRow(checking, "2026-11-09", -60, FAR_FUTURE);

      expect(await gaps()).to.deep.equal([]);
      expect((await container.get("bankBalanceService").getChecks())[checking].status).to.equal("matches");
    });

    it("imported before the balance was recorded counts, so a missing one still shows as a gap", async function () {
      const checking = await account("Checking");
      await record(checking, "2026-11-01", 4000);
      await addImportedRow(checking, "2026-11-09", -60, FAR_PAST);
      await record(checking, "2026-11-09", 4000);

      expect(await gaps()).to.deep.equal([{ accountId: checking, accountName: "Checking", fiFore: 3940, bank: 4000, pending: 0, unexplained: 60 }]);
    });

    it("counts once the next sync records a new balance after it", async function () {
      const checking = await checkingWithBalanceOn("2026-11-09");
      await addImportedRow(checking, "2026-11-09", -60, FAR_FUTURE);
      await dbManager.runAsync("UPDATE bank_balance_snapshots SET updated_at = '3000-01-01 00:00:00', balance = 3940 WHERE account_id = ? AND balance_date = '2026-11-09'", [checking]);

      expect(await gaps()).to.deep.equal([]);
    });
  });

  it("lists nothing for an account with no reported balance (CSV only)", async function () {
    const cashBox = await unlinkedAccount("Cash Box");
    await addTxn(cashBox, "2026-11-05", 250);

    expect(await gaps()).to.deep.equal([]);
  });

  it("lists nothing for an account whose bank link was dropped, though its last snapshot stays", async function () {
    const checking = await checkingOffBy250();
    await dbManager.runAsync("DELETE FROM bank_live_connections WHERE account_id = ?", [checking]);

    expect(await gaps()).to.deep.equal([]);
  });

  it("lists nothing when a statement newer than the bank's day anchors the account", async function () {
    const checking = await checkingOffBy250();
    await container.get("statementBalanceRepository").createStatementBalance({ account_id: checking, statement_date: "2026-11-10", balance: 4250 });

    expect(await gaps()).to.deep.equal([]);
  });

  it("lists nothing for an account with no opening and no statement to anchor it", async function () {
    const checking = await checkingOffBy250();
    await dbManager.runAsync("UPDATE bank_balance_snapshots SET opening_balance = NULL WHERE account_id = ?", [checking]);

    expect(await gaps()).to.deep.equal([]);
  });

  it("lists nothing when pending explains the whole gap", async function () {
    await checkingOffBy250(-250);

    expect(await gaps()).to.deep.equal([]);
  });

  it("keeps what pending leaves unexplained when pending explains some of the gap", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", 250);
    await record(checking, "2026-11-09", 3900, -100, 1);

    expect(await gaps()).to.deep.equal([{ accountId: checking, accountName: "Checking", fiFore: 4250, bank: 3900, pending: -100, unexplained: 250 }]);
  });

  it("counts pending that runs against the gap into what is unexplained", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", 250);
    await record(checking, "2026-11-09", 4050, 100, 1);

    expect(await gaps()).to.deep.equal([{ accountId: checking, accountName: "Checking", fiFore: 4250, bank: 4050, pending: 100, unexplained: 300 }]);
  });

  it("lists nothing within the tolerance, and lists a gap just past it", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", 1);
    await record(checking, "2026-11-09", 4000);
    expect(await gaps()).to.deep.equal([]);

    await addTxn(checking, "2026-11-06", 0.01);
    expect((await gaps()).map((gap) => gap.accountName)).to.deep.equal(["Checking"]);
  });

  it("leaves out card and investment accounts, and lists the largest unexplained gap first", async function () {
    const savings = await account("Savings");
    const checking = await account("Checking");
    const visa = await account("Visa", "credit");
    const brokerage = await account("Brokerage", "investment");
    for (const id of [savings, checking, visa, brokerage]) await record(id, "2026-11-01", 1000);
    await addTxn(savings, "2026-11-05", 500);
    await addTxn(checking, "2026-11-05", -50);
    await addTxn(visa, "2026-11-05", -900);
    await addTxn(brokerage, "2026-11-05", 900);
    await record(savings, "2026-11-09", 1000, -495, 3);
    for (const id of [checking, visa, brokerage]) await record(id, "2026-11-09", 1000);

    expect((await gaps()).map((gap) => [gap.accountName, gap.unexplained])).to.deep.equal([["Checking", 50], ["Savings", 5]]);
  });

  it("breaks a tie by name", async function () {
    const savings = await account("Savings");
    const checking = await account("Checking");
    for (const id of [savings, checking]) await record(id, "2026-11-01", 1000);
    for (const id of [savings, checking]) await addTxn(id, "2026-11-05", 50);
    for (const id of [savings, checking]) await record(id, "2026-11-09", 1000);

    expect((await gaps()).map((gap) => gap.accountName)).to.deep.equal(["Checking", "Savings"]);
  });

  it("reaches this month's cash position, and no other month's", async function () {
    const checking = await checkingOffBy250();
    const days = container.get("daysPageService");
    const position = async (month, types) =>
      days.getCashPosition(month, types, await container.get("reconciliationService").getMonthlyReconciliation(month, types));

    expect((await position(MONTH, ["cash"])).cashGaps).to.deep.equal([
      { accountId: checking, accountName: "Checking", fiFore: 4250, bank: 4000, pending: 0, unexplained: 250 },
    ]);
    expect((await position("2026-10", ["cash"])).cashGaps).to.deep.equal([]);
    expect((await position(MONTH, ["credit"])).cashGaps).to.deep.equal([]);
  });

  it("keeps the cards when the comparison fails, dropping only the line", async function () {
    await checkingOffBy250();
    const days = container.get("daysPageService");
    const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(MONTH, ["cash"]);
    const before = await days.getCashPosition(MONTH, ["cash"], reconciliation);
    const stub = sinon.stub(container.get("bankBalanceService"), "getCashGaps").rejects(new Error("bad row"));
    const quiet = sinon.stub(console, "error");
    try {
      const position = await days.getCashPosition(MONTH, ["cash"], reconciliation);
      expect(position.cashGaps).to.deep.equal([]);
      expect(position.accountBalances).to.deep.equal(before.accountBalances);
    } finally {
      quiet.restore();
      stub.restore();
    }
  });
});
