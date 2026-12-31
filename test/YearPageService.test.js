// Year's one page (#2485) on the sample household, December 15 2026: the plan's years, the split by year and a year's months.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

const TODAY = "2026-12-15";
const THIS_MONTH = "2026-12";

describe("YearPageService (#2485)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let service;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("year-page-service"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 15, 9)), TODAY);
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => TODAY, currentMonth: async () => THIS_MONTH });
    service = services.get("yearPageService");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const shares = (split) => split.map((s) => Math.round(s.share));

  describe("the page", () => {
    let page;
    before(async () => {
      page = await service.getPage();
    });

    it("runs ten years from this year by default, a row each", () => {
      expect(page.range).to.equal(10);
      expect(page.rows.map((row) => row.year)).to.deep.equal([2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036]);
    });

    it("gives each row the projection's net worth and what it grew by, this year starting from today", () => {
      const { projections } = page.projection;
      expect(page.rows.map((row) => row.netWorth)).to.deep.equal(projections.map((p) => p.endNetWorth));
      expect(page.rows[0].grew).to.equal(null);
      expect(page.rows[1].grew).to.be.closeTo(projections[1].endNetWorth - projections[0].endNetWorth, 0.01);
    });

    it("splits this year on its counted figures, the same ones its months add up to (#2484)", async () => {
      const figures = await services.get("monthTrendsService").getYearFigures(2026);
      expect(shares(page.rows[0].split)).to.deep.equal(shares(figures.split));
      expect(page.openMonths.total).to.deep.equal(figures.total);
    });

    it("splits later years from the plan, grown as the projection grows it", () => {
      const later = page.rows.slice(1);
      expect(later.every((row) => row.split.length === 3 && row.split.every((s) => s.share !== null))).to.equal(true);
      expect(later[0].split.map((s) => s.line)).to.deep.equal([50, 30, 20]);
    });

    it("reads the split in one line", () => {
      expect(page.reading).to.not.equal(null);
      expect(["outside", "within"]).to.include(page.reading.kind);
    });

    it("opens this year's months", () => {
      expect(page.openYear).to.equal(2026);
      expect(page.openMonths.year).to.equal(2026);
    });

    it("hands the chips the growth assumptions with their bounds, the owned defaults too (#2611)", () => {
      expect(page.assumptions.map((a) => a.setting_key).sort()).to.deep.equal([
        "car_value_rate",
        "home_value_rate",
        "income_growth_rate",
        "inflation_rate",
        "investment_growth_rate",
        "other_value_rate",
        "savings_interest_rate",
      ]);
    });

    it("names what-ifs already in the plan", async () => {
      const active = (await services.get("scenarioService").getActiveScenarios()).map((s) => s.name);
      expect(page.inPlan).to.deep.equal(active);
    });
  });

  it("opens the year asked for within the range, its months from the plan", async () => {
    const page = await service.getPage(2028);
    expect(page.openYear).to.equal(2028);
    expect(page.openMonths.months.every((row) => row.kind === "ahead")).to.equal(true);
  });

  it("falls back to this year for a year outside the range", async () => {
    expect((await service.getPage(1999)).openYear).to.equal(2026);
  });

  it("keeps the household's range", async () => {
    await service.setRange("20");
    const page = await service.getPage();
    expect(page.range).to.equal(20);
    expect(page.rows).to.have.length(21);
    await service.setRange("10");
  });

  it("refuses a range it doesn't offer", async () => {
    const error = await service.setRange("7").catch((e) => e);
    expect(error.name).to.equal("ValidationError");
  });

  it("saves an assumption a chip edits, within its bounds", async () => {
    await service.setAssumption("income_growth_rate", "1.5");
    expect((await services.get("decadeProjectionService").getProjectionSettings()).income_growth_rate).to.equal(1.5);
    await service.setAssumption("income_growth_rate", "3");
  });

  it("refuses an unknown assumption or a value out of bounds", async () => {
    for (const [key, value] of [["nope", "1"], ["inflation_rate", "99"], ["inflation_rate", "abc"], ["inflation_rate", "-1"]]) {
      const error = await service.setAssumption(key, value).catch((e) => e);
      expect(error.name, `${key}=${value}`).to.equal("ValidationError");
    }
  });

  it("is empty with no plan and no balance", async () => {
    const { YearPageService } = require("../dist/services/YearPageService");
    const empty = new YearPageService({
      decadeProjectionService: { hasProjectionInputs: async () => false },
      householdClock: { currentMonth: async () => THIS_MONTH },
      userPreferenceService: { getPreference: async () => null },
    });
    expect(await empty.getPage()).to.equal(null);
  });
});
