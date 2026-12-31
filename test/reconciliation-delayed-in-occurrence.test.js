/**
 * A recurring forecast delayed into a month is its own occurrence there (#447):
 * identified by (forecast_id, occurrence month), planned in the to-month and
 * matched in its own slot beside the month's own occurrence.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const JAN = "2025-01";
const FEB = "2025-02";

describe("Reconciliation - recurring forecast delayed into a month (#447)", () => {
  let dbManager;
  let services;
  let reconciliation;
  let forecastService;

  const insertForecast = (id, amount, frequency = "monthly", accountType = "cash") =>
    dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month, forecast_type, account_type)
       VALUES (${id}, 'Restaurants', ${amount}, '${frequency}', '${JAN}', 'transaction', '${accountType}')`,
    );

  const insertTransaction = (id, date, amount) =>
    dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed)
       VALUES (${id}, '${date}', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bistro ${id}', ${amount}, 'Restaurants', 0)`,
    );

  const rowsFor = (result, id) =>
    result.forecast_items.filter((f) => f.forecast_id === id);

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("delayed-in-occurrence"),
    );
    services = createTestServices(dbManager);
    ({ reconciliationService: reconciliation, forecastService } = services);
    await dbManager.waitUntilReady();

    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync("DELETE FROM categories WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO categories (id, name, parent_id) VALUES
      (3, 'Expenses', NULL),
      (4, 'Food', 3),
      (6, 'Restaurants', 4)
    `);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("plans the delayed-in occurrence beside the month's own occurrence", async () => {
    await insertForecast(1, -100);
    await forecastService.delayForecast(1, JAN, FEB);

    const result = await reconciliation.getMonthlyReconciliation(FEB);
    const rows = rowsFor(result, 1);

    expect(rows.map((r) => r.occurrence_month).sort()).to.deep.equal([JAN, FEB]);
    expect(rows.find((r) => r.occurrence_month === JAN).delayed_from).to.equal(JAN);
    expect(rows.find((r) => r.occurrence_month === FEB).delayed_from).to.equal(undefined);
    expect(result.summary.total_forecasted_expenses).to.equal(-200);
  });

  it("matches the delayed-in occurrence in its own slot", async () => {
    await insertForecast(1, -100);
    await forecastService.delayForecast(1, JAN, FEB);
    await insertTransaction(1, "2025-02-03", -100);
    await insertTransaction(2, "2025-02-20", -95);

    await reconciliation.createMatch(1, 1, undefined, false, FEB, false, JAN);
    let result = await reconciliation.getMonthlyReconciliation(FEB);
    let rows = rowsFor(result, 1);
    expect(rows.find((r) => r.occurrence_month === JAN).transaction_id).to.equal(1);
    expect(rows.find((r) => r.occurrence_month === FEB).is_matched).to.equal(false);

    await reconciliation.createMatch(1, 2, undefined, false, FEB, false, FEB);
    result = await reconciliation.getMonthlyReconciliation(FEB);
    rows = rowsFor(result, 1);
    expect(rows.find((r) => r.occurrence_month === JAN).transaction_id).to.equal(1);
    expect(rows.find((r) => r.occurrence_month === FEB).transaction_id).to.equal(2);
    expect(result.unmatched_forecasts.filter((f) => f.forecast_id === 1)).to.have.length(0);
  });

  it("a match without an occurrence month fills the month's own occurrence", async () => {
    await insertForecast(1, -100);
    await forecastService.delayForecast(1, JAN, FEB);
    await insertTransaction(1, "2025-02-03", -100);

    await reconciliation.createMatch(1, 1);
    const rows = rowsFor(await reconciliation.getMonthlyReconciliation(FEB), 1);

    expect(rows.find((r) => r.occurrence_month === FEB).transaction_id).to.equal(1);
    expect(rows.find((r) => r.occurrence_month === JAN).is_matched).to.equal(false);
  });

  it("drops the delayed-in occurrence when its from-month is cancelled", async () => {
    await insertForecast(1, -100);
    await forecastService.delayForecast(1, JAN, FEB);
    await dbManager.runAsync(
      `INSERT INTO forecast_cancellations (forecast_id, cancelled_month) VALUES (1, '${JAN}')`,
    );

    const rows = rowsFor(await reconciliation.getMonthlyReconciliation(FEB), 1);

    expect(rows.map((r) => r.occurrence_month)).to.deep.equal([FEB]);
  });

  it("filters the delayed-in occurrence by account type", async () => {
    await insertForecast(1, -100, "monthly", "credit");
    await forecastService.delayForecast(1, JAN, FEB);

    const result = await reconciliation.getMonthlyReconciliation(FEB, ["cash"]);

    expect(rowsFor(result, 1)).to.have.length(0);
  });

  it("Cash Status forecast and reconciliation Plan agree", async () => {
    await insertForecast(1, -100);
    await forecastService.delayForecast(1, JAN, FEB);

    const effective = await forecastService.getEffectiveMonthlyForecast(FEB, "cash");
    const { summary } = await reconciliation.getMonthlyReconciliation(FEB);

    expect(effective.expenses.total).to.equal(-200);
    expect(summary.total_forecasted_expenses).to.equal(effective.expenses.total);
  });

  it("cancelling the delay frees the transaction its delayed-in occurrence held", async () => {
    await insertForecast(1, -100);
    const { delay } = await forecastService.delayForecast(1, JAN, FEB);
    await insertTransaction(1, "2025-02-03", -100);
    await reconciliation.createMatch(1, 1, undefined, false, FEB, false, JAN);

    await forecastService.cancelDelay(delay.id);

    const result = await reconciliation.getMonthlyReconciliation(FEB);
    expect(result.transactions.find((t) => t.transaction_id === 1).is_matched).to.equal(false);
    expect(await services.reconciliationRepo.getMatchesByTransaction(1)).to.have.length(0);
  });

  it("cancelling the delay keeps the match of the month's own occurrence", async () => {
    await insertForecast(1, -100);
    const { delay } = await forecastService.delayForecast(1, JAN, FEB);
    await insertTransaction(1, "2025-02-03", -100);
    await reconciliation.createMatch(1, 1, undefined, false, FEB, false, FEB);

    await forecastService.cancelDelay(delay.id);

    expect(await services.reconciliationRepo.getMatchesByTransaction(1)).to.have.length(1);
  });

  describe("matched, then delayed", () => {
    beforeEach(async () => {
      await insertForecast(1, -100);
      await insertTransaction(1, "2025-01-10", -100);
      await reconciliation.createMatch(1, 1, undefined, false, JAN, false, JAN);
      await forecastService.delayForecast(1, JAN, FEB);
    });

    it("a match pins the occurrence: Plan and Cash Status keep it in the from-month", async () => {
      const { summary } = await reconciliation.getMonthlyReconciliation(JAN);
      const effective = await forecastService.getEffectiveMonthlyForecast(JAN, "cash");

      expect(summary.total_forecasted_expenses).to.equal(-100);
      expect(effective.expenses.total).to.equal(-100);
    });

    it("the pinned occurrence does not also appear in the to-month", async () => {
      const result = await reconciliation.getMonthlyReconciliation(FEB);
      const effective = await forecastService.getEffectiveMonthlyForecast(FEB, "cash");

      expect(rowsFor(result, 1).map((r) => r.occurrence_month)).to.deep.equal([FEB]);
      expect(result.summary.total_forecasted_expenses).to.equal(-100);
      expect(effective.expenses.total).to.equal(-100);
    });

    it("unmatching releases the delay to the to-month", async () => {
      const [match] = await services.reconciliationRepo.getMatchesByMonth(JAN);
      await reconciliation.removeMatch(match.id);

      const jan = await forecastService.getEffectiveMonthlyForecast(JAN, "cash");
      const feb = await forecastService.getEffectiveMonthlyForecast(FEB, "cash");

      expect(jan.expenses.total).to.equal(0);
      expect(feb.expenses.total).to.equal(-200);
    });
  });

  describe("cancelling a delayed-in occurrence that is matched in the to-month (#1136)", () => {
    beforeEach(async () => {
      await insertForecast(1, -100);
      await insertTransaction(10, "2025-02-10", -100);
      await dbManager.runAsync(
        `INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (1, '${JAN}', '${FEB}')`,
      );
      await dbManager.runAsync(
        `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month)
         VALUES (1, 10, 'manual', '${FEB}', '${JAN}')`,
      );
      await dbManager.runAsync(
        `INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent) VALUES (1, '${JAN}', 0)`,
      );
    });

    it("the match pins it: it stays in the to-month plan beside its match", async () => {
      const delayedIn = await forecastService.getDelayedInOccurrences(FEB);
      const result = await reconciliation.getMonthlyReconciliation(FEB);

      expect(delayedIn).to.have.length(1);
      expect(rowsFor(result, 1).filter((r) => r.occurrence_month === JAN)).to.have.length(1);
    });

    it("an unmatched cancelled delayed-in occurrence still leaves the plan", async () => {
      await dbManager.runAsync("DELETE FROM reconciliation_matches");

      expect(await forecastService.getDelayedInOccurrences(FEB)).to.have.length(0);
    });
  });
});
