// Month's months side by side on the sample household, and its Update plan / Add to plan (#2432).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

const THIS_MONTH = "2026-12";

async function sampleServices(name) {
  const db = DatabaseManager.getTestInstance(getTestDatabasePath(name));
  await db.waitUntilReady();
  await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
  const services = ServiceContainer.forDatabase(db);
  services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => THIS_MONTH });
  return { db, services };
}

async function closeDb(db) {
  await db.close();
  DatabaseManager.clearTestInstance(db.getDatabasePath());
  fs.rmSync(db.getDatabasePath(), { force: true });
}

describe("MonthTrendsService: months side by side (#2432)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let trends;
  let services;

  before(async () => {
    ({ db, services } = await sampleServices("month-trends-categories"));
    trends = await services.get("monthTrendsService").getTrends(12);
  });

  after(() => closeDb(db));

  const rowOf = (category) => trends.categories.find((row) => row.category === category);

  it("has a row per Needs and Wants category, Needs before Wants, and none for Savings or income", () => {
    const buckets = trends.categories.map((row) => row.bucket);
    expect(new Set(buckets)).to.deep.equal(new Set(["Needs", "Wants"]));
    expect(buckets.lastIndexOf("Needs")).to.be.below(buckets.indexOf("Wants"));
    expect(trends.categories.map((row) => row.category)).to.include.members(["Groceries", "Home Mortgage", "Restaurants", "Clothing/Shoes"]);
  });

  it("gives each row every month of the range, this month so far and no actual ahead", () => {
    const groceries = rowOf("Groceries");
    expect(groceries.months.map((m) => m.month)).to.deep.equal(trends.months.map((m) => m.month));
    expect(groceries.months.find((m) => m.month === "2026-09")).to.deep.equal({ month: "2026-09", actual: 708.11, plan: 620 });
    expect(groceries.months.find((m) => m.month === THIS_MONTH).actual).to.be.above(0);
    expect(groceries.months.find((m) => m.month === "2027-03")).to.deep.equal({ month: "2027-03", actual: null, plan: 620 });
  });

  it("offers Update plan on Groceries and Restaurants, Add to plan on Clothing/Shoes, nothing on Fuel", () => {
    expect(rowOf("Groceries").action).to.equal("update");
    expect(rowOf("Restaurants").action).to.equal("update");
    expect(rowOf("Clothing/Shoes").action).to.equal("add");
    expect(rowOf("Gasoline/Fuel").action).to.equal(null);
  });

  it("names the plan line Update plan opens on Plan items (#2464), and none on Add to plan", async () => {
    const lines = await services.get("forecastService").getUnlinkedForecasts();
    const groceries = lines.find((item) => item.category === "Groceries");
    expect(rowOf("Groceries").planLineId).to.equal(groceries.id);
    expect(rowOf("Clothing/Shoes")).to.not.have.property("planLineId");
  });

  it("calls the mortgage steady", () => {
    expect(rowOf("Home Mortgage").steady).to.equal(true);
  });
});

describe("MonthTrendsService.applyPlanLine (#2432)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;

  beforeEach(async () => {
    ({ db, services } = await sampleServices(`month-trends-plan-line-${Date.now()}`));
  });

  afterEach(() => closeDb(db));

  const planItemsIn = async (category) =>
    (await services.get("forecastService").getUnlinkedForecasts()).filter((item) => item.category === category);

  it("moves Groceries' monthly plan line to its average, and the drift is gone", async () => {
    const result = await services.get("monthTrendsService").applyPlanLine("Groceries");
    expect(result).to.deep.include({ category: "Groceries", action: "update" });
    expect(result.amount).to.be.closeTo(707, 1);
    const [groceries] = await planItemsIn("Groceries");
    expect(groceries.amount).to.be.closeTo(-707, 1);
    const trends = await services.get("monthTrendsService").getTrends(12);
    expect(trends.drift.map((d) => d.category)).to.not.include("Groceries");
  });

  it("adds Clothing/Shoes to the plan at its average a month from this month", async () => {
    const result = await services.get("monthTrendsService").applyPlanLine("Clothing/Shoes");
    expect(result).to.deep.include({ category: "Clothing/Shoes", action: "add" });
    const items = await planItemsIn("Clothing/Shoes");
    expect(items).to.have.length(1);
    expect(items[0]).to.deep.include({ frequency: "monthly", target_month: THIS_MONTH, forecast_type: "category" });
    expect(items[0].amount).to.be.closeTo(-110, 1);
  });

  it("refuses a category that isn't off its plan line", async () => {
    let error;
    try {
      await services.get("monthTrendsService").applyPlanLine("Gasoline/Fuel");
    } catch (caught) {
      error = caught;
    }
    expect(error).to.have.property("name", "ValidationError");
    expect(error.message).to.equal("Gasoline/Fuel isn't off its plan line, so there's nothing to change.");
  });

  it("puts Groceries' plan line back to its amount before Update plan (#2493)", async () => {
    const [before] = await planItemsIn("Groceries");
    const result = await services.get("monthTrendsService").applyPlanLine("Groceries");
    expect(result).to.deep.include({ itemId: before.id, previousAmount: before.amount });
    await services.get("monthTrendsService").undoPlanLine(result.itemId, result.previousAmount);
    const [after] = await planItemsIn("Groceries");
    expect(after.amount).to.equal(before.amount);
  });

  it("leaves a line read by its words to them, through Update plan and its Undo (#2731)", async () => {
    const [before] = await planItemsIn("Groceries");
    const result = await services.get("monthTrendsService").applyPlanLine("Groceries");
    const [updated] = await planItemsIn("Groceries");
    await services.get("monthTrendsService").undoPlanLine(result.itemId, result.previousAmount);
    const [after] = await planItemsIn("Groceries");

    expect([before.card_chosen, updated.card_chosen, after.card_chosen]).to.deep.equal([0, 0, 0]);
  });

  it("removes the line Add to plan added (#2493)", async () => {
    const result = await services.get("monthTrendsService").applyPlanLine("Clothing/Shoes");
    expect(result.previousAmount).to.equal(null);
    await services.get("monthTrendsService").undoPlanLine(result.itemId, null);
    expect(await planItemsIn("Clothing/Shoes")).to.have.length(0);
  });

  it("refuses an Undo whose plan line is gone (#2493)", async () => {
    let error;
    try {
      await services.get("monthTrendsService").undoPlanLine(999999, null);
    } catch (caught) {
      error = caught;
    }
    expect(error).to.have.property("name", "ValidationError");
  });
});
