// A closed account keeps its history but leaves today's cash, every projection, freshness and sync (#1888).
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const TODAY = "2026-11-10";
const MONTH = "2026-11";
const ACK = { acknowledgeBalance: true };

describe("Closing an account (#1888)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;
  let accounts;
  let checking;
  let savings;
  let counter = 0;

  const addTxn = (accountId, date, amount) =>
    dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Misc')", [
      date,
      accountId,
      amount,
    ]);
  const eom = (month) => accounts.getEndOfMonthCashBalance(month);

  beforeEach(async function () {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
    counter++;
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(`account-closure-${counter}`));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    accounts = container.get("accountService");
    checking = (await accounts.createAccount("Checking", "cash")).accountId;
    savings = (await accounts.createAccount("Old Savings", "cash")).accountId;
    await addTxn(checking, "2026-08-01", 1000);
    await addTxn(savings, "2026-08-01", 512);
    await addTxn(savings, "2026-10-02", -500);
  });

  afterEach(async function () {
    clock.restore();
    await dbManager.close();
  });

  it("adds a nullable closed_on to accounts", async function () {
    const columns = await dbManager.allAsync("PRAGMA table_info(accounts)");
    const closedOn = columns.find((column) => column.name === "closed_on");

    expect(closedOn, "closed_on column").to.exist;
    expect(closedOn.notnull).to.equal(0);
    expect((await accounts.getAccountById(checking)).closed_on ?? null).to.equal(null);
  });

  it("stores the close date, and Reopen clears it, deleting nothing", async function () {
    await accounts.closeAccount(savings, "2026-10-15", ACK);
    expect((await accounts.getAccountById(savings)).closed_on).to.equal("2026-10-15");

    await accounts.reopenAccount(savings);
    expect((await accounts.getAccountById(savings)).closed_on).to.equal(null);
    const rows = await dbManager.allAsync("SELECT amount FROM transactions WHERE account_id = ?", [savings]);
    expect(rows).to.have.length(2);
  });

  it("refuses a close date after today or not a date, naming the server's today, and an unknown account", async function () {
    for (const bad of ["2026-11-11", "15/10/2026", "", "2026-02-30"]) {
      let error;
      try {
        await accounts.closeAccount(savings, bad, ACK);
      } catch (err) {
        error = err;
      }
      expect(error, bad).to.have.property("name", "ValidationError");
    }
    const beforeLastRow = await accounts.closeAccount(savings, "2026-10-01", ACK).catch((err) => err);
    expect(beforeLastRow.message).to.equal("Close date can't be before its last transaction (Oct 2, 2026)");
    const future = await accounts.closeAccount(savings, "2026-11-11", ACK).catch((err) => err);
    expect(future.message).to.include("Nov 10, 2026");
    await accounts.closeAccount(savings, TODAY, ACK);
    expect((await accounts.getAccountById(savings)).closed_on).to.equal(TODAY);
    let missing;
    try {
      await accounts.closeAccount(9999, "2026-10-15");
    } catch (err) {
      missing = err;
    }
    expect(missing).to.have.property("name", "NotFoundError");
  });

  it("refuses to close an account that still holds money, naming the balance, until the user acknowledges it (#2090)", async function () {
    const error = await accounts.closeAccount(savings, "2026-10-15").catch((err) => err);
    expect(error).to.have.property("name", "ConflictError");
    expect(error.message).to.include("$12.00");
    expect((await accounts.getAccountById(savings)).closed_on).to.equal(null);

    await accounts.closeAccount(savings, "2026-10-15", ACK);
    expect((await accounts.getAccountById(savings)).closed_on).to.equal("2026-10-15");
  });

  it("closes an account at about zero without asking (#2090)", async function () {
    await addTxn(savings, "2026-10-03", -12.5);
    await accounts.closeAccount(savings, "2026-10-15");
    expect((await accounts.getAccountById(savings)).closed_on).to.equal("2026-10-15");
  });

  it("names a negative balance too (#2090)", async function () {
    await addTxn(savings, "2026-10-03", -62);
    const error = await accounts.closeAccount(savings, "2026-10-15").catch((err) => err);
    expect(error).to.have.property("name", "ConflictError");
    expect(error.message).to.include("-$50.00");
  });

  it("never takes an opening balance out before it came in, for an account closed before its first row", async function () {
    const empty = (await accounts.createAccount("Empty", "cash")).accountId;
    await accounts.closeAccount(empty, "2026-06-01");
    await addTxn(empty, "2026-08-01", 7);
    await container.get("bankBalanceService").recordSnapshot(empty, 507, "2026-08-02");

    expect(await eom("2026-06")).to.equal(null);
    expect(await eom("2026-08")).to.equal(1512);
  });

  it("puts a row with a time in its month when the balance leaves", async function () {
    await addTxn(savings, "2026-10-31 12:00:00", 3);
    await accounts.closeAccount(savings, "2026-10-31", ACK);

    expect(await eom("2026-10")).to.equal(1000);
    expect(await eom(MONTH)).to.equal(1000);
  });

  it("counts a closed account in the months before its close, not from the close month on", async function () {
    expect(await eom("2026-09")).to.equal(1512);
    await accounts.closeAccount(savings, "2026-10-15", ACK);

    expect(await eom("2026-09")).to.equal(1512);
    expect(await eom("2026-10")).to.equal(1000);
    expect(await eom(MONTH)).to.equal(1000);
  });

  it("ignores a row a closed account gets after its close month", async function () {
    await accounts.closeAccount(savings, "2026-10-15", ACK);
    await addTxn(savings, "2026-11-05", 40);

    expect(await eom(MONTH)).to.equal(1000);
    expect((await accounts.getBalanceTotalsByType()).cash).to.equal(1000);
    const churn = await container.get("transactionService").getCashChurnTransactionsForMonth(MONTH);
    expect(churn).to.deep.equal([]);
  });

  it("leaves today's cash and the account summary", async function () {
    await accounts.closeAccount(savings, "2026-10-15", ACK);

    expect((await accounts.getBalanceTotalsByType()).cash).to.equal(1000);
    const cash = (await accounts.getAccountSummary()).groups.find((group) => group.type === "cash");
    expect(cash.accounts.map((row) => row.name)).to.deep.equal(["Checking"]);
    expect(cash.total).to.equal(1000);
  });

  it("leaves the projections: account balances, a future month's starting cash, and Days' current cash", async function () {
    await accounts.closeAccount(savings, "2026-10-15", ACK);
    const projection = await container.get("forecastService").getForecastProjection(3, MONTH, true);
    const days = container.get("daysPageService");

    expect(projection.accountProjections.map((row) => row.accountName)).to.deep.equal(["Checking"]);
    expect((await days.getCashStatus("2026-12")).projectedStart.todayCash).to.equal(1000);
    expect((await days.getCashStatus(MONTH)).accountBalances.cash.actual).to.equal(1000);
  });

  it("names the open cash accounts that make up Current Cash, each with its balance", async function () {
    await accounts.closeAccount(savings, "2026-10-15", ACK);
    const breakdown = await container.get("daysPageService").getCashStatusBreakdown(MONTH, "current-cash");
    const byAccount = breakdown.groups.find((group) => group.heading === "In your cash accounts");

    expect(byAccount.lines.map((line) => [line.label, line.amount])).to.deep.equal([["Checking", 1000]]);
    expect(byAccount.lines.reduce((sum, line) => sum + line.amount, 0)).to.equal(breakdown.total);
  });

  it("drops a closed account from freshness, Home's Needs you and the bank's pending and gap lines", async function () {
    await container.get("bankLiveConnectionService").createConnection(savings, "simplefin", "EXT-SAV");
    await container.get("bankBalanceService").recordSnapshot(savings, 12, "2026-10-01", -5, 1);
    await dbManager.runAsync("UPDATE transactions SET created_at = '2026-09-01 12:00:00' WHERE account_id = ?", [savings]);
    const stale = async () => (await container.get("daysPageService").getCashStatus(MONTH)).freshness.stale.map((line) => line.accountName);
    expect(await stale()).to.include("Old Savings");

    await accounts.closeAccount(savings, "2026-10-15", ACK);

    expect(await stale()).not.to.include("Old Savings");
    expect(await container.get("bankBalanceService").getPendingOnCashAccounts()).to.deep.equal([]);
    expect(await container.get("bankBalanceService").getCashGaps()).to.deep.equal([]);
    const needsYou = await container.get("homeService").getNeedsYou(MONTH, { today: new Date(`${TODAY}T12:00:00`), bankSite: true });
    expect(JSON.stringify(needsYou)).not.to.include("Old Savings");
  });

  it("keeps a closed account on the Accounts list, for its history and Reopen", async function () {
    await accounts.closeAccount(savings, "2026-10-15", ACK);
    const listed = (await accounts.getAllAccountsWithStats()).find((account) => account.id === savings);

    expect(listed.closed_on).to.equal("2026-10-15");
    expect(listed.total_balance).to.equal(12);
  });
});
