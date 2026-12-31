// A match pins a cancelled occurrence like a delayed one: Days, reconciliation and plan vs actual agree (#1062).
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2026-04";
const NEXT_MONTH = "2026-05";

describe("Plan totals agree for a matched-then-cancelled forecast (#1062)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("plan-totals-matched-cancelled"),
    );
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  const monthly = (category, amount) =>
    services.forecastService.createForecastItem(
      { category, amount, frequency: "monthly", target_month: "2026-01", forecast_type: "transaction", account_type: "cash" },
    );

  const matchThenCancel = async (forecast, transactionId, isPermanent) => {
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed)
       VALUES (${transactionId}, '${MONTH}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), '${forecast.category}', ${forecast.amount}, '${forecast.category}', 0)`,
    );
    await services.reconciliationService.createMatch(forecast.id, transactionId);
    await services.forecastService.cancelForecast(forecast.id, MONTH, isPermanent);
  };

  before(async () => {
    const rent = await monthly("Rent", -1000);
    await monthly("Gym", -50);
    const phone = await monthly("Phone", -200);
    const insurance = await monthly("Insurance", -30);
    await matchThenCancel(rent, 1, false);
    await matchThenCancel(phone, 2, true);
    await services.forecastService.cancelForecast(insurance.id, MONTH, false);
  });

  it("Days, reconciliation and plan vs actual show the same plan", async () => {
    const { forecastService, reconciliationService, monthlySummaryService } =
      services;
    const days = await forecastService.getEffectiveMonthlyForecast(MONTH, "cash");
    const raw = await forecastService.getMonthlyForecast(MONTH);
    const reconciliation = await reconciliationService.getMonthlyReconciliation(
      MONTH,
      undefined,
      raw,
    );
    const categories = await reconciliationService.getCategoryReconciliation(
      MONTH,
      undefined,
      reconciliation,
    );
    const planVsActual = await monthlySummaryService.getPlanVsActual(
      MONTH,
      reconciliation,
      categories,
    );

    expect(days.expenses.total).to.equal(-1250);
    expect(reconciliation.summary.total_forecasted_expenses).to.equal(-1250);
    expect(planVsActual.spending.planned).to.equal(1250);
  });

  it("the match pins only its own month: a permanent cancellation still ends later months", async () => {
    const days = await services.forecastService.getEffectiveMonthlyForecast(
      NEXT_MONTH,
      "cash",
    );

    expect(days.expenses.items.map((item) => item.category).sort()).to.deep.equal([
      "Gym",
      "Insurance",
      "Rent",
    ]);
  });
});
