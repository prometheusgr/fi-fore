// Every Cash cell opens the rows that make its number; the rows sum to the cell (#1287).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { addMonths, getCurrentDate, getCurrentMonth } = require("../dist/utils/dateUtils");
const { generateCashTiles } = require("../dist/views/days/CashTiles");
const { CASH_STATUS_CELLS } = require("../dist/models/CashStatusBreakdown");
const { breakdownLineAmount, cashStatusTotals, shownCashStatusCells } = require("../dist/utils/cashStatusMath");

const THIS_MONTH = getCurrentMonth();
const LAST_MONTH = addMonths(THIS_MONTH, -1);
const NEXT_MONTH = addMonths(THIS_MONTH, 1);
const THREE_AHEAD = addMonths(THIS_MONTH, 3);

const cents = (value) => Math.round(value * 100);
// A group that restates the total another way (Current Cash by account, #1888) sums to the total on its own.
const lines = (breakdown) => breakdown.groups.filter((group) => !group.restatesTotal).flatMap((group) => group.lines);
const linesSum = (breakdown) => lines(breakdown).reduce((sum, line) => sum + breakdownLineAmount(line), 0);
const gapPartsSum = (gap) =>
  gap.groups.reduce((sum, group) => sum + group.lines.reduce((s, l) => s + l.amount, 0) + (group.more ? group.more.amount : 0), 0) + gap.other;
const restatedSums = (breakdown) =>
  breakdown.groups.filter((group) => group.restatesTotal).map((group) => group.lines.reduce((sum, line) => sum + breakdownLineAmount(line), 0));

// Days › Cash as the page renders it, and the totals behind it.
async function renderCash(daysPage, month) {
  const status = await daysPage.getCashStatus(month);
  return { html: generateCashTiles({ ...status, today: getCurrentDate() }), totals: cashStatusTotals(status) };
}

// Cells with no button on the page: the Net cells, named in words only, or a figure it leaves out (no starting cash, a plan the month ends below).
const OFF_PAGE = {
  "actual-net": (totals) => totals.actualNet,
  "original-net": (totals) => totals.originalNet,
  "remaining-net": (totals) => totals.projection.incomeTotal + totals.projection.expenseTotal,
  "starting-cash": (totals) => {
    expect(totals.startingCash, "starting cash on the page with no button").to.equal(null);
    return null;
  },
  "planned-eom": (totals) => {
    expect(totals.plannedCash === null || totals.projectedCash < 0, "planned EOM on the page with no button").to.equal(true);
    return totals.plannedCash;
  },
};

// "How it adds up" opens Actual Net without a figure (#2337).
const WORDS_ONLY = ["actual-net"];

// The number a cell shows: its button's figure on the page, else its total.
function cardFigure({ html, totals }, cell) {
  const button = html.match(new RegExp(`data-testid="${cell}-open"[^>]*>([^<]*)<`));
  const figure = button?.[1].match(/[-+]?\$[\d,]+\.\d{2}/);
  if (figure) return Number(figure[0].replace(/[$,+]/g, ""));
  if (button) expect(WORDS_ONLY, `cell ${cell}'s button shows no figure`).to.include(cell);
  expect(OFF_PAGE[cell], `cell ${cell} has no figure on the page`).to.be.a("function");
  return OFF_PAGE[cell](totals);
}

const REMAINING_ROW = ["remaining-revenue", "remaining-expense", "remaining-net", "projected-eom"];

describe("Cash Status breakdown: each cell's rows add up to it (#1287)", function () {
  this.timeout(30000);

  let dbManager;
  let dbPath;
  let container;
  let daysPage;
  const ids = {};

  async function addAccount(name, type) {
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES (?, ?)", [name, type]);
    const [row] = await dbManager.allAsync("SELECT id FROM accounts WHERE name = ?", [name]);
    ids[name] = Number(row.id);
  }

  async function addTx(account, date, amount, description, category = "Shopping") {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, ?, ?, ?, ?)",
      [date, ids[account], description, amount, category],
    );
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    return Number(row.id);
  }

  async function transfer(from, to, date, amount, description) {
    const out = await addTx(from, date, -amount, description, "Transfer");
    const into = await addTx(to, date, amount, description, "Transfer");
    await dbManager.runAsync("INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?)", [ids[from], ids[to]]);
    const [row] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transfers");
    await dbManager.runAsync("UPDATE transactions SET transfer_id = ? WHERE id IN (?, ?)", [Number(row.id), out, into]);
  }

  before(async function () {
    dbPath = getTestDatabasePath("cash-status-breakdown");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    daysPage = container.get("daysPageService");

    await addAccount("Checking", "cash");
    await addAccount("Savings", "cash");
    await addAccount("Visa", "credit");
    await addAccount("Brokerage", "investment");

    // Four months of Visa payments on the 27th from Checking, so fi-fore infers the habit.
    for (let back = 4; back >= 1; back--) {
      const month = addMonths(THIS_MONTH, -back);
      await addTx("Checking", `${month}-01`, 2500, "Pay", "Salary");
      await addTx("Visa", `${month}-10`, -300, "Visa charge");
      await transfer("Checking", "Visa", `${month}-27`, 300, "Visa payment");
    }

    await addTx("Checking", `${THIS_MONTH}-01`, 2500, "Pay", "Salary");
    await addTx("Checking", `${THIS_MONTH}-02`, -1200, "Rent", "Rent");
    await addTx("Checking", `${THIS_MONTH}-03`, -45.5, "Corner shop", "Groceries");
    await transfer("Checking", "Savings", `${THIS_MONTH}-04`, 500, "To savings");
    await transfer("Brokerage", "Checking", `${THIS_MONTH}-05`, 200, "From brokerage");
    await addTx("Visa", `${THIS_MONTH}-06`, -250, "Visa charge");

    const forecasts = container.get("forecastService");
    await forecasts.createForecastItem({ category: "Salary", amount: 2500, frequency: "monthly", account_type: "cash" });
    ids.flat = (await forecasts.createForecastItem({ category: "Rent", amount: -1500, frequency: "monthly", account_type: "cash", notes: "Flat" })).id;
    await forecasts.createForecastItem({
      category: "Groceries",
      amount: -400,
      frequency: "monthly",
      account_type: "cash",
      forecast_type: "category",
    });
    await forecasts.createForecastItem({ category: "Shopping", amount: -300, frequency: "monthly", account_type: "credit" });
  });

  after(async function () {
    await dbManager.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file.
    }
  });

  for (const month of [LAST_MONTH, THIS_MONTH, NEXT_MONTH, THREE_AHEAD]) {
    describe(`for ${month === THIS_MONTH ? "this" : month < THIS_MONTH ? "last" : "a future"} month (${month})`, function () {
      let page;

      before(async function () {
        page = await renderCash(daysPage, month);
      });

      // A past month has nothing still to come; this month and later ones do (#2337).
      const shown = month >= THIS_MONTH ? CASH_STATUS_CELLS : CASH_STATUS_CELLS.filter((cell) => !REMAINING_ROW.includes(cell));
      for (const cell of shown) {
        it(`${cell}: the rows sum to the number on the page (a Net cell: to its total)`, async function () {
          const breakdown = await daysPage.getCashStatusBreakdown(month, cell);
          const figure = cardFigure(page, cell);

          expect(breakdown.cell).to.equal(cell);
          expect(cents(breakdown.total), "total vs card").to.equal(cents(figure ?? 0));
          expect(cents(linesSum(breakdown)), "rows vs total").to.equal(cents(breakdown.total));
          for (const sum of restatedSums(breakdown)) expect(cents(sum), "accounts vs total").to.equal(cents(breakdown.total));
        });
      }
    });
  }

  describe("what the rows are", function () {
    it("names the cash accounts behind this month's and a future month's Current Cash, and not a past month's (#1888)", async function () {
      for (const month of [THIS_MONTH, NEXT_MONTH]) {
        const groups = (await daysPage.getCashStatusBreakdown(month, "current-cash")).groups.filter((group) => group.restatesTotal);
        expect(groups.map((group) => group.heading), month).to.deep.equal(["In your cash accounts"]);
        expect(groups[0].lines.length, month).to.be.greaterThan(0);
      }
      const past = await daysPage.getCashStatusBreakdown(LAST_MONTH, "current-cash");
      expect(past.groups.filter((group) => group.restatesTotal)).to.deep.equal([]);
    });

    it("lists the month's cash transactions, the card payment leg included and the move to savings left out", async function () {
      const expense = await daysPage.getCashStatusBreakdown(THIS_MONTH, "actual-expense");
      const rows = lines(expense).map((line) => line.transaction);

      expect(rows.map((row) => row.description)).to.include.members(["Rent", "Corner shop"]);
      expect(rows.find((row) => row.description === "To savings")).to.equal(undefined);
      expect(rows.every((row) => row.amount < 0)).to.equal(true);
    });

    it("counts a move in from an investment account as revenue and names that account", async function () {
      const revenue = await daysPage.getCashStatusBreakdown(THIS_MONTH, "actual-revenue");
      const fromBrokerage = lines(revenue).find((line) => line.transaction.description === "From brokerage");

      expect(fromBrokerage.transaction.transferAccountName).to.equal("Brokerage");
      expect(fromBrokerage.transaction.accountName).to.equal("Checking");
    });

    it("lists plan items and the inferred card payment for a future month's expense", async function () {
      const expense = await daysPage.getCashStatusBreakdown(NEXT_MONTH, "original-expense");
      const plans = lines(expense).map((line) => line.plan);

      expect(plans.map((plan) => plan.label)).to.include.members(["Flat", "Groceries"]);
      expect(plans.find((plan) => plan.label === "Groceries").kind, "a category budget").to.equal("budget");
      const cardPayment = plans.find((plan) => plan.kind === "card-payment");
      expect(cardPayment, "inferred card payment").to.not.equal(undefined);
      expect(cardPayment.label).to.include("Visa");
      expect(cardPayment.amount).to.be.lessThan(0);
      expect(plans.find((plan) => plan.label === "Shopping"), "credit plan stays out of cash").to.equal(undefined);
    });

    it("shows a future month's projected start as today, the rest of this month and each month between", async function () {
      const starting = await daysPage.getCashStatusBreakdown(THREE_AHEAD, "starting-cash");
      const labels = lines(starting).map((line) => line.label);

      expect(labels).to.have.length(4);
      expect(labels[0]).to.equal("Cash today");
      expect(labels[1]).to.match(/^Rest of \w+ \d{4} still to come$/);
      expect(labels.slice(2)).to.have.length(2);
      for (const label of labels.slice(2)) expect(label).to.match(/^\w+ \d{4} plan$/);
    });

    it("Actual Net carries last month's gap to the plan: the Actual Net card less the Original Net card, its parts adding up (#1288)", async function () {
      const page = await renderCash(daysPage, LAST_MONTH);
      const { planGap } = await daysPage.getCashStatusBreakdown(LAST_MONTH, "actual-net");

      expect(planGap.monthOpen).to.equal(false);
      expect(cents(planGap.actualNet), "actual net card").to.equal(cents(cardFigure(page, "actual-net")));
      expect(cents(planGap.planNet), "original net card").to.equal(cents(cardFigure(page, "original-net")));
      expect(cents(gapPartsSum(planGap)), "parts vs delta").to.equal(cents(planGap.delta));
      const missing = planGap.groups.find((g) => g.kind === "missing").lines.map((l) => l.label);
      expect(missing, "a plan item with no rent paid").to.include("Flat");
    });

    it("this month's gap is against the whole month plan, its rows named (#1288)", async function () {
      const status = await daysPage.getCashStatus(THIS_MONTH);
      const { planGap } = await daysPage.getCashStatusBreakdown(THIS_MONTH, "actual-net");
      const lineOf = (label) => planGap.groups.flatMap((g) => g.lines).find((l) => l.label === label);

      expect(planGap.monthOpen).to.equal(true);
      expect(cents(planGap.actualNet)).to.equal(cents(status.cashChurnData.totalInflows + status.cashChurnData.totalOutflows));
      expect(cents(gapPartsSum(planGap)), "parts vs delta").to.equal(cents(planGap.delta));
      // "Rent" isn't the "Flat" payee, so it pays no plan item, as Cash Status's remaining plan counts it.
      expect(lineOf("Flat"), "the rent plan item").to.include({ kind: "missing", planned: -1500, amount: 1500, item: `f${ids.flat}` });
      expect(lineOf("Rent"), "the rent charge").to.include({ kind: "unplanned", amount: -1200, accountName: "Checking" });
      expect(lineOf("Groceries"), "the budget").to.include({ kind: "off-amount", budget: true, amount: 354.5 });
      expect(lineOf("From brokerage"), "a move in from investments").to.include({ kind: "unplanned", amount: 200, transferAccountName: "Brokerage" });
    });

    it("this month's Original row is the whole month plan the gap is set against, Remaining only what is left (#2256)", async function () {
      const page = await renderCash(daysPage, THIS_MONTH);
      const { planGap } = await daysPage.getCashStatusBreakdown(THIS_MONTH, "actual-net");
      const original = await daysPage.getCashStatusBreakdown(THIS_MONTH, "original-expense");
      const remaining = await daysPage.getCashStatusBreakdown(THIS_MONTH, "remaining-expense");

      expect(cents(cardFigure(page, "original-net")), "original net card").to.equal(cents(planGap.planNet));
      expect(lines(original).map((line) => line.plan.label)).to.include.members(["Flat", "Groceries"]);
      expect(original.basis).to.match(/^The whole month's cash plan/);
      expect(remaining.basis).to.match(/^Cash plan still to come this month/);
      const labels = (breakdown) => lines(breakdown).map((line) => line.plan.label);
      expect(labels(original), "paid this month, still in the original plan").to.include("Salary");
      expect(labels(remaining), "paid, so nothing left to come").to.not.include("Salary");
    });

    it("Planned EOM is starting cash plus the original plan, from the same parts its card shows (#2256)", async function () {
      const planned = await daysPage.getCashStatusBreakdown(LAST_MONTH, "planned-eom");
      expect(planned.title).to.equal("Month end planned");
      expect(planned.planned).to.equal(true);
      expect(planned.groups.map((group) => group.heading)).to.deep.equal(["Starting from", "Planned in", "Planned out"]);
    });

    it("a future month has no actuals to set against its plan, and only Actual Net carries the gap (#1288)", async function () {
      expect((await daysPage.getCashStatusBreakdown(NEXT_MONTH, "actual-net")).planGap).to.equal(undefined);
      expect((await daysPage.getCashStatusBreakdown(THIS_MONTH, "original-net")).planGap).to.equal(undefined);
    });

    it("refuses a cell its month's page has no button for, and answers every button the page has (#2261)", async function () {
      for (const month of [LAST_MONTH, THIS_MONTH, NEXT_MONTH, THREE_AHEAD]) {
        const { html } = await renderCash(daysPage, month);
        for (const cell of CASH_STATUS_CELLS.filter((c) => !["actual-net", "original-net", "remaining-net"].includes(c))) {
          const answered = await daysPage.getCashStatusBreakdown(month, cell).then(() => true, (error) => {
            expect(error.name, `${month} ${cell}`).to.equal("NotFoundError");
            return false;
          });
          expect(answered, `${month} ${cell} answered`).to.equal(html.includes(`data-testid="${cell}-open"`));
        }
      }
    });

    it("names its parts and basis in the tiles' words, with no retired grid word, for every cell and month (#2403)", async function () {
      const retired = /\b(actual|remaining|original|eom)\b/i;
      for (const month of [LAST_MONTH, THIS_MONTH, NEXT_MONTH]) {
        const shown = shownCashStatusCells(await daysPage.getCashStatus(month));
        for (const cell of CASH_STATUS_CELLS.filter((c) => shown.has(c))) {
          const breakdown = await daysPage.getCashStatusBreakdown(month, cell);
          const words = breakdown.groups.flatMap((group) => group.lines).filter((line) => line.kind === "part").map((line) => line.label);
          for (const text of [...words, breakdown.basis]) expect(text, `${month} ${cell}`).not.to.match(retired);
        }
      }
    });

    it("Cash now lists Money in so far and Money out so far as its parts, as its tiles say them (#2403)", async function () {
      const current = await daysPage.getCashStatusBreakdown(THIS_MONTH, "current-cash");
      const labels = lines(current).map((line) => line.label);
      const inTitle = (await daysPage.getCashStatusBreakdown(THIS_MONTH, "actual-revenue")).title;
      const outTitle = (await daysPage.getCashStatusBreakdown(THIS_MONTH, "actual-expense")).title;

      expect(inTitle).to.equal("Money in so far");
      expect(labels).to.include.members([inTitle, outTitle]);
      expect(current.basis).to.include(inTitle.toLowerCase()).and.to.include(outTitle.toLowerCase());
    });

    it("shows a future month's Current Cash as the cash it says it is: today's", async function () {
      const status = await daysPage.getCashStatus(NEXT_MONTH);
      const current = await daysPage.getCashStatusBreakdown(NEXT_MONTH, "current-cash");

      expect(cents(current.total)).to.equal(cents(status.projectedStart.todayCash));
    });
  });
});
