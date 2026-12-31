// A plan item past its due day with nothing matched is marked overdue in still-to-come and still counted (#1891).

const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { cashStatusPlanRows } = require("../dist/utils/accountBalances");
const { planItemDueDate } = require("../dist/utils/overduePlanItems");
const { generateCashTiles } = require("../dist/views/days/CashTiles");
const { renderCashBreakdown } = require("../dist/views/days/CashBreakdown");

const TODAY = "2026-11-10";
const MONTH = "2026-11";

const forecast = { month: MONTH, income: { total: 0, items: [] }, expenses: { total: 0, items: [] }, netForecast: 0 };
const rent = { forecast_id: 7, category: "Rent", forecasted_amount: -2000, account_type: "cash", frequency: "monthly", is_matched: false };

function planRows(reconciliation, lastPaid, today = TODAY) {
  return cashStatusPlanRows(
    MONTH,
    forecast,
    { unmatched_transactions: [], category_forecast_aggregations: [], ...reconciliation },
    { today, lastPaidDates: new Map(Object.entries(lastPaid).map(([id, date]) => [Number(id), date])) },
  );
}

describe("Overdue plan items in still-to-come (#1891)", function () {
  let clock;

  before(() => {
    clock = sinon.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ["Date"], shouldClearNativeTimers: true });
  });

  after(() => clock.restore());

  describe("planItemDueDate", function () {
    it("is the day of the month its last match landed on", function () {
      expect(planItemDueDate(MONTH, "2026-10-01")).to.equal("2026-11-01");
    });

    it("stops at the month's last day", function () {
      expect(planItemDueDate(MONTH, "2026-10-31")).to.equal("2026-11-30");
    });

    it("is unknown for an item never matched", function () {
      expect(planItemDueDate(MONTH, undefined)).to.equal(null);
    });
  });

  describe("cashStatusPlanRows", function () {
    it("marks a past-due unmatched item overdue, on its due day, and keeps counting it", function () {
      const rows = planRows(
        { unmatched_forecasts: [rent], unmatched_transactions: [{ transaction_id: 3, category: "Uncategorized", amount: -2000 }] },
        { 7: "2026-10-01" },
      );

      expect(rows.projectionExpense).to.have.length(1);
      expect(rows.projectionExpense[0]).to.include({ label: "Rent", amount: -2000, date: "2026-11-01", overdue: true });
    });

    it("does not mark an item whose due day is today or later, but dates it (#2337)", function () {
      const [row] = planRows({ unmatched_forecasts: [rent] }, { 7: "2026-10-10" }).projectionExpense;

      expect(row.overdue).to.equal(undefined);
      expect(row.date).to.equal("2026-11-10");
    });

    it("dates an item still ahead on its due day, so still-to-come can list it by date (#2337)", function () {
      const [row] = planRows({ unmatched_forecasts: [rent] }, { 7: "2026-10-24" }).projectionExpense;

      expect(row).to.include({ date: "2026-11-24", amount: -2000 });
      expect(row.overdue).to.equal(undefined);
    });

    it("does not mark an item with no match history: its due day is unknown", function () {
      const [row] = planRows({ unmatched_forecasts: [rent] }, {}).projectionExpense;

      expect(row.overdue).to.equal(undefined);
    });

    it("does not mark an occurrence the household delayed into this month", function () {
      const [row] = planRows({ unmatched_forecasts: [{ ...rent, delayed_from: "2026-10" }] }, { 7: "2026-09-01" }).projectionExpense;

      expect(row.overdue).to.equal(undefined);
    });

    it("keeps the day of an occurrence delayed into this month, still never overdue (#2366)", function () {
      const [row] = planRows({ unmatched_forecasts: [{ ...rent, delayed_from: "2026-10" }] }, { 7: "2026-09-01" }).projectionExpense;

      expect(row.date).to.equal("2026-11-01");
    });

    it("leaves an item paid by an unmatched charge in its own category out, as before", function () {
      const rows = planRows(
        { unmatched_forecasts: [rent], unmatched_transactions: [{ transaction_id: 3, category: "Rent", amount: -2000 }] },
        { 7: "2026-10-01" },
      );

      expect(rows.projectionExpense).to.deep.equal([]);
    });
  });

  describe("what the household sees", function () {
    const overdueRow = { kind: "item", label: "Rent", detail: null, date: "2026-11-01", amount: -2000, planned: null, overdue: true };
    const cashStatus = (extra = {}) => ({
      currentMonth: MONTH,
      accountBalances: { cash: { actual: 3000, forecast: 1000 }, credit: { actual: 0, forecast: 0 }, investment: { actual: 0, forecast: 0 } },
      priorMonthCashBalance: 5000,
      cashChurnData: { totalInflows: 0, totalOutflows: -2000, inflowCount: 0, outflowCount: 1 },
      cashForecastData: { incomeTotal: 0, expenseTotal: -2000, incomeItemCount: 0, expenseItemCount: 1, projectionBasis: "remaining" },
      accountTypes: ["cash"],
      today: "2026-11-10",
      rows: { churn: [], plan: { income: [], expense: [overdueRow], projectionIncome: [], projectionExpense: [overdueRow] } },
      ...extra,
    });

    it("Days › Cash says the item was due, is not matched, is still counted, and links to Needs Review", function () {
      const html = generateCashTiles(cashStatus());
      const line = html.slice(html.indexOf('data-testid="overdue-plan-items"'));

      expect(line).to.include('data-overdue="true"');
      expect(line).to.include("Rent");
      expect(line).to.include("was due Nov 1; not matched yet");
      expect(line).to.include("The projected month-end still counts it.");
      expect(line).not.to.include("EOM");
      expect(line).to.include(`href="/days?month=${MONTH}&amp;tab=review"`);
    });

    it("caps the note lines at three, says the counting once, and keeps the rest behind a count", function () {
      const stale = (n) => ({ accountName: `Old ${n}`, kind: "stale", linked: false, lastDataAt: "2026-10-01" });
      const row = (label) => ({ ...overdueRow, label });
      const overdue = [row("Rent"), row("Power")];
      const html = generateCashTiles(
        cashStatus({
          freshness: { asOf: "2026-11-09", stale: [stale(1), stale(2), stale(3)] },
          cashGaps: [{ accountName: "Checking", fiFore: 10, bank: 5, pending: 0, unexplained: 5 }],
          rows: { churn: [], plan: { income: [], expense: overdue, projectionIncome: [], projectionExpense: overdue } },
        }),
      );
      const shown = html.slice(html.indexOf('data-testid="cash-freshness"'), html.indexOf("<details"));
      expect((shown.match(/<li /g) ?? []).length).to.equal(3);
      expect(html).to.include("5 more notes");
      expect(html.match(/still counts/g)).to.have.length(1);
      expect(html).to.include("The projected month-end still counts them.");
    });

    it("names what is left of a partly paid item, not the left part as the whole bill", function () {
      const part = { ...overdueRow, amount: -500, planned: -2000 };
      const html = generateCashTiles(
        cashStatus({ rows: { churn: [], plan: { income: [], expense: [part], projectionIncome: [], projectionExpense: [part] } } }),
      );

      expect(html).to.include("$500.00</span> left of $2,000.00 was due Nov 1; not matched yet");
    });

    it("links within the page when Days passes its own anchor", function () {
      const html = generateCashTiles(cashStatus({ needsReviewHref: "#needs-review" }));

      expect(html).to.include('href="#needs-review"');
    });

    it("shows no overdue list when nothing is past due", function () {
      const html = generateCashTiles(cashStatus({ rows: { churn: [], plan: { income: [], expense: [], projectionIncome: [], projectionExpense: [] } } }));

      expect(html).not.to.include('data-testid="overdue-plan-items"');
    });

    it("the breakdown row says it was due and is not matched yet", function () {
      const html = renderCashBreakdown({
        cell: "projected-eom",
        title: "Projected EOM",
        month: MONTH,
        total: 1000,
        planned: true,
        groups: [{ heading: "Planned out", lines: [{ kind: "plan", plan: overdueRow }], empty: "" }],
        basis: "",
      });

      expect(html).to.include('data-overdue="true"');
      expect(html).to.include("was due Nov 1 · not matched yet");
    });
  });

  describe("matching a charge from another category clears it", function () {
    this.timeout(30000);
    let dbManager;
    let container;

    before(async function () {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("overdue-plan-items"));
      await dbManager.waitUntilReady();
      container = ServiceContainer.forDatabase(dbManager);
      await container.get("accountService").createAccount("Overdue Checking", "cash");
      await container.get("transactionService").importTransactions(
        [
          "date,description,amount,account,category,balance",
          "2026-10-01,Oakwood rent,-2000.00,Overdue Checking,Rent,8000.00",
          "2026-11-01,Oakwood Property Mgmt,-2000.00,Overdue Checking,Uncategorized,6000.00",
        ].join("\n"),
      );
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type) VALUES ('Rent', -2000, 'monthly', 'cash')",
      );
    });

    after(async function () {
      await dbManager.close();
    });

    const idOf = async (sql, params = []) => Number((await dbManager.allAsync(sql, params))[0].id);

    async function cashPosition() {
      const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(MONTH, ["cash"]);
      return container.get("daysPageService").getCashPosition(MONTH, ["cash"], reconciliation);
    }

    it("reads each item's past charges once for the whole Days page", async function () {
      const spy = sinon.spy(container.get("matchingService"), "getPastCharges");
      try {
        await container.get("daysPageService").getPageData(MONTH, ["cash"]);
        expect(spy.callCount).to.equal(1);
      } finally {
        spy.restore();
      }
    });

    it("is overdue before the match and gone from still-to-come after it", async function () {
      const forecastId = await idOf("SELECT id FROM forecasts WHERE category = 'Rent'");
      const october = await idOf("SELECT id FROM transactions WHERE date = '2026-10-01'");
      const november = await idOf("SELECT id FROM transactions WHERE date = '2026-11-01'");
      await container.get("reconciliationService").createMatch(forecastId, october, undefined, false, "2026-10");

      const before = await cashPosition();
      const [overdue] = before.rows.plan.projectionExpense.filter((row) => row.overdue);
      expect(overdue).to.include({ label: "Rent", amount: -2000, date: "2026-11-01" });

      await container.get("reconciliationService").createMatch(forecastId, november, undefined, false, MONTH);

      const after = await cashPosition();
      expect(after.rows.plan.projectionExpense.filter((row) => row.label === "Rent")).to.deep.equal([]);
      expect(after.cashForecastData.projectionExpenseTotal - before.cashForecastData.projectionExpenseTotal).to.equal(2000);
    });
  });
});
