// What-if's ⋯ menu (#2466): Delete keeps a snapshot so Undo brings the what-if and its lines back; Duplicate copies every line field.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("ScenarioService remove, restore and duplicate (#2466)", function () {
  this.timeout(15000);
  let db;
  let scenarios;
  let carId;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-remove"));
    await db.waitUntilReady();
    scenarios = ServiceContainer.forDatabase(db).get("scenarioService");
  });

  beforeEach(async () => {
    carId = (
      await scenarios.createScenarioWithItems({ name: "A car", is_active: false, start_month: "2027-03", end_month: "2032-12" }, [
        { category: "Automotive", amount: -4000, frequency: "once", target_month: "2027-03", title: "Down payment" },
        { category: "Loans", amount: -385, frequency: "monthly", target_month: "2027-03", end_month: "2032-02", title: "Car loan" },
      ])
    ).id;
    await db.runAsync("UPDATE forecasts SET account_type = 'credit', forecast_type = 'category' WHERE scenario_id = ? AND title = 'Car loan'", [carId]);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("removes a what-if and its lines, then restores both with their ids and fields", async () => {
    const before = await scenarios.getScenarioWithItems(carId);

    await scenarios.removeScenario(carId);
    expect(await scenarios.getScenarioWithItems(carId)).to.equal(null);
    expect(await db.allAsync("SELECT id FROM forecasts WHERE scenario_id = ?", [carId])).to.have.length(0);

    await scenarios.restoreScenario(carId);
    const after = await scenarios.getScenarioWithItems(carId);
    expect(after.scenario).to.deep.equal(before.scenario);
    expect(after.items).to.deep.equal(before.items);
  });

  it("refuses a second restore", async () => {
    await scenarios.removeScenario(carId);
    await scenarios.restoreScenario(carId);
    let error;
    try {
      await scenarios.restoreScenario(carId);
    } catch (err) {
      error = err;
    }
    expect(error && error.name).to.equal("ConflictError");
  });

  it("duplicates a what-if as Trying, every line field kept", async () => {
    await db.runAsync("UPDATE scenarios SET is_active = 1 WHERE id = ?", [carId]);
    const copy = await scenarios.duplicateScenario(carId);
    const original = await scenarios.getScenarioWithItems(carId);
    const copied = await scenarios.getScenarioWithItems(copy.id);

    expect(copied.scenario).to.include({ name: "A car (copy)", start_month: "2027-03", end_month: "2032-12" });
    expect(Boolean(copied.scenario.is_active)).to.equal(false);
    const fields = ({ category, amount, frequency, forecast_type, account_type, target_month, end_month, interval_months, notes, title }) => ({
      category,
      amount,
      frequency,
      forecast_type,
      account_type,
      target_month,
      end_month,
      interval_months,
      notes,
      title,
    });
    expect(copied.items.map(fields)).to.deep.equal(original.items.map(fields));
  });
});
