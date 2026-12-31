// An overdue inferred card payment is not taken from cash again when its cash leg imported before the card credit (#2086).

const fs = require("fs");
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { addMonths } = require("../dist/utils/dateUtils");

const TODAY = "2026-11-26";
const THIS_MONTH = TODAY.slice(0, 7);

describe("ForecastService - card payment whose cash leg already imported (#2086)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let services;
  let clock;
  const ids = {};

  before(() => {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
  });

  after(() => clock.restore());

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
    const into = await addTx(to, date, amount, "Card payment");
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id IN (?, ?)", [Number(row.id), out, into]);
  }

  async function addAccount(name, type) {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
    ids[name] = Number(row.id);
  }

  before(async () => {
    dbPath = getTestDatabasePath("forecast-card-payment-cash-leg");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await addAccount("Checking", "cash");
    await addAccount("Visa", "credit");
    for (let back = 4; back >= 1; back--) await paidFrom("Checking", "Visa", `${addMonths(THIS_MONTH, -back)}-25`, 300);
    await addTx("Visa", `${THIS_MONTH}-01`, -300, "Charge");
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  const overdueVisa = async () => (await services.forecastService.getForecastProjection(1, THIS_MONTH)).cardPayments.filter((p) => p.overdue);

  it("takes the late payment from cash while no outflow of about its amount has left Checking", async () => {
    expect(await overdueVisa()).to.have.lengthOf(1);
  });

  it("drops it once an unpaired Checking debit of about its amount imported, its card credit not yet synced", async () => {
    await addTx("Checking", `${THIS_MONTH}-25`, -300, "PAYMENT TO VISA");

    expect(await overdueVisa()).to.have.lengthOf(0);
  });
});
