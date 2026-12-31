// #2581: Month › Wants, Where it goes, on the sample household, December 14 2026.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("MonthTrendsService: Wants, Where it goes (#2581)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let trends;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-trends-wants"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    trends = await services.get("monthTrendsService").getTrends(12);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("reads the last full month against the range's full months", () => {
    expect(trends.wants.month).to.equal("2026-11");
    expect(trends.wants.months).to.deep.equal(["2026-09", "2026-10", "2026-11"]);
  });

  it("adds up to the month's Wants in the split", () => {
    const november = trends.months.find((m) => m.month === "2026-11");
    const wants = november.split.actual.find((s) => s.bucket === "Wants").amount;
    expect(trends.wants.total).to.be.closeTo(wants, 0.01);
    const shares = trends.wants.categories.reduce((sum, c) => sum + c.share, 0);
    expect(shares).to.be.closeTo(100, 0.01);
  });

  const leaf = (name) => trends.wants.categories.flatMap((c) => (c.children.length ? c.children : [c])).find((c) => c.category === name);

  it("groups Wants under their parent category: Restaurants under Food, Hobbies and Media under Entertainment (#2697)", () => {
    const food = trends.wants.categories.find((c) => c.category === "Food");
    expect(food.children.map((c) => c.category)).to.deep.equal(["Restaurants"]);
    expect(food.amount).to.equal(food.children[0].amount);
    const entertainment = trends.wants.categories.find((c) => c.category === "Entertainment");
    expect(entertainment.children.map((c) => c.category).sort()).to.deep.equal(["Hobbies", "Media"]);
    expect(entertainment.amount).to.be.closeTo(entertainment.children.reduce((sum, c) => sum + c.amount, 0), 0.01);
  });

  it("lists Restaurants from Corner Bistro and Taco Window, each from the month's charges", () => {
    const first = leaf("Restaurants");
    expect(first.merchants.map((m) => m.name).sort()).to.deep.equal(["Corner Bistro", "Taco Window"]);
    const merchants = first.merchants.reduce((sum, m) => sum + m.amount, 0);
    expect(merchants).to.be.closeTo(first.amount, 0.01);
  });

  it("averages each category over the full months, as Months side by side does", () => {
    const row = trends.categories.find((c) => c.category === "Restaurants");
    const full = row.months.filter((m) => ["2026-09", "2026-10", "2026-11"].includes(m.month)).map((m) => m.actual);
    const restaurants = leaf("Restaurants");
    expect(restaurants.average).to.be.closeTo(full.reduce((a, b) => a + b, 0) / 3, 0.01);
    expect(restaurants.change).to.be.closeTo(restaurants.amount - restaurants.average, 0.01);
  });

  it("follows the range: 6 months reads the full months the 6-month window holds", async () => {
    const six = await services.get("monthTrendsService").getTrends(6);
    expect(six.wants.month).to.equal("2026-11");
    expect(six.wants.months).to.deep.equal(["2026-10", "2026-11"]);
  });
});
