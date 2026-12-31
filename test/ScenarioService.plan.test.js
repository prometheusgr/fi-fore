// What-if's Add to plan from a month, Add both and Take out of the plan, each with one Undo (#2467).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { planWindow } = require("../dist/models/Scenario");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const THIS_MONTH = "2026-12";

async function refusal(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe("ScenarioService plan changes (#2467)", function () {
  this.timeout(15000);
  let db;
  let services;
  let scenarios;
  let carId;
  let childId;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("scenario-plan"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    scenarios = services.get("scenarioService");
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM forecasts");
    await db.runAsync("DELETE FROM scenarios");
    carId = (
      await scenarios.createScenarioWithItems({ name: "A car", is_active: false, start_month: "2027-03", end_month: "2032-12" }, [
        { category: "Automotive", amount: -385, frequency: "monthly", target_month: "2027-03", title: "Car loan" },
      ])
    ).id;
    childId = (
      await scenarios.createScenarioWithItems({ name: "A child", is_active: false, start_month: "2027-07" }, [
        { category: "Childcare", amount: -1100, frequency: "monthly", target_month: "2027-07", title: "Daycare" },
      ])
    ).id;
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  async function planTitles(month) {
    const forecast = await services.get("forecastService").getMonthlyForecast(month);
    return forecast.expenses.items.map((item) => item.title);
  }

  async function homePlanCategories(month) {
    const rows = await services.get("budgetRuleRepository")["loadApplicablePlanRows"](month);
    return rows.map((row) => row.category);
  }

  describe("planWindow", () => {
    it("is the what-if's own months when it counts from its start", () => {
      expect(planWindow({ start_month: "2027-03", end_month: "2032-12", plan_from: null, plan_until: null })).to.deep.equal({ start: "2027-03", end: "2032-12" });
    });

    it("starts at the later of its start and the month it was added from, and ends at the earlier end", () => {
      expect(planWindow({ start_month: "2027-03", end_month: "2032-12", plan_from: "2027-06", plan_until: "2028-01" })).to.deep.equal({ start: "2027-06", end: "2028-01" });
      expect(planWindow({ start_month: "2027-03", end_month: null, plan_from: "2027-01", plan_until: null })).to.deep.equal({ start: "2027-03", end: null });
      expect(planWindow({ start_month: "2027-03", end_month: "2027-10", plan_from: null, plan_until: "2028-01" })).to.deep.equal({ start: "2027-03", end: "2027-10" });
    });
  });

  it("adds a what-if from a chosen month: months before it stay as they were on Days, Month and Home", async () => {
    await scenarios.addToPlan([carId], "2027-06", THIS_MONTH);

    const car = await scenarios.getScenarioById(carId);
    expect(Boolean(car.is_active)).to.equal(true);
    expect(car.plan_from).to.equal("2027-06");
    expect(await planTitles("2027-05")).to.not.include("Car loan");
    expect(await planTitles("2027-06")).to.include("Car loan");
    expect(await homePlanCategories("2027-05")).to.not.include("Automotive");
    expect(await homePlanCategories("2027-06")).to.include("Automotive");
  });

  it("counts a what-if added from before its start from its own first month", async () => {
    await scenarios.addToPlan([carId], THIS_MONTH, THIS_MONTH);
    expect(await planTitles("2027-02")).to.not.include("Car loan");
    expect(await planTitles("2027-03")).to.include("Car loan");
  });

  it("refuses a month before this one, so the months behind stay as they were", async () => {
    const error = await refusal(scenarios.addToPlan([carId], "2026-11", THIS_MONTH));
    expect(error && error.name).to.equal("ValidationError");
    expect(Boolean((await scenarios.getScenarioById(carId)).is_active)).to.equal(false);
  });

  it("refuses a what-if already in the plan", async () => {
    await scenarios.addToPlan([carId], "2027-06", THIS_MONTH);
    const error = await refusal(scenarios.addToPlan([carId, childId], "2027-06", THIS_MONTH));
    expect(error && error.name).to.equal("ConflictError");
    expect(Boolean((await scenarios.getScenarioById(childId)).is_active), "nothing of a refused add is kept").to.equal(false);
  });

  it("refuses a month after the what-if has ended", async () => {
    const error = await refusal(scenarios.addToPlan([carId], "2033-01", THIS_MONTH));
    expect(error && error.name).to.equal("ValidationError");
  });

  it("adds both in one step, and one Undo takes both back to Trying", async () => {
    const change = await scenarios.addToPlan([carId, childId], "2027-05", THIS_MONTH);
    expect(await planTitles("2027-08")).to.include.members(["Car loan", "Daycare"]);

    await scenarios.undoPlanChange(change);
    for (const id of [carId, childId]) {
      const whatIf = await scenarios.getScenarioById(id);
      expect(Boolean(whatIf.is_active)).to.equal(false);
      expect(whatIf.plan_from).to.equal(null);
    }
    expect(await planTitles("2027-08")).to.not.include.members(["Car loan", "Daycare"]);
  });

  it("takes a what-if out of the plan from a month: the months before keep it", async () => {
    await scenarios.addToPlan([carId], "2027-03", THIS_MONTH);
    const change = await scenarios.takeOutOfPlan(carId, "2028-01", THIS_MONTH);

    expect((await scenarios.getScenarioById(carId)).plan_until).to.equal("2027-12");
    expect(await planTitles("2027-12")).to.include("Car loan");
    expect(await planTitles("2028-01")).to.not.include("Car loan");
    expect(await homePlanCategories("2028-01")).to.not.include("Automotive");

    await scenarios.undoPlanChange(change);
    expect((await scenarios.getScenarioById(carId)).plan_until).to.equal(null);
    expect(await planTitles("2028-01")).to.include("Car loan");
  });

  it("takes a what-if out from its first month in the plan: it is Trying again", async () => {
    await scenarios.addToPlan([carId], "2027-06", THIS_MONTH);
    await scenarios.takeOutOfPlan(carId, "2027-06", THIS_MONTH);
    const car = await scenarios.getScenarioById(carId);
    expect(Boolean(car.is_active)).to.equal(false);
    expect(car.plan_from).to.equal(null);
    expect(car.plan_until).to.equal(null);
  });

  it("refuses to take out a what-if that isn't in the plan, or from a month before this one", async () => {
    expect((await refusal(scenarios.takeOutOfPlan(carId, "2027-06", THIS_MONTH)))?.name).to.equal("ConflictError");
    await scenarios.addToPlan([carId], "2027-03", THIS_MONTH);
    expect((await refusal(scenarios.takeOutOfPlan(carId, "2026-10", THIS_MONTH)))?.name).to.equal("ValidationError");
  });

  it("refuses an Undo for a what-if that is gone", async () => {
    const change = await scenarios.addToPlan([carId], "2027-06", THIS_MONTH);
    await scenarios.deleteScenario(carId);
    expect((await refusal(scenarios.undoPlanChange(change)))?.name).to.equal("NotFoundError");
  });
});
