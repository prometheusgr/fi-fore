// The month in review warns when an account's balance at the month's end differs from what its bank reported then (#2631).
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Bank balance at a month's end (#2631)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;
  let counter = 0;

  beforeEach(async function () {
    clock = sinon.useFakeTimers({ now: new Date("2026-12-10T12:00:00"), toFake: ["Date"], shouldClearNativeTimers: true });
    counter++;
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(`bank-balance-month-end-${counter}`));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  afterEach(async function () {
    clock.restore();
    await dbManager.close();
  });

  const account = async (name, type = "cash") => (await container.get("accountService").createAccount(name, type)).accountId;
  const addTxn = (accountId, date, amount) =>
    dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Misc')", [date, accountId, amount]);
  const record = (accountId, date, balance) => container.get("bankBalanceService").recordSnapshot(accountId, balance, date);
  const gaps = (month) => container.get("bankBalanceService").getMonthEndGaps(month);

  it("names an account whose balance on the bank's last November day differs from fi-fore's", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", -12);
    await record(checking, "2026-11-30", 4000);
    await addTxn(checking, "2026-12-03", -50);
    await record(checking, "2026-12-08", 3938);

    expect(await gaps("2026-11")).to.deep.equal([{ accountName: "Checking", difference: 12, bankLower: false, balanceDate: "2026-11-30" }]);
    expect(await gaps("2026-12")).to.deep.equal([]);
  });

  it("names nothing when the balances agree, or under a dollar apart", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", -12.5);
    await record(checking, "2026-11-29", 3988);

    expect(await gaps("2026-11")).to.deep.equal([]);
  });

  it("still names an account closed on the month's last day", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-11-01", 4000);
    await addTxn(checking, "2026-11-05", -12);
    await record(checking, "2026-11-30", 4000);
    await dbManager.runAsync("UPDATE accounts SET closed_on = '2026-11-30' WHERE id = ?", [checking]);

    expect(await gaps("2026-11")).to.deep.equal([{ accountName: "Checking", difference: 12, bankLower: false, balanceDate: "2026-11-30" }]);
  });

  it("names nothing for a month the bank reported no balance in", async function () {
    const checking = await account("Checking");
    await record(checking, "2026-12-02", 4000);

    expect(await gaps("2026-11")).to.deep.equal([]);
  });

  describe("an account whose latest statement is later than the month's balance (#2676)", function () {
    const addStatement = (accountId, date, balance) =>
      dbManager.runAsync("INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, ?, ?)", [accountId, date, balance]);

    it("names November's gap although a December statement exists", async function () {
      const checking = await account("Checking");
      await addTxn(checking, "2026-11-05", -12);
      await addTxn(checking, "2026-12-03", -50);
      await addStatement(checking, "2026-12-08", 3938);
      await record(checking, "2026-11-30", 4000);

      expect(await gaps("2026-11")).to.deep.equal([{ accountName: "Checking", difference: 12, bankLower: false, balanceDate: "2026-11-30" }]);
    });

    it("names nothing when the bank's November balance matches the statement less the rows after it", async function () {
      const checking = await account("Checking");
      await addTxn(checking, "2026-11-05", -12);
      await addTxn(checking, "2026-12-03", -50);
      await addStatement(checking, "2026-12-08", 3938);
      await record(checking, "2026-11-30", 3988);

      expect(await gaps("2026-11")).to.deep.equal([]);
    });
  });
});
