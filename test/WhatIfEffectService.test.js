// What-if effect figures on the sample household, December 14 2026, with the four what-ifs of the #2414 review (#2465).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { NET_WORTH_HORIZON_YEARS } = require("../dist/models/WhatIfEffects");
const { roundMoney } = require("../dist/utils/moneyUtils");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

const THIS_MONTH = "2026-12";

const CAR = {
  scenario: { name: "A car", is_active: false, start_month: "2027-03" },
  items: [
    { category: "Automotive", amount: -4000, frequency: "once", target_month: "2027-03", notes: "Down payment" },
    { category: "Automotive", amount: -385, frequency: "monthly", target_month: "2027-03", end_month: "2032-02", notes: "Car loan" },
    { category: "Insurance", amount: -45, frequency: "monthly", target_month: "2027-03", notes: "Car insurance" },
    { category: "Automotive", amount: -600, frequency: "yearly", target_month: "2027-03", notes: "Upkeep" },
  ],
};

const REFINANCE = {
  scenario: { name: "Refinance the mortgage", is_active: false, start_month: "2027-02" },
  items: [
    { category: "Home Mortgage", amount: -3200, frequency: "once", target_month: "2027-02", notes: "Closing costs" },
    { category: "Home Mortgage", amount: 210, frequency: "monthly", target_month: "2027-03", notes: "Lower payment" },
  ],
};

const CHILD = {
  scenario: { name: "A child", is_active: false, start_month: "2027-09" },
  items: [
    { category: "Childcare", amount: -2500, frequency: "once", target_month: "2027-09", notes: "Setup" },
    { category: "Paycheck", amount: -3000, frequency: "once", target_month: "2027-10", notes: "Unpaid leave" },
    { category: "Childcare", amount: -1100, frequency: "monthly", target_month: "2027-10", end_month: "2032-08", notes: "Daycare" },
    { category: "Medical Care", amount: -120, frequency: "monthly", target_month: "2027-10", notes: "Medical" },
  ],
};

const KITCHEN = {
  scenario: { name: "Kitchen redo", is_active: true, start_month: "2027-04", end_month: "2027-06" },
  items: [{ category: "Home Improvement", amount: -1500, frequency: "monthly", target_month: "2027-04", notes: "Contractor" }],
};

describe("WhatIfEffectService (#2465)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let effectsService;
  const ids = {};

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-effects"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", {
      today: async () => "2026-12-14",
      currentMonth: async () => THIS_MONTH,
    });
    const scenarios = services.get("scenarioService");
    for (const [key, whatIf] of Object.entries({ car: CAR, refinance: REFINANCE, child: CHILD })) {
      ids[key] = (await scenarios.createScenarioWithItems(whatIf.scenario, whatIf.items)).id;
    }
    effectsService = services.get("whatIfEffectService");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const share = (split, bucket) => split.find((row) => row.bucket === bucket);

  describe("the review's figures", () => {
    let effects;
    const whatIf = (id) => effects.whatIfs.find((row) => row.scenarioId === id);

    before(async () => {
      effects = await effectsService.getEffects({ compare: [ids.car, ids.refinance, ids.child], together: false });
    });

    it("reads the household's month", () => {
      expect(effects.thisMonth).to.equal(THIS_MONTH);
    });

    it("leaves $1,014 in the plan's average month, every line counted by its frequency", () => {
      expect(Math.round(effects.plan.leftMonthly)).to.equal(1014);
      expect(Math.round(effects.plan.takesMonthly)).to.equal(4686);
    });

    it("puts the plan's Needs at 61% of income against the 50% standard", () => {
      const needs = share(effects.plan.split.after, "Needs");
      expect(Math.round(needs.share)).to.equal(61);
      expect(needs.line).to.equal(50);
      expect(effects.plan.split.before).to.deep.equal(effects.plan.split.after);
    });

    it("has A car take $480 a month from March 2027, the yearly upkeep as $50, leaving $534", () => {
      const car = whatIf(ids.car);
      expect(car.name).to.equal("A car");
      expect(car.inPlan).to.equal(false);
      expect(car.takesMonthly).to.equal(480);
      expect(car.from).to.equal("2027-03");
      expect(Math.round(car.leftMonthly)).to.equal(534);
    });

    it("moves Needs from 61% to 69% with A car", () => {
      const car = whatIf(ids.car);
      expect(Math.round(share(car.split.before, "Needs").share)).to.equal(61);
      expect(Math.round(share(car.split.after, "Needs").share)).to.equal(69);
    });

    it("counts A car's $4,000 up front, with no payback", () => {
      const car = whatIf(ids.car);
      expect(car.upFront).to.equal(4000);
      expect(car.paidBackBy).to.equal(null);
    });

    it("has Refinance give $210 a month back after $3,200 up front, paid back by June 2028", () => {
      const refinance = whatIf(ids.refinance);
      expect(refinance.takesMonthly).to.equal(-210);
      expect(Math.round(refinance.leftMonthly)).to.equal(1224);
      expect(refinance.upFront).to.equal(3200);
      expect(refinance.paidBackBy).to.equal("2028-06");
      expect(Math.round(share(refinance.split.after, "Needs").share)).to.equal(57);
    });

    it("has A child take $1,220 a month from October 2027", () => {
      const child = whatIf(ids.child);
      expect(child.takesMonthly).to.equal(1220);
      expect(child.from).to.equal("2027-10");
      expect(child.upFront).to.equal(5500);
    });

    it("gives net worth at the end of next year, in 5 years and in 10 years, the plan's matching Year › Cash", async () => {
      const projection = await services.get("decadeProjectionService").getDecadeProjection(10, [], { currentMonth: THIS_MONTH });
      const planAt = (year) => roundMoney(projection.projections.find((row) => row.year === year).endNetWorth);
      expect(NET_WORTH_HORIZON_YEARS).to.deep.equal([1, 5, 10]);
      expect(effects.plan.netWorth).to.deep.equal([2027, 2031, 2036].map((year) => ({ year, netWorth: planAt(year) })));
      expect(effects.plan.yearlyNetWorth[2026]).to.equal(planAt(2026));
    });

    it("ends the car loan after 60 payments: A car's 2036 is the 58 payments after February 2032 higher than a loan that runs on", async () => {
      const runsOn = {
        scenario: { ...CAR.scenario, name: "A car, loan with no end" },
        items: CAR.items.map(({ end_month: _endMonth, ...item }) => item),
      };
      const runsOnId = (await services.get("scenarioService").createScenarioWithItems(runsOn.scenario, runsOn.items)).id;
      const both = await effectsService.getEffects({ compare: [ids.car, runsOnId], together: false });
      const at2036 = (row) => row.netWorth.find((point) => point.year === 2036).netWorth;
      const [ends, never] = both.whatIfs;
      expect(at2036(ends) - at2036(never)).to.be.within(385 * 58, 385 * 58 * 1.2);
      await services.get("scenarioService").deleteScenario(runsOnId);
    });

    it("names the first year net worth falls below $0, or none", () => {
      expect(effects.plan.belowZeroYear).to.equal(null);
      expect(whatIf(ids.refinance).belowZeroYear).to.equal(null);
    });
  });

  describe("together", () => {
    it("sums A car and A child against the plan once: $686 short every month from October 2027", async () => {
      const effects = await effectsService.getEffects({ compare: [ids.car, ids.child], together: true });
      const together = effects.together;
      expect(together.scenarioIds).to.deep.equal([ids.car, ids.child]);
      expect(together.takesMonthly).to.equal(1700);
      expect(Math.round(together.leftMonthly)).to.equal(-686);
      expect(together.from).to.equal("2027-10");
      expect(together.upFront).to.equal(9500);
      const needs = (split) => share(split, "Needs").share;
      const planNeeds = needs(effects.plan.split.after);
      const added = (row) => needs(row.split.after) - planNeeds;
      const [car, child] = effects.whatIfs;
      expect(needs(together.split.after) - planNeeds).to.be.closeTo(added(car) + added(child), 1e-9);
    });

    it("counts a what-if chosen twice once", async () => {
      const once = await effectsService.getEffects({ compare: [ids.car, ids.refinance], together: true });
      const twice = await effectsService.getEffects({ compare: [ids.car, ids.refinance, ids.car], together: true });
      expect(twice.whatIfs).to.have.length(2);
      expect(twice.together).to.deep.equal(once.together);
    });

    it("is null with fewer than two what-ifs, or when not asked for", async () => {
      expect((await effectsService.getEffects({ compare: [ids.car], together: true })).together).to.equal(null);
      expect((await effectsService.getEffects({ compare: [ids.car, ids.child], together: false })).together).to.equal(null);
    });
  });

  describe("a what-if in the plan (Kitchen redo)", () => {
    let kitchenId;
    let withoutKitchen;
    let withKitchen;

    before(async () => {
      withoutKitchen = await effectsService.getEffects({ compare: [ids.car], together: false });
      kitchenId = (await services.get("scenarioService").createScenarioWithItems(KITCHEN.scenario, KITCHEN.items)).id;
      withKitchen = await effectsService.getEffects({ compare: [ids.car, kitchenId], together: true });
    });

    it("counts its three months in the plan's average month, $375", () => {
      expect(withoutKitchen.plan.leftMonthly - withKitchen.plan.leftMonthly).to.be.closeTo(375, 1e-6);
    });

    it("takes $1,500 a month from April 2027, already counted in what's left", () => {
      const kitchen = withKitchen.whatIfs.find((row) => row.scenarioId === kitchenId);
      expect(kitchen.inPlan).to.equal(true);
      expect(kitchen.takesMonthly).to.equal(1500);
      expect(kitchen.from).to.equal("2027-04");
      expect(kitchen.leftMonthly).to.equal(withKitchen.plan.leftMonthly);
      expect(kitchen.netWorth).to.deep.equal(withKitchen.plan.netWorth);
    });

    it("stops in Year › Cash after June 2027: the plan's net worth in 2036 is $4,500 and its interest lower, not $18,000 a year", () => {
      const at2036 = (effects) => effects.plan.netWorth.find((point) => point.year === 2036).netWorth;
      expect(at2036(withoutKitchen) - at2036(withKitchen)).to.be.within(4500, 9000);
    });

    it("adds only what isn't in the plan to Together", () => {
      const car = withKitchen.whatIfs.find((row) => row.scenarioId === ids.car);
      expect(withKitchen.together.leftMonthly).to.equal(car.leftMonthly);
      expect(withKitchen.together.netWorth).to.deep.equal(car.netWorth);
    });
  });
});
