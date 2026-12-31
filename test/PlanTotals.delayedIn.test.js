/**
 * One month, one plan: Days, reconciliation and plan vs actual agree on a
 * forecast delayed into the month and one delayed out (#1047, follow-up of #447).
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const MONTH = "2026-04";

describe("Plan totals agree for a month with a delayed-in forecast (#1047)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("plan-totals-delayed-in"),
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

  before(async () => {
    const rent = await monthly("Rent", -1000);
    await monthly("Gym", -50);
    const phone = await monthly("Phone", -200);
    await services.forecastService.delayForecast(rent.id, "2026-03", MONTH);
    await services.forecastService.delayForecast(phone.id, MONTH, "2026-05");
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

    expect(days.expenses.total).to.equal(-2050);
    expect(reconciliation.summary.total_forecasted_expenses).to.equal(-2050);
    expect(planVsActual.spending.planned).to.equal(2050);
  });

  it("marks the delayed-in occurrence with the month it came from (#1061)", async () => {
    const plan = await services.forecastService.getEffectiveMonthlyForecast(MONTH, "cash");
    const rent = plan.expenses.items.filter((item) => item.category === "Rent");

    expect(rent.map((item) => item.delayed_from)).to.deep.equal([undefined, "2026-03"]);
  });
});
