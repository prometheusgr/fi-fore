// The month's cash plan keeps an inferred card payment once it is paid, so Original, the plan gap and Over plan agree (#2260).

const fs = require("fs");
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { addMonths } = require("../dist/utils/dateUtils");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");

const TODAY = "2026-11-10";
const THIS_MONTH = TODAY.slice(0, 7);
const LAST_MONTH = addMonths(THIS_MONTH, -1);

describe("Cash Status month plan: inferred card payments already paid (#2260)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let services;
  let clock;
  const ids = {};
  const payments = {};

  async function addTx(account, date, amount, description = "Charge") {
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
    payments[date] = out;
  }

  async function addAccount(name, type) {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
    ids[name] = Number(row.id);
  }

  const cashStatus = (month) => ServiceContainer.forDatabase(dbManager).get("daysPageService").getCashStatus(month);
  const cardRows = (status) => status.rows.plan.expense.filter((row) => row.kind === "card-payment");

  before(async () => {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
    dbPath = getTestDatabasePath("cash-status-paid-card-payments");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    await addAccount("Checking", "cash");
    await addAccount("Visa", "credit");
    for (let back = 4; back >= 1; back--) {
      await addTx("Visa", `${addMonths(THIS_MONTH, -back)}-12`, -300);
      await paidFrom("Checking", "Visa", `${addMonths(THIS_MONTH, -back)}-05`, 300);
    }
    await paidFrom("Checking", "Visa", `${THIS_MONTH}-05`, 1200);
  });

  after(async () => {
    clock.restore();
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  beforeEach(async () => {
    for (const item of await services.forecastService.getAllForecastItems()) {
      await services.forecastService.deleteForecastItem(item.id);
    }
    await services.forecastService.createForecastItem({ category: "Rent", amount: -1000, frequency: "monthly", account_type: "cash" });
  });

  describe("this month, paid on the 5th", () => {
    it("keeps the paid payment in the month's whole plan at what it paid", async () => {
      const status = await cashStatus(THIS_MONTH);

      expect(cardRows(status)).to.deep.equal([
        { kind: "card-payment", label: "Card payment, Visa", detail: "Checking", date: `${THIS_MONTH}-05`, amount: -1200, planned: null, paid: true },
      ]);
      expect(status.cashForecastData.expenseTotal).to.equal(-2200);
    });

    it("leaves it out of what is still to come: today's cash already holds it", async () => {
      const status = await cashStatus(THIS_MONTH);

      expect(status.cashForecastData.projectionExpenseTotal).to.equal(-1000);
      expect(status.rows.plan.projectionExpense.some((row) => row.kind === "card-payment")).to.equal(false);
      expect(status.cardPayments.filter((p) => p.month === THIS_MONTH)).to.deep.equal([]);
    });

    it("sets the plan gap against the plan with the payment, and the payment is not unplanned", async () => {
      const { gap } = (await cashStatus(THIS_MONTH)).rows;

      expect(gap.planNet).to.equal(-2200);
      const unplanned = gap.groups.find((group) => group.kind === "unplanned");
      expect(unplanned.lines.map((line) => line.label)).to.not.include("Card payment");
      const missing = gap.groups.find((group) => group.kind === "missing");
      expect(missing.lines.map((line) => line.label)).to.not.include("Card payment, Visa");
    });

    it("leaves it to the household's own card payment plan item, so nothing counts twice", async () => {
      await services.forecastService.createForecastItem({
        category: "Bills",
        amount: -1200,
        frequency: "once",
        target_month: THIS_MONTH,
        notes: "Credit Card Payment",
        account_type: "cash",
      });

      const status = await cashStatus(THIS_MONTH);

      expect(cardRows(status)).to.deep.equal([]);
      expect(status.cashForecastData.expenseTotal).to.equal(-2200);
    });

    it("leaves it to a plan item the payment is matched to, even one that never says card payment", async () => {
      const bill = await services.forecastService.createForecastItem({
        category: "Bills",
        amount: -1200,
        frequency: "once",
        target_month: THIS_MONTH,
        notes: "Visa bill",
        account_type: "cash",
      });
      await services.reconciliationService.createMatch(bill.id, payments[`${THIS_MONTH}-05`]);

      const status = await cashStatus(THIS_MONTH);

      expect(cardRows(status)).to.deep.equal([]);
      expect(status.cashForecastData.expenseTotal).to.equal(-2200);
      expect(status.rows.gap.planNet).to.equal(-2200);
    });
  });

  it("reads the card payment history once per load, for the projection and the paid payments both (#2265)", async () => {
    const reads = sinon.spy(TransactionRepository.prototype, "getCardPayments");
    try {
      await cashStatus(THIS_MONTH);
      expect(reads.callCount).to.equal(1);
    } finally {
      reads.restore();
    }
  });

  describe("a past month", () => {
    it("holds that month's paid card payment, so its plan and actual spending both count it", async () => {
      const status = await cashStatus(LAST_MONTH);

      expect(cardRows(status).map((row) => [row.date, row.amount, row.paid])).to.deep.equal([[`${LAST_MONTH}-05`, -300, true]]);
      expect(status.cashForecastData.expenseTotal).to.equal(-1300);
      expect(status.rows.gap.planNet).to.equal(-1300);
    });
  });
});
