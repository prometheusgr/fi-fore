// #1866: a pay-in-full card's statement close day, read from payments that match the charges between two cut-offs.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { statementCycleBefore, statementCycleCleared } = require("../dist/services/statementCycles");
const { inferStatementCloseDay, leftOfStatement, refundsAmong, STATEMENT_FIT_TOLERANCE_SHARE } = require("../dist/services/CardPaymentPatternService");

const MONTHS = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
// Charges on days either side of the 2nd vary month to month, so only a cut-off on the 2nd matches every payment.
const CHARGES_BY_DAY = {
  "01": [40, 75, 20, 95, 35, 60, 85, 50],
  "02": [65, 140, 30, 110, 55, 170, 80, 20],
  "03": [90, 30, 120, 45, 150, 60, 100, 70],
  12: [200, 213, 226, 239, 252, 265, 278, 291],
  20: [150, 153, 156, 159, 162, 165, 168, 171],
};
const PAYMENT_MONTHS = MONTHS.slice(1, 7);

function charges() {
  return MONTHS.flatMap((month, i) =>
    Object.entries(CHARGES_BY_DAY).map(([day, amounts]) => ({ date: `${month}-${String(day).padStart(2, "0")}`, amount: amounts[i] })),
  );
}

function owedBetween(activity, start, end) {
  return activity.filter((a) => a.date >= start && a.date <= end).reduce((sum, a) => sum + a.amount, 0);
}

// Each payment on the 25th clears the cycle that closed on the 2nd.
function paidInFull(activity) {
  return PAYMENT_MONTHS.map((month, i) => ({
    date: `${month}-25`,
    amount: owedBetween(activity, `${MONTHS[i]}-03`, `${month}-02`),
  }));
}

describe("statementCycleBefore (#1866)", () => {
  it("is the cycle that closed on the close day before the payment", () => {
    expect(statementCycleBefore("2026-11-25", 2)).to.deep.equal({ closeDay: 2, start: "2026-10-03", end: "2026-11-02" });
  });

  it("closes the month before when the payment lands on or before the close day", () => {
    expect(statementCycleBefore("2026-11-02", 2)).to.deep.equal({ closeDay: 2, start: "2026-09-03", end: "2026-10-02" });
  });

  it("clamps a 31st close day to a short month's last day", () => {
    expect(statementCycleBefore("2026-12-10", 31)).to.deep.equal({ closeDay: 31, start: "2026-11-01", end: "2026-11-30" });
    expect(statementCycleBefore("2027-03-20", 31)).to.deep.equal({ closeDay: 31, start: "2027-02-01", end: "2027-02-28" });
  });
});

describe("statementCycleCleared (#1866)", () => {
  it("is the cycle before the payment, as a rule", () => {
    expect(statementCycleCleared("2026-11-25", 2, 25)).to.deep.equal(statementCycleBefore("2026-11-25", 2));
  });

  it("is the cycle closing that day when a short month clamps the payment day onto the close day", () => {
    expect(statementCycleCleared("2027-02-28", 30, 31)).to.deep.equal({ closeDay: 30, start: "2027-01-31", end: "2027-02-28" });
    expect(statementCycleCleared("2027-02-28", 28, 28)).to.deep.equal({ closeDay: 28, start: "2026-12-29", end: "2027-01-28" });
  });

  it("reads a late payment that lands on next month's close day as the cycle before it", () => {
    expect(statementCycleCleared("2026-03-01", 1, 31)).to.deep.equal({ closeDay: 1, start: "2026-01-02", end: "2026-02-01" });
  });
});

describe("inferStatementCloseDay (#1866)", () => {
  it("names its fit tolerance", () => {
    expect(STATEMENT_FIT_TOLERANCE_SHARE).to.equal(0.02);
  });

  it("finds the close day of a card paid in full each cycle", () => {
    const activity = charges();

    expect(inferStatementCloseDay(paidInFull(activity), activity, "2026-04-01", 25)).to.equal(2);
  });

  it("finds no close day for a card carrying a balance, whose payments match no cycle", () => {
    const payments = PAYMENT_MONTHS.map((month) => ({ date: `${month}-25`, amount: 300 }));

    expect(inferStatementCloseDay(payments, charges(), "2026-04-01", 25)).to.equal(null);
  });

  it("nets a refund inside a cycle against that cycle's charges", () => {
    const activity = [...charges(), { date: "2026-07-15", amount: -80 }];
    const payments = paidInFull(activity);

    expect(payments[3]).to.deep.equal({ date: "2026-08-25", amount: owedBetween(charges(), "2026-07-03", "2026-08-02") - 80 });
    expect(inferStatementCloseDay(payments, activity, "2026-04-01", 25)).to.equal(2);
  });

  it("keeps the close day when one payment in six strays from its cycle", () => {
    const activity = charges();
    const payments = paidInFull(activity).map((p, i) => (i === 2 ? { ...p, amount: p.amount + 120 } : p));

    expect(inferStatementCloseDay(payments, activity, "2026-04-01", 25)).to.equal(2);
  });

  it("names the middle of the close days that fit alike when charges leave a gap between cut-offs", () => {
    const activity = MONTHS.map((month, i) => ({ date: `${month}-10`, amount: 300 + 45 * i }));
    // Paid on the 25th: any close from the 10th to the 24th holds the same charge; the 17th sits in the middle.
    const payments = PAYMENT_MONTHS.map((month, i) => ({ date: `${month}-25`, amount: activity[i + 1].amount }));

    expect(inferStatementCloseDay(payments, activity, "2026-04-01", 25)).to.equal(17);
  });

  it("reads a card-side credit a cent's rounding off its payment as that payment, not a refund", () => {
    const payment = { date: "2026-10-25", amount: 980, sourceAccountId: 1, sourceAccountName: "Checking" };
    const cardSide = { date: "2026-10-26", amount: 979.9999999, sourceAccountId: null, sourceAccountName: null };
    const refund = { date: "2026-10-12", amount: 60, sourceAccountId: null, sourceAccountName: null };

    expect(refundsAmong([payment, cardSide, refund], [payment])).to.deep.equal([{ date: "2026-10-12", amount: -60 }]);
  });

  it("counts the payment that cleared a statement on its own close day as paid, so nothing is left", () => {
    const statement = { closeDay: 30, start: "2026-03-31", end: "2026-04-30" };
    const payment = { date: "2026-04-30", amount: 900, sourceAccountId: 1, sourceAccountName: "Checking" };

    expect(leftOfStatement(statement, payment, [payment], [{ date: "2026-04-10", amount: 900 }])).to.equal(0);
    expect(leftOfStatement(statement, payment, [payment], [{ date: "2026-04-10", amount: 1300 }])).to.equal(400);
  });

  it("reads no cycle that starts before the card's history, and needs three cycles it can read", () => {
    const payments = paidInFull(charges());

    expect(inferStatementCloseDay(payments, charges().filter((a) => a.date >= "2026-07-01"), "2026-07-01", 25)).to.equal(2);
    expect(inferStatementCloseDay(payments, charges().filter((a) => a.date >= "2026-08-01"), "2026-08-01", 25)).to.equal(null);
  });
});

describe("CardPaymentPatternService statement close day (#1866)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let service;
  const ids = {};

  async function addTx(account, date, amount) {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, 'Row', ?, 'Uncategorized')",
      [date, ids[account], amount],
    );
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(row.id);
  }

  async function paidFrom(from, to, date, amount) {
    const out = await addTx(from, date, -amount);
    const into = await addTx(to, date, amount);
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id IN (?, ?)", [Number(row.id), out, into]);
  }

  before(async () => {
    dbPath = getTestDatabasePath("statement-close-day");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    for (const [name, type] of [["Checking", "cash"], ["Visa", "credit"], ["Carry", "credit"], ["Biweekly", "credit"], ["Partial", "credit"], ["Split", "credit"], ["Nudge", "credit"]]) {
      await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
      const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
      ids[name] = Number(row.id);
    }
    service = ServiceContainer.forDatabase(dbManager).get("cardPaymentPatternService");

    // Visa: paid in full on the 25th; a return on 15 Jul lands on the card unpaired, so August's payment is that much smaller.
    const visaCharges = charges().filter((c) => c.date <= "2026-11-20");
    for (const { date, amount } of visaCharges) await addTx("Visa", date, -amount);
    await addTx("Visa", "2026-07-15", 80);
    // A cash advance moved off the card as a transfer is on the statement too.
    await paidFrom("Visa", "Checking", "2026-07-21", 100);
    // A move of debt to another card is no charge on this card's statement.
    await paidFrom("Visa", "Carry", "2026-07-22", 500);
    // An extra payment just after a close is no statement's, so it neither moves the cut-off nor hides November's statement.
    await paidFrom("Checking", "Visa", "2026-11-04", 50);
    const visaActivity = [...visaCharges, { date: "2026-07-15", amount: -80 }, { date: "2026-07-21", amount: 100 }];
    for (const { date, amount } of paidInFull(visaActivity)) await paidFrom("Checking", "Visa", date, amount);

    // Carry: the same charges, a flat $300 a month, so a balance carries.
    for (const { date, amount } of charges().filter((c) => c.date <= "2026-11-20")) await addTx("Carry", date, -amount);
    for (const month of PAYMENT_MONTHS) await paidFrom("Checking", "Carry", `${month}-25`, 300);

    // Partial: paid in full but for October, which left $400 of its statement.
    for (const { date, amount } of charges().filter((c) => c.date <= "2026-11-20")) await addTx("Partial", date, -amount);
    for (const [i, { date, amount }] of paidInFull(charges()).entries()) await paidFrom("Checking", "Partial", date, i === 5 ? amount - 400 : amount);

    // Split: October's statement paid in two parts, so nothing is left of it.
    for (const { date, amount } of charges().filter((c) => c.date <= "2026-11-20")) await addTx("Split", date, -amount);
    for (const [i, { date, amount }] of paidInFull(charges()).entries()) await paidFrom("Checking", "Split", date, i === 5 ? amount - 400 : amount);
    await paidFrom("Checking", "Split", "2026-10-30", 400);

    // Nudge: October's payment a dollar short of its statement, inside the fit's tolerance: a charge imported a day off, not a leftover.
    for (const { date, amount } of charges().filter((c) => c.date <= "2026-11-20")) await addTx("Nudge", date, -amount);
    for (const [i, { date, amount }] of paidInFull(charges()).entries()) await paidFrom("Checking", "Nudge", date, i === 5 ? amount - 1 : amount);

    // Biweekly: paid every 14 days, its charges matched or not.
    for (const { date, amount } of charges().filter((c) => c.date <= "2026-11-20")) await addTx("Biweekly", date, -amount);
    for (let day = Date.UTC(2026, 5, 5); day <= Date.UTC(2026, 10, 20); day += 14 * 86_400_000) {
      await paidFrom("Checking", "Biweekly", new Date(day).toISOString().slice(0, 10), 280);
    }
  });

  after(async () => {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  it("gives a pay-in-full card its close day and its charges net of returns, for the projection", async () => {
    const { bases } = await service.getProjectionBases("2026-11-25");
    const visa = bases.find((b) => b.pattern.cardName === "Visa");

    expect(visa.statement).to.include({ closeDay: 2, carried: 0, paidThrough: "2026-10-02" });
    expect(visa.pattern.lastPaymentDate).to.equal("2026-10-25");
    expect(visa.statement.activity).to.deep.include({ date: "2026-07-15", amount: -80 });
    expect(visa.statement.activity).to.deep.include({ date: "2026-07-21", amount: 100 });
    expect(visa.statement.activity.some((a) => a.date === "2026-07-22")).to.equal(false);
    expect(visa.statement.activity).to.deep.include({ date: "2026-11-02", amount: 20 });
    expect(visa.statement.activity.some((a) => a.date.endsWith("-25"))).to.equal(false);
  });

  it("keeps the close day of a card whose last payment left part of its statement, and carries that part", async () => {
    const { bases } = await service.getProjectionBases("2026-11-25");
    const partial = bases.find((b) => b.pattern.cardName === "Partial");

    expect(partial.statement).to.include({ closeDay: 2, carried: 400 });
  });

  it("carries nothing when the last statement was paid in two parts, or missed by less than the fit tolerance", async () => {
    const { bases } = await service.getProjectionBases("2026-11-25");

    expect(bases.find((b) => b.pattern.cardName === "Split").statement).to.include({ closeDay: 2, carried: 0 });
    expect(bases.find((b) => b.pattern.cardName === "Nudge").statement).to.include({ closeDay: 2, carried: 0 });
  });

  it("gives a card carrying a balance no close day, so its payment stays today's estimate", async () => {
    const { bases } = await service.getProjectionBases("2026-11-25");

    expect(bases.find((b) => b.pattern.cardName === "Carry")).to.not.have.property("statement");
  });

  it("reads no close day for a card paid every N days: it pays a running balance, not a statement", async () => {
    const { bases } = await service.getProjectionBases("2026-11-25");
    const biweekly = bases.find((b) => b.pattern.cardName === "Biweekly");

    expect(biweekly.pattern.status).to.equal("interval");
    expect(biweekly).to.not.have.property("statement");
  });
});
