// #1015: big and irregular plan items in the months ahead, for Month › Charges and Home.
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { COMING_UP_HORIZON_MONTHS } = require("../dist/services/comingUp");

describe("ForecastService.getComingUp (#1015)", () => {
  let dbManager;
  let forecastService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-coming-up"));
    ({ forecastService } = createTestServices(dbManager));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM forecast_delays");
    await dbManager.runAsync("DELETE FROM forecast_cancellations");
    await dbManager.runAsync("UPDATE scenarios SET is_active = 0");
    for (const f of await forecastService.getAllForecastItems()) {
      await forecastService.deleteForecastItem(f.id);
    }
  });

  const plan = (category, amount, frequency, targetMonth, notes) =>
    forecastService.createForecastItem({ category, amount, frequency, notes, target_month: targetMonth, forecast_type: "transaction", account_type: "cash" });

  const seedRent = () => plan("Rent", -2000, "monthly", "2026-01");

  it("returns yearly, quarterly and one-time items in the horizon, largest first", async () => {
    await seedRent();
    await plan("Taxes", -3200, "yearly", "2025-12", "Property tax");
    await plan("Insurance", -900, "quarterly", "2026-11");
    await plan("Travel", -1500, "once", "2027-02");

    const items = await forecastService.getComingUp("2026-11");

    expect(items.map((i) => [i.month, i.label, i.amount, i.frequency])).to.deep.equal([
      ["2026-12", "Property tax", 3200, "yearly"],
      ["2027-02", "Travel", 1500, "once"],
      ["2026-11", "Insurance", 900, "quarterly"],
      ["2027-02", "Insurance", 900, "quarterly"],
    ]);
  });

  it("excludes monthly items and items past the horizon", async () => {
    await seedRent();
    await plan("Travel", -1500, "once", "2027-05");

    const items = await forecastService.getComingUp("2026-11");

    expect(COMING_UP_HORIZON_MONTHS).to.equal(6);
    expect(items).to.deep.equal([]);
  });

  it("leaves out items too small to plan around next to the monthly plan", async () => {
    await seedRent();
    await plan("Subscriptions", -50, "yearly", "2026-12", "Domain name");

    expect(await forecastService.getComingUp("2026-11")).to.deep.equal([]);
  });

  it("shows a delayed occurrence in its to-month", async () => {
    await seedRent();
    const tax = await plan("Taxes", -3200, "yearly", "2026-12", "Property tax");
    await forecastService.delayForecast(tax.id, "2026-12", "2027-01");

    const items = await forecastService.getComingUp("2026-11");

    expect(items.map((i) => [i.month, i.label, i.delayedFrom])).to.deep.equal([
      ["2027-01", "Property tax", "2026-12"],
    ]);
  });

  it("excludes a cancelled occurrence", async () => {
    await seedRent();
    const tax = await plan("Taxes", -3200, "yearly", "2026-12", "Property tax");
    await forecastService.cancelForecast(tax.id, "2026-12", false);

    expect(await forecastService.getComingUp("2026-11")).to.deep.equal([]);
  });

  it("leaves out income", async () => {
    await seedRent();
    await dbManager.runAsync(
      "INSERT INTO categories (name) SELECT 'Income' WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Income' AND parent_id IS NULL)",
    );
    const income = await dbManager.getAsync("SELECT id FROM categories WHERE name = 'Income' AND parent_id IS NULL");
    await dbManager.runAsync(
      "INSERT INTO categories (name, parent_id) SELECT 'Bonus', ? WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Bonus')",
      [income.id],
    );
    await plan("Bonus", 5000, "yearly", "2026-12");

    const items = await forecastService.getComingUp("2026-11");

    expect(items.map((i) => i.category)).not.to.include("Bonus");
  });
});
