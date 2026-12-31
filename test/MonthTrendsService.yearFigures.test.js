// The year's figures on the sample household, December 15 2026: actuals to date plus the plan still to come (#2482, #2484).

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

describe("MonthTrendsService.getYearFigures (#2484)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let figures;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("year-figures-service"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 15, 9)), TODAY);
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => TODAY, currentMonth: async () => THIS_MONTH });
    figures = await services.get("monthTrendsService").getYearFigures(2026);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const sum = (rows, key) => Math.round(rows.reduce((total, row) => total + row[key], 0) * 100) / 100;

  it("lays out the year's twelve months, past, this month and ahead", () => {
    expect(figures.year).to.equal(2026);
    expect(figures.months.map((row) => row.month)).to.have.length(12);
    expect(figures.months.find((row) => row.month === "2026-11").kind).to.equal("past");
    expect(figures.months.find((row) => row.month === THIS_MONTH).kind).to.equal("current");
  });

  it("counts what came in and went out so far: $22,881 in, $13,737 spent, $9,143 saved", () => {
    expect(Math.round(figures.soFar.moneyIn)).to.equal(22881);
    expect(Math.round(figures.soFar.spent)).to.equal(13737);
    expect(figures.soFar.saved).to.be.closeTo(9143, 1);
  });

  it("adds the plan still to come: $739 still planned in December", () => {
    expect(Math.round(figures.stillPlanned.spent)).to.equal(739);
    expect(figures.stillPlanned.moneyIn).to.equal(0);
  });

  it("totals the year as actuals to date plus the plan still to come, not twelve months of the plan", () => {
    expect(figures.total.moneyIn).to.equal(Math.round((figures.soFar.moneyIn + figures.stillPlanned.moneyIn) * 100) / 100);
    expect(figures.total.spent).to.equal(Math.round((figures.soFar.spent + figures.stillPlanned.spent) * 100) / 100);
    expect(figures.total.moneyIn).to.be.below(68400);
  });

  it("makes the year's Saved the sum of its month rows", () => {
    const counted = figures.months.map((row) => row.counted);
    expect(figures.total.saved).to.equal(sum(counted, "saved"));
    expect(figures.total.moneyIn).to.equal(sum(counted, "moneyIn"));
    expect(figures.total.spent).to.equal(sum(counted, "spent"));
  });

  it("ends about $444 below the plan's savings for the year", () => {
    expect(figures.plan.saved - figures.total.saved).to.be.closeTo(444, 1);
  });

  const sharesOf = (split) => split.map((s) => [s.bucket, Math.round(s.share)]);

  it("splits the counted year, December's plan still to come included, against 50/30/20 (#2485)", () => {
    expect(sharesOf(figures.split)).to.deep.equal([["Needs", 56], ["Wants", 7], ["Savings", 37]]);
    expect(figures.split.map((s) => s.line)).to.deep.equal([50, 30, 20]);
  });

  it("splits each month behind and this month on what happened, as Month's ratio reads it (#2485)", () => {
    const september = figures.months.find((row) => row.month === "2026-09");
    const december = figures.months.find((row) => row.month === THIS_MONTH);
    expect(sharesOf(september.split)).to.deep.equal([["Needs", 57], ["Wants", 8], ["Savings", 36]]);
    expect(sharesOf(december.split)).to.deep.equal([["Needs", 44], ["Wants", 4], ["Savings", 52]]);
  });

  it("feeds the current year's row on Year › Cash (#2482)", async () => {
    const projection = await services.get("decadeProjectionService").getDecadeProjection(5, [], {
      currentMonth: THIS_MONTH,
      currentYearFlows: { income: figures.total.moneyIn, spending: figures.total.spent },
    });
    const [current] = projection.projections;
    expect(current.annualIncome).to.equal(figures.total.moneyIn);
    expect(current.annualExpenses).to.equal(figures.total.spent);
    expect(current.inflationAdjustment).to.equal(0);
  });
});

describe("MonthTrendsService.getYearFigures without an active budget rule (#2484)", () => {
  const { MonthTrendsService } = require("../dist/services/MonthTrendsService");

  it("counts the plan for the months behind, since no actuals can be split without a rule", async () => {
    const service = new MonthTrendsService({
      budgetRuleService: { getTrendBreakdowns: async () => null },
      decadeProjectionService: { getPlanMonthFlows: async (months) => months.map((month) => ({ month, income: 1000, spending: 400, saved: 600 })) },
      householdClock: { currentMonth: async () => "2026-10" },
    });

    const figures = await service.getYearFigures(2026);

    expect(figures.total).to.include({ moneyIn: 12000, spent: 4800, saved: 7200 });
    expect(figures.stillPlanned).to.deep.equal({ moneyIn: 3000, spent: 1200 });
    expect(figures.soFar).to.include({ moneyIn: 0, spent: 0 });
    expect(figures.split).to.deep.equal([]);
    expect(figures.months[0].split).to.equal(null);
  });
});
