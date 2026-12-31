const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const {
  inferCardPaymentPattern,
  MIN_CARD_PAYMENTS_TO_INFER,
  CARD_PAYMENT_HISTORY_MONTHS,
  MONTHLY_DAY_TOLERANCE_DAYS,
  INTERVAL_TOLERANCE_DAYS,
  MIN_PATTERN_FIT_SHARE,
  SHORTEST_MONTHLY_GAP_DAYS,
  LONGEST_MONTHLY_GAP_DAYS,
  STALE_AFTER_MISSED_CYCLES,
  MIN_PAYMENT_SHARE_OF_CHARGES,
  MIN_SMALL_STEP_SHARE_OF_CHARGES,
  paymentCycles,
} = require("../dist/services/CardPaymentPatternService");
const { nextPaymentDateAfter } = require("../dist/services/cardPaymentDates");

const sinon = require("sinon");

// Tests that leave "today" out read it from this clock, so a habit does not turn stale as the calendar moves (#1920).
function pinClock() {
  let clock;
  before(() => {
    clock = sinon.useFakeTimers({ now: new Date("2026-11-25T12:00:00"), toFake: ["Date"], shouldClearNativeTimers: true });
  });
  after(() => clock.restore());
}

const CARD = { id: 9, name: "Visa" };
const fromChecking = (date, amount = 300) => ({ date, amount, sourceAccountId: 1, sourceAccountName: "Checking" });
const fromSavings = (date, amount = 300) => ({ date, amount, sourceAccountId: 2, sourceAccountName: "Savings" });
const unpaired = (date, amount = 300) => ({ date, amount, sourceAccountId: null, sourceAccountName: null });

describe("inferCardPaymentPattern (#1864)", () => {
  pinClock();
  it("names the steady day, the source account and how many payments it read", () => {
    const payments = ["2026-05-25", "2026-06-25", "2026-07-25", "2026-08-25", "2026-09-25", "2026-10-25"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments)).to.deep.equal({
      status: "monthly-day",
      cardAccountId: 9,
      cardName: "Visa",
      paymentDay: 25,
      earliestDay: 25,
      latestDay: 25,
      sourceAccountId: 1,
      sourceAccountName: "Checking",
      paymentCount: 6,
      lastPaymentDate: "2026-10-25",
    });
  });

  it("keeps the usual day when weekends push a payment a day or two either way", () => {
    // 25 Jul 2026 is a Saturday (paid Monday 27th), 25 Oct 2026 a Sunday (paid Friday 23rd).
    const payments = ["2026-06-25", "2026-07-27", "2026-08-25", "2026-09-25", "2026-10-23"].map((date) => fromChecking(date));

    const pattern = inferCardPaymentPattern(CARD, payments);

    expect(pattern).to.include({ status: "monthly-day", paymentDay: 25, earliestDay: 23, latestDay: 27, paymentCount: 5 });
  });

  it("reads a day that drifts across month end as the turn of the month, not mid-month", () => {
    const payments = ["2026-05-01", "2026-06-30", "2026-08-01", "2026-09-01", "2026-10-02"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentDay: 1, earliestDay: 30, latestDay: 2 });
  });

  it("keeps a mid-month habit mid-month when one payment slipped to month end", () => {
    const payments = ["2026-06-15", "2026-07-14", "2026-08-15", "2026-09-16", "2026-10-31"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentDay: 15, earliestDay: 31, latestDay: 16 });
  });

  it("keeps a turn-of-month habit whole when two payments fall in one calendar month", () => {
    const payments = ["2026-06-01", "2026-06-30", "2026-08-01", "2026-08-31"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments, "2026-09-15")).to.include({ status: "monthly-day", paymentCount: 4, earliestDay: 30, latestDay: 1 });
  });

  it("counts a cash leg and the card's unpaired credit a day later, across month end, as one payment", () => {
    const payments = [fromChecking("2026-08-31"), fromChecking("2026-09-30"), fromChecking("2026-10-31"), unpaired("2026-11-01")];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentCount: 3, sourceAccountName: "Checking", lastPaymentDate: "2026-10-31" });
  });

  it("prefers a payment paired to a transfer over a larger unpaired credit (a refund) in the same cycle", () => {
    const payments = [
      fromChecking("2026-08-25"),
      fromChecking("2026-09-25"),
      unpaired("2026-10-12", 1000),
      fromChecking("2026-10-25"),
    ];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentCount: 3, earliestDay: 25, latestDay: 25 });
  });

  it("keeps a payment's unpaired card side in its cycle when a refund opened that cycle", () => {
    const payments = [unpaired("2026-09-05", 40), fromChecking("2026-09-24"), unpaired("2026-09-26"), fromChecking("2026-10-24"), fromChecking("2026-11-24")];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentCount: 3, earliestDay: 24, latestDay: 24 });
  });

  it("keeps the first unpaired credit of a cycle, so a large refund after a card-only payment is not the payment", () => {
    const payments = [unpaired("2026-08-25"), unpaired("2026-09-10", 1000), unpaired("2026-09-25"), unpaired("2026-10-25")];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentCount: 3, earliestDay: 25, latestDay: 25 });
  });

  it("reports the earlier day when payments split evenly between two days, the safer day for cash", () => {
    const payments = ["2026-07-25", "2026-08-25", "2026-09-26", "2026-10-26"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentDay: 25 });
  });

  it("reads one payment a cycle, the largest, so a refund or a top-up payment does not move the day", () => {
    const payments = [
      fromChecking("2026-08-25", 900),
      unpaired("2026-08-10", 40),
      fromChecking("2026-09-25", 850),
      fromChecking("2026-09-12", 100),
      fromChecking("2026-10-25", 910),
    ];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ paymentDay: 25, earliestDay: 25, latestDay: 25, paymentCount: 3 });
  });

  it("names the account most payments came from when two accounts paid the card", () => {
    const payments = [
      fromSavings("2026-06-25"),
      fromChecking("2026-07-25"),
      fromChecking("2026-08-25"),
      fromSavings("2026-09-25"),
      fromChecking("2026-10-25"),
    ];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 5 });
  });

  it("breaks a tie between two source accounts toward the one that paid most recently", () => {
    const payments = [fromChecking("2026-07-25"), fromChecking("2026-08-25"), fromSavings("2026-09-25"), fromSavings("2026-10-25")];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ sourceAccountName: "Savings" });
  });

  it("infers the day but no source when no payment names the account it came from", () => {
    const payments = ["2026-08-25", "2026-09-25", "2026-10-25"].map((date) => unpaired(date));

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ status: "monthly-day", paymentDay: 25, sourceAccountId: null, sourceAccountName: null });
  });

  it("says insufficient history below the minimum number of payments instead of guessing", () => {
    const payments = ["2026-09-25", "2026-10-25"].map((date) => fromChecking(date));
    expect(MIN_CARD_PAYMENTS_TO_INFER).to.equal(3);

    expect(inferCardPaymentPattern(CARD, payments)).to.deep.equal({
      status: "insufficient",
      cardAccountId: 9,
      cardName: "Visa",
      paymentCount: 2,
    });
  });
});

const everyDays = (start, days, count, make = fromChecking) =>
  Array.from({ length: count }, (_, i) => {
    const date = new Date(`${start}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + i * days);
    return make(date.toISOString().slice(0, 10));
  });

describe("inferCardPaymentPattern: day of month, every N days or no steady pattern (#1877)", () => {
  pinClock();
  it("names its tolerances", () => {
    expect([MONTHLY_DAY_TOLERANCE_DAYS, INTERVAL_TOLERANCE_DAYS, MIN_PATTERN_FIT_SHARE, SHORTEST_MONTHLY_GAP_DAYS, LONGEST_MONTHLY_GAP_DAYS]).to.deep.equal([3, 2, 0.75, 29, 34]);
  });

  it("reads payments on the 3rd, 14th and 28th with uneven gaps as no steady pattern", () => {
    const payments = ["2026-07", "2026-08", "2026-09", "2026-10"].flatMap((month) =>
      ["03", "14", "28"].map((day) => fromChecking(`${month}-${day}`)),
    );

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-25")).to.deep.equal({
      status: "irregular",
      cardAccountId: 9,
      cardName: "Visa",
      sourceAccountId: 1,
      sourceAccountName: "Checking",
      paymentCount: 12,
      lastPaymentDate: "2026-10-28",
    });
  });

  it("reads a payment every 14 days for 4 months as every 14 days, the next one across the month boundary", () => {
    const payments = everyDays("2026-07-03", 14, 9);

    expect(inferCardPaymentPattern(CARD, payments, "2026-10-25")).to.deep.equal({
      status: "interval",
      cardAccountId: 9,
      cardName: "Visa",
      intervalDays: 14,
      sourceAccountId: 1,
      sourceAccountName: "Checking",
      paymentCount: 9,
      lastPaymentDate: "2026-10-23",
      nextPaymentDate: "2026-11-06",
    });
  });

  it("expects the next interval payment today when it is due today", () => {
    const pattern = inferCardPaymentPattern(CARD, everyDays("2026-07-03", 14, 9), "2026-11-06");

    expect(pattern.nextPaymentDate).to.equal("2026-11-06");
  });

  it("keeps an every-14-days habit when a payday holiday shifts one payment a day and a cashback lands between", () => {
    const payments = everyDays("2026-07-03", 14, 9);
    payments[4] = fromChecking("2026-08-29");
    payments.push(unpaired("2026-09-02", 5));

    expect(inferCardPaymentPattern(CARD, payments, "2026-10-25")).to.include({ status: "interval", intervalDays: 14, paymentCount: 9 });
  });

  it("keeps the steady and weekend-drift monthly habits on their day of the month, though their gaps are steady too", () => {
    const steady = ["2026-05-25", "2026-06-25", "2026-07-25", "2026-08-25", "2026-09-25", "2026-10-25"].map((date) => fromChecking(date));
    const drift = ["2026-06-25", "2026-07-27", "2026-08-25", "2026-09-25", "2026-10-23"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, steady)).to.include({ status: "monthly-day", paymentDay: 25 });
    expect(inferCardPaymentPattern(CARD, drift)).to.include({ status: "monthly-day", paymentDay: 25 });
  });

  it("reads a payment every 4 weeks, which drifts through the month, as every 28 days", () => {
    expect(inferCardPaymentPattern(CARD, everyDays("2026-01-09", 28, 11), "2026-11-25")).to.include({
      status: "interval",
      intervalDays: 28,
      nextPaymentDate: "2026-12-11",
    });
  });

  it("reads a card paid on the 15th every other month as every 61 days, not every month", () => {
    const payments = ["2026-01-15", "2026-03-15", "2026-05-15", "2026-07-15", "2026-09-15"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments, "2026-10-01")).to.include({ status: "interval", intervalDays: 61 });
  });

  it("reads a card paid on the 15th once a quarter or so, with uneven gaps, as no steady pattern, not every month", () => {
    const payments = ["2026-01-15", "2026-03-15", "2026-06-15", "2026-09-15"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments, "2026-10-01")).to.include({ status: "irregular", paymentCount: 4 });
  });

  it("reads three payments 4 weeks apart as every 28 days, though their days still sit within a weekend shift", () => {
    const payments = ["2026-08-28", "2026-09-25", "2026-10-23"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments, "2026-10-25")).to.include({ status: "interval", intervalDays: 28, nextPaymentDate: "2026-11-20" });
  });

  it("says not enough history for three top-ups a week apart, not every 7 days", () => {
    const payments = ["2026-11-02", "2026-11-09", "2026-11-16"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-20")).to.include({ status: "insufficient", paymentCount: 3 });
  });

  it("does not let the monthly cycle hide a second steady payment each month", () => {
    const payments = ["2026-07", "2026-08", "2026-09", "2026-10"].flatMap((month) =>
      [fromChecking(`${month}-05`, 400), fromChecking(`${month}-18`, 400)],
    );

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ status: "irregular" });
  });
});

describe("inferCardPaymentPattern: what counts as a payment (#1877)", () => {
  pinClock();
  it("keeps a small payment paired to a transfer, so a quiet month's payment is still the last one", () => {
    const payments = [fromChecking("2026-08-25", 1000), fromChecking("2026-09-25", 1100), fromChecking("2026-10-25", 950), fromChecking("2026-11-24", 40)];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ status: "monthly-day", paymentCount: 4, lastPaymentDate: "2026-11-24" });
  });

  it("drops an unpaired credit under a quarter of the usual payment, a cashback or a refund", () => {
    const payments = [unpaired("2026-08-25", 1200), unpaired("2026-09-10", 5), unpaired("2026-09-25", 1200), unpaired("2026-10-25", 1200)];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ status: "monthly-day", paymentDay: 25, earliestDay: 25, paymentCount: 3 });
  });

  it("keeps a monthly habit with one transfer-paired payment when unpaired returns land mid-cycle", () => {
    const payments = [fromChecking("2026-07-10", 900), unpaired("2026-08-10", 900), unpaired("2026-09-10", 900), unpaired("2026-10-10", 900), unpaired("2026-08-22", 400), unpaired("2026-09-22", 400)];

    expect(inferCardPaymentPattern(CARD, payments)).to.include({ status: "monthly-day", paymentDay: 10, paymentCount: 4 });
  });

  it("keeps a monthly habit paid by transfer when unpaired returns land mid-cycle in many months", () => {
    const months = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    const payments = months.map((month) => fromChecking(`${month}-25`, 1000));
    for (const month of months.slice(0, 5)) payments.push(unpaired(`${month}-10`, 400));

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-30")).to.include({ status: "monthly-day", paymentDay: 25, paymentCount: 12 });
  });
});

describe("inferCardPaymentPattern: refunds are not payments (#1904)", () => {
  pinClock();
  const monthlyCharges = (months, amount) => months.map((m) => ({ date: `${m}-05`, amount }));
  const months = ["2026-07", "2026-08", "2026-09", "2026-10"];

  it("names the share of a card's charges its unpaired credits must clear to be payments", () => {
    expect(MIN_PAYMENT_SHARE_OF_CHARGES).to.equal(0.5);
  });

  it("reads three spaced refunds on a card with no payments as no payment history", () => {
    const refunds = months.slice(0, 3).map((m) => unpaired(`${m}-12`, 60));

    expect(inferCardPaymentPattern(CARD, refunds, "2026-11-25", monthlyCharges(months, 1500))).to.deep.equal({
      status: "insufficient",
      cardAccountId: 9,
      cardName: "Visa",
      paymentCount: 0,
    });
  });

  it("still reads a card paid in full from an account fi-fore does not import", () => {
    const payments = months.map((m) => unpaired(`${m}-25`, 1500));

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-25", monthlyCharges(months, 1500))).to.include({ status: "monthly-day", paymentDay: 25, paymentCount: 4 });
  });

  it("keeps paired payments 18 days apart as two payments, the window running from the first credit", () => {
    const payments = [fromChecking("2026-01-02", 40), fromChecking("2026-01-18", 900), fromChecking("2026-02-05", 600)];

    expect(paymentCycles(payments).map((p) => p.date)).to.deep.equal(["2026-01-18", "2026-02-05"]);
  });

  it("anchors a monthly habit's last payment on its own day, not on a large return a few days before it", () => {
    const payments = [fromChecking("2026-08-25", 900), fromChecking("2026-09-25", 900), fromChecking("2026-10-25", 900), unpaired("2026-11-20", 300)];

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-22")).to.include({ status: "monthly-day", paymentDay: 25, earliestDay: 25, paymentCount: 3, lastPaymentDate: "2026-10-25" });
  });

  it("anchors an every-14-days habit's last payment on the paydays, not on a return between them", () => {
    const payments = [...everyDays("2026-09-03", 14, 5, (date) => fromChecking(date, 900)), unpaired("2026-11-06", 300)];

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-10")).to.include({ status: "interval", intervalDays: 14, lastPaymentDate: "2026-10-29", nextPaymentDate: "2026-11-12" });
  });

  it("reads a 30th and 1st habit as the 30th, a day payments fell on, not the 31st", () => {
    const payments = ["2026-06-30", "2026-08-01", "2026-08-30", "2026-10-01"].map((date) => fromChecking(date));

    expect(inferCardPaymentPattern(CARD, payments, "2026-10-15")).to.include({ status: "monthly-day", paymentDay: 30, earliestDay: 30, latestDay: 1 });
  });

  it("drops a large unpaired return that equals an earlier charge when the other credits still clear the charges (#1934)", () => {
    const charges = [...months.flatMap((m) => [{ date: `${m}-05`, amount: 700 }, { date: `${m}-06`, amount: 800 }]), { date: "2026-09-02", amount: 500 }];
    const payments = [...months.map((m) => unpaired(`${m}-25`, 1500)), unpaired("2026-09-16", 500)];

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-25", charges)).to.include({ status: "monthly-day", paymentDay: 25, earliestDay: 25, paymentCount: 4 });
  });

  it("keeps a payment that equals a single charge when no other credit clears the charges (#1934)", () => {
    const rent = months.map((m) => ({ date: `${m}-01`, amount: 1000 }));
    const payments = months.map((m) => unpaired(`${m}-15`, 1000));

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-25", rent)).to.include({ status: "monthly-day", paymentDay: 15, paymentCount: 4 });
  });

  it("leaves a large return out of the statement cycles, so it is netted as a refund", () => {
    const payments = [fromChecking("2026-08-25", 900), fromChecking("2026-09-25", 900), fromChecking("2026-10-25", 900), unpaired("2026-09-05", 300)];

    expect(paymentCycles(payments, 25).map((p) => p.date)).to.deep.equal(["2026-08-25", "2026-09-25", "2026-10-25"]);
  });
});

describe("inferCardPaymentPattern: a habit that stopped (#1920)", () => {
  pinClock();
  const monthly = (months) => months.map((m) => fromChecking(`${m}-25`));

  it("names how many missed cycles make a habit stale", () => {
    expect(STALE_AFTER_MISSED_CYCLES).to.equal(2);
  });

  it("reads an every-14-days habit with no payment for three intervals as stale, not as a habit", () => {
    const payments = everyDays("2026-02-01", 14, 9);

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-25")).to.deep.equal({
      status: "stale",
      cardAccountId: 9,
      cardName: "Visa",
      sourceAccountId: 1,
      sourceAccountName: "Checking",
      paymentCount: 9,
      lastPaymentDate: "2026-05-24",
    });
  });

  it("keeps an every-14-days habit that missed one payment", () => {
    const pattern = inferCardPaymentPattern(CARD, everyDays("2026-07-03", 14, 9), "2026-11-15");

    expect(pattern.status).to.equal("interval");
  });

  it("reads a monthly-day habit with no payment for three months as stale", () => {
    const payments = monthly(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"]);

    expect(inferCardPaymentPattern(CARD, payments, "2026-08-26")).to.include({ status: "stale", lastPaymentDate: "2026-05-25" });
  });

  it("keeps a monthly-day habit one and two payments behind", () => {
    const payments = monthly(["2026-05", "2026-06", "2026-07", "2026-08"]);

    expect(inferCardPaymentPattern(CARD, payments, "2026-09-26")).to.include({ status: "monthly-day" });
    expect(inferCardPaymentPattern(CARD, payments, "2026-10-25")).to.include({ status: "monthly-day" });
    expect(inferCardPaymentPattern(CARD, payments, "2026-10-27")).to.include({ status: "stale" });
  });

});

describe("nextPaymentDateAfter (#1877)", () => {
  const monthly = { status: "monthly-day", cardAccountId: 9, cardName: "Visa", paymentDay: 31, earliestDay: 31, latestDay: 31, sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 4, lastPaymentDate: "2026-10-31" };
  const interval = { status: "interval", cardAccountId: 9, cardName: "Visa", intervalDays: 14, sourceAccountId: 1, sourceAccountName: "Checking", paymentCount: 9, lastPaymentDate: "2026-10-23", nextPaymentDate: "2026-11-06" };

  it("clamps a 31st habit to a 30-day month's last day and to February's", () => {
    expect(nextPaymentDateAfter(monthly, "2026-11-01")).to.equal("2026-11-30");
    expect(nextPaymentDateAfter(monthly, "2027-02-01")).to.equal("2027-02-28");
    expect(nextPaymentDateAfter(monthly, "2028-02-01")).to.equal("2028-02-29");
  });

  it("moves to next month once this month's day has passed", () => {
    expect(nextPaymentDateAfter(monthly, "2026-11-30")).to.equal("2026-12-31");
  });

  it("steps an interval habit from its last payment, across month and year ends", () => {
    expect(nextPaymentDateAfter(interval, "2026-10-23")).to.equal("2026-11-06");
    expect(nextPaymentDateAfter(interval, "2026-11-06")).to.equal("2026-11-20");
    expect(nextPaymentDateAfter(interval, "2026-12-20")).to.equal("2027-01-01");
  });
});

describe("CardPaymentPatternService (#1864)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let service;
  const ids = {};

  async function addTx(account, date, amount) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Payment', ?, 'Uncategorized')",
      [date, ids[account], amount],
    );
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(row.id);
  }

  async function addTransfer(from, to, legs) {
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    for (const leg of legs) {
      await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id = ?", [Number(row.id), leg]);
    }
  }

  async function paidFrom(from, to, date, amount = 300) {
    const out = await addTx(from, date, -amount);
    const into = await addTx(to, date, amount);
    await addTransfer(from, to, [out, into]);
  }

  before(async () => {
    dbPath = getTestDatabasePath("card-payment-pattern-service");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    for (const [name, type] of [["Checking", "cash"], ["Savings", "cash"], ["Visa", "credit"], ["Amex", "credit"], ["Store Card", "credit"]]) {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
      const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
      ids[name] = Number(row.id);
    }
    service = ServiceContainer.forDatabase(dbManager).get("cardPaymentPatternService");

    // Visa: paired transfers from Checking, one from Savings, one unpaired card credit, one charge.
    await paidFrom("Checking", "Visa", "2026-07-24");
    await paidFrom("Savings", "Visa", "2026-08-25");
    await paidFrom("Checking", "Visa", "2026-09-25");
    await addTx("Visa", "2026-10-26", 280);
    await addTx("Visa", "2026-10-10", -55);
    // A refund in a paid month, and a balance transfer from another card: neither is a payment.
    await addTx("Visa", "2026-09-10", 40);
    // Dated after "today": a scheduled payment has not happened yet.
    await addTx("Visa", "2026-12-05", 300);
    await paidFrom("Amex", "Visa", "2026-06-12", 500);
    // Older than the history window: never read.
    await paidFrom("Savings", "Visa", "2025-10-31");
    await paidFrom("Savings", "Visa", "2025-11-01");

    // Amex: only the cash leg was imported, marked as a transfer to the card.
    for (const date of ["2026-08-15", "2026-09-15", "2026-10-15"]) {
      await addTransfer("Checking", "Amex", [await addTx("Checking", date, -100)]);
    }
    // The card's own side of October's payment, imported later and never paired: still one payment.
    await addTx("Amex", "2026-10-15", 100);
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  it("reads matched transfer legs and unmatched card credits within the history window, not refunds or balance transfers", async () => {
    expect(CARD_PAYMENT_HISTORY_MONTHS).to.equal(12);
    const patterns = await service.getPatterns("2026-11-25");
    const visa = patterns.find((p) => p.cardName === "Visa");

    expect(visa).to.deep.equal({
      status: "monthly-day",
      cardAccountId: ids.Visa,
      cardName: "Visa",
      paymentDay: 25,
      earliestDay: 24,
      latestDay: 26,
      sourceAccountId: ids.Checking,
      sourceAccountName: "Checking",
      paymentCount: 4,
      lastPaymentDate: "2026-10-26",
    });
  });

  it("reads a payment whose only imported leg is the cash outflow to the card, once when the card side arrives unpaired", async () => {
    const amex = (await service.getPatterns("2026-11-25")).find((p) => p.cardName === "Amex");

    expect(amex).to.include({ status: "monthly-day", paymentDay: 15, sourceAccountName: "Checking", paymentCount: 3 });
  });

  it("drops a closed card's basis, and keeps a card last paid from a closed cash account (#1888)", async () => {
    const visaBasis = async () => (await service.getProjectionBases("2026-11-25")).bases.find((b) => b.pattern.cardName === "Visa");
    try {
      await dbManager.runAsync("UPDATE accounts SET closed_on = '2026-11-01' WHERE id = ?", [ids.Checking]);
      expect(await visaBasis(), "source closed").to.exist;
      await dbManager.runAsync("UPDATE accounts SET closed_on = '2026-11-01' WHERE id = ?", [ids.Visa]);
      const { cardNames } = await service.getProjectionBases("2026-11-25");
      expect(await visaBasis(), "card closed").to.equal(undefined);
      expect(cardNames, "a plan item naming the closed card still names a card").to.include("Visa");
    } finally {
      await dbManager.runAsync("UPDATE accounts SET closed_on = NULL WHERE id IN (?, ?)", [ids.Checking, ids.Visa]);
    }
  });

  it("takes no projection basis from a card whose habit stopped, and still lists its name (#1920)", async () => {
    const { cardNames, bases } = await service.getProjectionBases("2027-03-01");

    expect(bases).to.deep.equal([]);
    expect(cardNames).to.include("Visa");
  });

  it("lists every credit card, one with no payments as insufficient history, and no cash account", async () => {
    const patterns = await service.getPatterns("2026-11-25");

    expect(patterns.map((p) => p.cardName)).to.have.members(["Visa", "Amex", "Store Card"]);
    expect(patterns.find((p) => p.cardName === "Store Card")).to.deep.equal({
      status: "insufficient",
      cardAccountId: ids["Store Card"],
      cardName: "Store Card",
      paymentCount: 0,
    });
  });

  it("reads 12 calendar months, this one included, starting on the 1st with no day-31 rollover (#294)", async () => {
    const patterns = await service.getPatterns("2026-10-31");
    const visa = patterns.find((p) => p.cardName === "Visa");

    // Window starts 2025-11-01: that payment counts, 2025-10-31 does not.
    expect(visa.paymentCount).to.equal(5);
  });

  describe("sharing reads within one load (#2265)", () => {
    let reads;
    beforeEach(() => {
      reads = sinon.spy(TransactionRepository.prototype, "getCardPayments");
    });
    afterEach(() => reads.restore());

    it("reads a window once for every lookup inside one load", async () => {
      await service.sharingReads(async () => {
        await service.getPatterns("2026-11-25");
        await service.getProjectionBases("2026-11-25");
      });

      expect(reads.callCount).to.equal(1);
    });

    it("reads again in the next load and outside any load, so a new payment is never missed", async () => {
      await service.sharingReads(() => service.getPatterns("2026-11-25"));
      await service.sharingReads(() => service.getPatterns("2026-11-25"));
      await service.getPatterns("2026-11-25");
      await service.getPatterns("2026-11-25");

      expect(reads.callCount).to.equal(4);
    });

    it("reads each window on its own", async () => {
      await service.sharingReads(async () => {
        await service.getPatterns("2026-11-25");
        await service.getPatterns("2026-10-31");
      });

      expect(reads.callCount).to.equal(2);
    });
  });

  describe("loading the projection bases once per load (#2089)", () => {
    let owed;
    beforeEach(() => {
      owed = sinon.spy(TransactionRepository.prototype, "getCardNetSincePayment");
    });
    afterEach(() => owed.restore());

    it("computes each inferred card's bases once for every call inside one load, with the same result", async () => {
      let first;
      let second;
      await service.sharingReads(async () => {
        first = await service.getProjectionBases("2026-11-25");
        second = await service.getProjectionBases("2026-11-25");
      });

      expect(first.bases.length).to.be.greaterThan(0);
      expect(owed.callCount).to.equal(first.bases.length);
      expect(second).to.deep.equal(first);
    });

    it("computes again for another day inside one load", async () => {
      await service.sharingReads(async () => {
        await service.getProjectionBases("2026-11-25");
        await service.getProjectionBases("2026-11-26");
      });

      expect(owed.callCount).to.be.greaterThan(1);
    });

    it("computes afresh in the next load and outside any load, so a stale result never outlives its load", async () => {
      const { bases } = await service.getProjectionBases("2026-11-25");
      owed.resetHistory();

      await service.sharingReads(() => service.getProjectionBases("2026-11-25"));
      await service.sharingReads(() => service.getProjectionBases("2026-11-25"));
      await service.getProjectionBases("2026-11-25");
      await service.getProjectionBases("2026-11-25");

      expect(owed.callCount).to.equal(4 * bases.length);
    });
  });
});

describe("inferCardPaymentPattern: a balance paid in small steps (#2730)", () => {
  pinClock();
  const months = ["2026-07", "2026-08", "2026-09", "2026-10"];
  const charges = (list, amount) => list.map((m) => ({ date: `${m}-05`, amount }));

  it("names the share of a card's charges small payments must reach to read as a habit", () => {
    expect(MIN_SMALL_STEP_SHARE_OF_CHARGES).to.equal(0.1);
  });

  it("reads regular small payments from an unimported account as paid in small steps, with the monthly average", () => {
    const payments = [unpaired("2026-07-12", 150), unpaired("2026-08-14", 200), unpaired("2026-09-12", 250), unpaired("2026-10-13", 200)];

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-10", charges(months, 1500))).to.deep.equal({
      status: "small-steps",
      cardAccountId: 9,
      cardName: "Visa",
      paymentCount: 4,
      monthlyAmount: 200,
      lastPaymentDate: "2026-10-13",
    });
  });

  it("keeps a habit that clears half the charges a projected habit, not a small-steps one", () => {
    const payments = months.map((m) => unpaired(`${m}-25`, 800));

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-10", charges(months, 1500))).to.include({ status: "monthly-day" });
  });

  it("does not read credits too small against the charges as a habit", () => {
    const refunds = months.map((m) => unpaired(`${m}-12`, 60));

    expect(inferCardPaymentPattern(CARD, refunds, "2026-11-10", charges(months, 1500))).to.include({ status: "insufficient" });
  });

  it("does not read payments that skip months as a habit", () => {
    const payments = [unpaired("2026-01-12", 200), unpaired("2026-04-12", 200), unpaired("2026-07-12", 200)];

    expect(inferCardPaymentPattern(CARD, payments, "2026-08-10", charges(["2026-01", "2026-04", "2026-07"], 1500))).to.include({ status: "insufficient" });
  });

  it("reads small payments that stopped over two months ago as no habit", () => {
    const payments = months.slice(0, 3).map((m) => unpaired(`${m}-12`, 200));

    expect(inferCardPaymentPattern(CARD, payments, "2026-12-20", charges(months, 1500))).to.include({ status: "insufficient" });
  });

  it("needs no charges to know: payments paired to a transfer never take this path", () => {
    const payments = months.map((m) => fromChecking(`${m}-25`, 200));

    expect(inferCardPaymentPattern(CARD, payments, "2026-11-10", charges(months, 1500))).to.include({ status: "monthly-day" });
  });
});

describe("a small-steps card does not feed the projection (#2730)", () => {
  pinClock();
  const { CardPaymentPatternService } = require("../dist/services/CardPaymentPatternService");
  const rows = [unpaired("2026-07-12", 150), unpaired("2026-08-14", 200), unpaired("2026-09-12", 250), unpaired("2026-10-13", 200)].map((p) => ({ ...p, cardAccountId: 9 }));
  const chargeDays = ["2026-07", "2026-08", "2026-09", "2026-10"].map((m) => ({ date: `${m}-05`, amount: 1500, cardAccountId: 9 }));
  const service = (paymentRows) =>
    new CardPaymentPatternService(
      { getAllAccounts: async () => [{ id: 9, name: "Visa", account_type: "credit" }, { id: 1, name: "Checking", account_type: "cash" }] },
      {
        getCardPayments: async () => paymentRows,
        getCardChargeDays: async () => chargeDays,
        getCardCharges: async () => new Map(),
      },
    );

  it("shows the card as paid in small steps but takes no payment basis from it", async () => {
    const patterns = await service(rows).getPatterns("2026-11-10");
    const { bases, cardNames } = await service(rows).getProjectionBases("2026-11-10");

    expect(patterns[0]).to.include({ status: "small-steps", monthlyAmount: 200 });
    expect(bases).to.deep.equal([]);
    expect(cardNames).to.include("Visa");
  });
});
