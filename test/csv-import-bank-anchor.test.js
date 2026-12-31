const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { toLocalDateString } = require("../dist/utils/dateUtils");

describe("CSV import keeps a bank-anchored account at the bank's figure (#1989)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let counter = 0;

  async function linkedAccount(bank, opening) {
    counter++;
    const name = `Anchored ${counter}`;
    const id = await container.get("accountRepository").createAccount(name, "cash");
    await container.get("bankLiveConnectionService").createConnection(id, "simplefin", `EXT-CSV-${counter}`);
    await container.get("bankBalanceService").recordSnapshot(id, bank, "2026-10-19");
    if (opening !== undefined) await dbManager.runAsync("UPDATE bank_balance_snapshots SET opening_balance = ? WHERE account_id = ?", [opening, id]);
    return { id, name };
  }

  const importRows = (name, rows) =>
    container.get("transactionService").importTransactions(
      ["date,account,description,amount,category", ...rows.map(([date, amount], i) => `${date},${name},Row ${i},${amount},Misc`)].join("\n"),
    );

  const openingOf = async (id) => (await dbManager.getAsync("SELECT opening_balance FROM bank_balance_snapshots WHERE account_id = ?", [id])).opening_balance;
  const balanceOf = async (id) => (await container.get("accountRepository").getBalanceWithDiscrepancy(id)).calculated_balance + ((await openingOf(id)) ?? 0);

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("csv-import-bank-anchor"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  after(async function () {
    await dbManager.close();
  });

  it("moves the opening by rows dated before its day, so the balance stays", async function () {
    const { id, name } = await linkedAccount(4000);
    expect(await balanceOf(id)).to.equal(4000);

    const result = await importRows(name, [["2025-11-01", -700], ["2025-12-01", -500]]);

    expect(result.success).to.equal(true);
    expect(await balanceOf(id)).to.equal(4000);
    expect(await openingOf(id)).to.equal(5200);
    const check = (await container.get("bankBalanceService").getChecks())[id];
    expect(check.status).to.equal("baseline");
  });

  const today = new Date();
  const day = (offset) => toLocalDateString(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12));
  const ANCHOR = -2;

  async function linkedWithPending(bankBalance, pending, anchorOffset = ANCHOR) {
    counter++;
    const name = `Anchored ${counter}`;
    const id = await container.get("accountRepository").createAccount(name, "cash");
    await container.get("bankLiveConnectionService").createConnection(id, "simplefin", `EXT-CSV-${counter}`);
    await container.get("bankBalanceService").recordSnapshot(id, bankBalance, day(anchorOffset), pending, pending === 0 ? 0 : 1);
    // Linked a while before the rows below arrive, as in use: one second of CURRENT_TIMESTAMP can't order them.
    await dbManager.runAsync("UPDATE bank_balance_snapshots SET created_at = datetime(created_at, '-1 hour') WHERE account_id = ?", [id]);
    return { id, name };
  }

  it("lets a charge pending at the opening move the balance when it lands by CSV, not the opening (#2082)", async function () {
    const bank = container.get("bankBalanceService");
    const { id, name } = await linkedWithPending(1000, -120);
    expect(await openingOf(id)).to.equal(1120);

    await importRows(name, [[day(ANCHOR - 1), -120]]);
    await bank.recordSnapshot(id, 1000, day(ANCHOR), 0, 0);

    expect(await openingOf(id)).to.equal(1120);
    expect(await balanceOf(id)).to.equal(1000);
    expect((await bank.getChecks())[id].status).to.equal("baseline");
  });

  it("still moves the opening by a recent row the bank had posted, when nothing was pending (#2082)", async function () {
    const { id, name } = await linkedWithPending(1000, 0);

    await importRows(name, [[day(ANCHOR - 9), -50]]);

    expect(await openingOf(id)).to.equal(1050);
    expect(await balanceOf(id)).to.equal(1000);
  });

  it("counts the pending charge once, so a later import's recent posted row moves the opening (#2082)", async function () {
    const { id, name } = await linkedWithPending(1000, -120);

    await importRows(name, [[day(ANCHOR - 1), -120]]);
    await importRows(name, [[day(ANCHOR - 7), -80]]);

    expect(await openingOf(id)).to.equal(1200);
    expect(await balanceOf(id)).to.equal(1000);
  });

  it("treats the pending as gone once a sync posts it, though new charges are pending, so a later import's recent row moves the opening (#2082)", async function () {
    const bank = container.get("bankBalanceService");
    const { id, name } = await linkedWithPending(1000, -120);
    await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category, external_id) VALUES (?, ?, 'Posted', -120, 'Misc', ?)", [day(ANCHOR - 1), id, `SF-${id}`]);
    await bank.recordSnapshot(id, 940, day(ANCHOR + 1), -60, 1);

    await importRows(name, [[day(ANCHOR - 7), -80]]);

    expect(await openingOf(id)).to.equal(1200);
    expect(await balanceOf(id)).to.equal(1000);
  });

  it("lets a recent refund in the same import move the opening while the pending charge lands (#2082)", async function () {
    const { id, name } = await linkedWithPending(1000, -120);

    await importRows(name, [[day(ANCHOR - 1), -120], [day(ANCHOR - 5), 500]]);

    expect(await openingOf(id)).to.equal(620);
    expect(await balanceOf(id)).to.equal(1000);
  });

  it("moves the opening by a row dated 30 days before it, outside the pending window (#2082)", async function () {
    const { id, name } = await linkedWithPending(1000, -120);

    await importRows(name, [[day(ANCHOR - 30), -120]]);

    expect(await openingOf(id)).to.equal(1240);
    expect(await balanceOf(id)).to.equal(1120);
  });

  it("stops waiting for the opening's pending once its window has passed, though new charges are pending (#2082)", async function () {
    const bank = container.get("bankBalanceService");
    const { id, name } = await linkedWithPending(1000, -120, -40);
    await bank.recordSnapshot(id, 1000, day(-1), -150, 2);

    await importRows(name, [[day(-41), -120]]);

    expect(await openingOf(id)).to.equal(1240);
  });

  it("lets rows dated after the opening's day move the balance", async function () {
    const { id, name } = await linkedAccount(4000);

    await importRows(name, [["2026-10-25", -50]]);

    expect(await openingOf(id)).to.equal(4000);
    expect(await balanceOf(id)).to.equal(3950);
  });

  it("leaves a statement-anchored account untouched", async function () {
    const { id, name } = await linkedAccount(4000, null);
    await container.get("statementBalanceRepository").createStatementBalance({ account_id: id, statement_date: "2025-01-01", balance: 1000 });

    await importRows(name, [["2025-11-01", -700]]);

    expect(await openingOf(id)).to.equal(null);
    expect(await balanceOf(id)).to.equal(300);
  });
});
