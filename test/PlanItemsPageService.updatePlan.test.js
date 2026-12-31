// Update plan (#2464) on the sample household: Groceries' months behind its $620 line, read with Month's drift rule (#2430).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("PlanItemsPageService.updatePlan (#2464)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let service;
  let lineOf;
  let trends;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("plan-items-update-plan"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    const services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    service = services.get("planItemsPageService");
    trends = services.get("monthTrendsService");
    const items = await services.get("forecastService").getUnlinkedForecasts();
    lineOf = (category) => items.find((item) => item.category === category);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("shows Groceries' months over plan and this month so far, the average and the highest, from next month", async () => {
    const data = await service.updatePlan(lineOf("Groceries").id, {});
    expect(data.plan).to.equal(620);
    expect(data.bars.map((bar) => bar.month)).to.deep.equal(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(data.bars.at(-1).soFar).to.equal(true);
    expect(data.choices.map((c) => [c.key, c.amount])).to.deep.equal([
      ["average", -707],
      ["highest", -723],
    ]);
    expect(data.from).to.equal("2027-01");
    expect(data.drift).to.include({ direction: "over", monthsRunning: 3 });
  });

  it("reads a line on plan without months, leading with Needs review's charge from its month", async () => {
    const data = await service.updatePlan(lineOf("Utilities").id, { from: "2026-12", charge: -168.31 });
    expect(data.bars).to.deep.equal([]);
    expect(data.choices).to.deep.equal([{ key: "charge", amount: -168.31, months: [] }]);
    expect(data.from).to.equal("2026-12");
  });

  it("refuses a line that isn't there", async () => {
    let error;
    try {
      await service.updatePlan(999999, {});
    } catch (err) {
      error = err;
    }
    expect(error && error.name).to.equal("NotFoundError");
  });

  it("reads every account, whatever account types Trends counts (#2698)", async () => {
    const before = await service.updatePlan(lineOf("Groceries").id, {});
    await trends.setAccountTypes(["cash"]);
    try {
      const after = await service.updatePlan(lineOf("Groceries").id, {});
      expect(after.bars).to.deep.equal(before.bars);
      expect(after.drift).to.deep.equal(before.drift);
    } finally {
      await trends.setAccountTypes(["cash", "credit"]);
    }
  });
});
