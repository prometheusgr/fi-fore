// Cash Status names how each cash account's balance is figured (#1993).
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { renderCashBreakdown } = require("../dist/views/days/CashBreakdown");

const MONTH = "2026-11";

describe("Cash Status: how each account's cash is figured (#1993)", function () {
  this.timeout(30000);
  let dbManager;
  let container;
  let clock;
  let ids;
  let counter = 0;

  const addTxn = (accountId, date, amount) =>
    dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Misc')", [date, accountId, amount]);
  const sources = async () => {
    const breakdown = await container.get("daysPageService").getCashStatusBreakdown(MONTH, "current-cash");
    const group = breakdown.groups.find((g) => g.heading === "In your cash accounts");
    return { breakdown, byName: Object.fromEntries(group.lines.filter((l) => l.source).map((l) => [l.label, l.source])) };
  };

  beforeEach(async function () {
    clock = sinon.useFakeTimers({ now: new Date("2026-11-27T12:00:00"), toFake: ["Date"], shouldClearNativeTimers: true });
    counter++;
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(`cash-account-source-${counter}`));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    const accounts = container.get("accountService");
    ids = {
      bank: (await accounts.createAccount("Bank Linked", "cash")).accountId,
      statement: (await accounts.createAccount("Statement Acct", "cash")).accountId,
      entries: (await accounts.createAccount("Entries Only", "cash")).accountId,
    };
    for (const id of Object.values(ids)) await addTxn(id, "2026-10-05", 100);
    await container.get("bankBalanceService").recordSnapshot(ids.bank, 400, "2026-11-26");
    await container.get("statementBalanceService").createStatementBalance({ account_id: ids.statement, statement_date: "2026-11-01", balance: 250 });
  });

  afterEach(async function () {
    clock.restore();
    await dbManager.close();
  });

  it("a bank-anchored account says it is from the bank, as of the bank's day", async function () {
    expect((await sources()).byName["Bank Linked"]).to.deep.equal({ kind: "bank", date: "2026-11-26" });
  });

  it("a statement-anchored account says it is from its statement, with the statement's day", async function () {
    expect((await sources()).byName["Statement Acct"]).to.deep.equal({ kind: "statement", date: "2026-11-01" });
  });

  it("an account with neither is figured from entries since its opening balance", async function () {
    expect((await sources()).byName["Entries Only"]).to.deep.equal({ kind: "entries" });
  });

  it("renders one muted line per account in the three wordings", async function () {
    const html = renderCashBreakdown((await sources()).breakdown);
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

    expect(text).to.include("From your bank, as of Nov 26");
    expect(text).to.include("From your statement of Nov 1");
    expect(text).to.include("From entries since your opening balance");
    expect(html.match(/data-testid="cash-account-source"/g)).to.have.length(3);
  });
});
