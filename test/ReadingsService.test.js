const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("ReadingsService", () => {
  pinTimezone("America/New_York");
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("readings-service"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 10, 20, 9)), "2026-11-20");
    services = ServiceContainer.forDatabase(db);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("reads the same figures the Mix view shows for the month", async () => {
    const readings = await services.get("readingsService").monthReadings("2026-10");
    const mix = await services.get("budgetRuleService").getMonthMix("2026-10", undefined, [], { breakdowns: true });
    expect(readings.length).to.be.greaterThan(0);
    for (const reading of readings) {
      const ratio = mix.actual.ratios.find((r) => r.categoryName === reading.subject);
      expect(reading.measure, reading.subject).to.equal(Math.round(ratio.actualPercentage));
      expect(reading.standard, reading.subject).to.equal(Math.round(ratio.targetPercentage));
      expect(reading.parts.reduce((s, p) => s + p.share, 0), reading.subject).to.equal(100);
    }
  });

  it("reads the plan on the forecast horizon, from the Mix view's plan figures", async () => {
    const readings = await services.get("readingsService").monthReadings("2027-01", "forecast");
    const mix = await services.get("budgetRuleService").getMonthMix("2027-01", undefined, [], { breakdowns: true });
    const needs = readings.find((r) => r.subject === "Needs");
    const planNeeds = mix.plan.ratios.find((r) => r.categoryName === "Needs");
    expect(needs.measure).to.equal(Math.round(planNeeds.actualPercentage));
    expect(needs.gap).to.be.greaterThan(0);
    expect(needs.horizon).to.deep.equal({ kind: "forecast", month: "2027-01" });
    expect(needs.parts[0].category).to.equal("Taxes");
  });

  it("counts a streak across the months before", async () => {
    const [first] = await services.get("readingsService").monthReadings("2026-10");
    expect(first.streak).to.be.within(1, 3);
    expect(await services.get("readingsService").monthReadings("2026-10")).to.deep.equal(
      await services.get("readingsService").monthReadings("2026-10"),
    );
  });

  it("has no reading for a month with no data", async () => {
    expect(await services.get("readingsService").monthReadings("2020-01")).to.deep.equal([]);
  });

  describe("monthLine", () => {
    it("is the largest of the month's readings, on the actual horizon for a past month", async () => {
      const service = services.get("readingsService");
      const line = await service.monthLine("2026-10");
      const all = await service.monthReadings("2026-10");
      const largest = Math.max(...all.map((r) => Math.abs(r.gap)));
      expect(line.reading.horizon).to.deep.equal({ kind: "actual", month: "2026-10" });
      expect(Math.abs(line.reading.gap)).to.equal(largest);
    });

    it("reads the plan for a future month", async () => {
      const line = await services.get("readingsService").monthLine("2027-01");
      expect(line.reading.horizon).to.deep.equal({ kind: "forecast", month: "2027-01" });
    });

    it("has no line for a month with no data", async () => {
      expect(await services.get("readingsService").monthLine("2020-01")).to.equal(null);
    });
  });
});

describe("ReadingsService.monthLine, every bucket on its standard", () => {
  const { ReadingsService } = require("../dist/services/ReadingsService");
  const ratio = (categoryName) => ({ categoryName, targetPercentage: 50, actualPercentage: 51, variance: 1 });
  const onStandard = { period: "m", periodLabel: "Actual", ratios: ["Needs", "Wants", "Savings"].map(ratio), averageIncome: 1, monthsIncluded: 1 };
  const service = new ReadingsService({ getMonthMix: async (month) => ({ month, actual: onStandard, plan: onStandard }) });

  it("says so, counting the buckets", async () => {
    const line = await service.monthLine("2026-10");
    expect(line.reading).to.equal(null);
    expect(line.pieces.before).to.equal("All three buckets within the standard.");
    expect(line.horizon).to.deep.equal({ kind: "actual", month: "2026-10" });
  });

  it("uses a mix the caller already has instead of loading it again", async () => {
    const loads = [];
    const counting = new ReadingsService({ getMonthMix: async (month) => (loads.push(month), { month, actual: null, plan: null }) });
    const line = await counting.monthLine("2026-10", { month: "2026-10", actual: onStandard, plan: null });
    expect(line.reading).to.equal(null);
    expect(loads).to.deep.equal([]);
  });
});
