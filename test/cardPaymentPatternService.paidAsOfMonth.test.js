// A month's paid card payments follow the card habits of that month, so a closed month's plan stays put (#2270).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { addMonths } = require("../dist/utils/dateUtils");

const TODAY = "2026-11-10";
const THIS_MONTH = TODAY.slice(0, 7);
const NO_PLAN = { items: [], matchedTransactionIds: new Set() };

describe("Paid card payments decide the card's habit as of their month (#2270)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let service;
  const ids = {};

  async function addTx(account, date, amount, description) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, 'Shopping')",
      [date, ids[account], description, amount],
    );
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(row.id);
  }

  async function paidFrom(from, to, date, amount) {
    const out = await addTx(from, date, -amount, "Card payment");
    const into = await addTx(to, date, amount, "Payment thank you");
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id IN (?, ?)", [Number(row.id), out, into]);
  }

  async function addAccount(name, type) {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
    ids[name] = Number(row.id);
  }

  const paidCards = async (month) => (await service.getPaidCardPayments(month, NO_PLAN, TODAY)).map((p) => [p.cardName, p.date]);

  before(async () => {
    dbPath = getTestDatabasePath("card-payments-paid-as-of-month");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    service = ServiceContainer.forDatabase(dbManager).get("cardPaymentPatternService");
    await addAccount("Checking", "cash");
    await addAccount("Amex", "credit");
    await addAccount("Discover", "credit");
    // Amex was paid monthly until July and has gone stale by today.
    for (let back = 7; back >= 4; back--) await paidFrom("Checking", "Amex", `${addMonths(THIS_MONTH, -back)}-05`, 300);
    // Discover's habit only formed this month: three payments, the first in September.
    for (let back = 2; back >= 0; back--) await paidFrom("Checking", "Discover", `${addMonths(THIS_MONTH, -back)}-07`, 200);
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  it("keeps a closed month's payment to a card that was inferred then, though its habit has since gone stale", async () => {
    const july = addMonths(THIS_MONTH, -4);
    expect(await paidCards(july)).to.deep.equal([["Amex", `${july}-05`]]);
  });

  it("leaves out a closed month's payment to a card whose habit only formed later", async () => {
    expect(await paidCards(addMonths(THIS_MONTH, -2))).to.deep.equal([]);
  });

  it("decides this month's payments by today's habits", async () => {
    expect(await paidCards(THIS_MONTH)).to.deep.equal([["Discover", `${THIS_MONTH}-07`]]);
  });
});
