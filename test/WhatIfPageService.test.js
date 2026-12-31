// What-if's page data (#2466): which what-ifs are compared, their lines and each split's change.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { MAX_COMPARED_WHAT_IFS } = require("../dist/models/WhatIfEffects");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("WhatIfPageService (#2466)", function () {
  this.timeout(20000);
  let db;
  let services;
  let page;
  const ids = {};

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-page"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    await services.get("forecastService").createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
    await services.get("forecastService").createForecastItem({ category: "Home Mortgage", amount: -2000, frequency: "monthly", target_month: "2026-01" });
    const scenarios = services.get("scenarioService");
    ids.kitchen = (await scenarios.createScenarioWithItems({ name: "Kitchen redo", is_active: true, start_month: "2027-04", end_month: "2027-06" }, [])).id;
    ids.car = (
      await scenarios.createScenarioWithItems({ name: "A car", is_active: false, start_month: "2027-03" }, [
        { category: "Automotive", amount: -4000, frequency: "once", target_month: "2027-03" },
        { category: "Home Mortgage", amount: -400, frequency: "monthly", target_month: "2027-03", end_month: "2032-02" },
      ])
    ).id;
    ids.child = (
      await scenarios.createScenarioWithItems({ name: "A child", is_active: false, start_month: "2027-09" }, [
        { category: "Childcare", amount: -1200, frequency: "quarterly", target_month: "2027-10" },
      ])
    ).id;
    ids.move = (await scenarios.createScenarioWithItems({ name: "A move", is_active: false, start_month: "2028-01" }, [])).id;
    page = services.get("whatIfPageService");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("compares the first what-if being tried when the address chooses none", async () => {
    const data = await page.getPage({ together: false });
    expect(data.compare).to.have.length(1);
    const chosen = data.whatIfs.find((w) => w.id === data.compare[0]);
    expect(Boolean(chosen.is_active)).to.equal(false);
    expect(data.newWhatIfMonth).to.equal("2027-01");
  });

  it("keeps an empty choice empty: the plan alone", async () => {
    const data = await page.getPage({ compare: [], together: true });
    expect(data.compare).to.deep.equal([]);
    expect(data.groups).to.deep.equal([]);
    expect(data.answer.subject).to.deep.equal({ kind: "plan" });
  });

  it("drops ids that are gone and keeps at most the named number", async () => {
    const data = await page.getPage({ compare: [ids.car, 9999, ids.child, ids.move, ids.kitchen], together: false });
    expect(data.compare).to.deep.equal([ids.car, ids.child, ids.move].slice(0, MAX_COMPARED_WHAT_IFS));
  });

  it("gives each chosen what-if its lines with their months and average month", async () => {
    const data = await page.getPage({ compare: [ids.car, ids.child], together: true });
    const car = data.groups.find((g) => g.scenario.id === ids.car);
    const loan = car.lines.find((line) => line.item.frequency === "monthly");
    expect(loan).to.include({ monthly: -400, from: "2027-03", until: "2032-02" });
    const once = car.lines.find((line) => line.item.frequency === "once");
    expect(once).to.include({ monthly: 0, from: "2027-03", until: "2027-03" });
    const child = data.groups.find((g) => g.scenario.id === ids.child);
    expect(child.lines[0].monthly).to.equal(-400);
    expect(data.answer.subject).to.deep.equal({ kind: "together", names: ["A car", "A child"] });
  });

  it("names the bucket each what-if moves, and Together's", async () => {
    const data = await page.getPage({ compare: [ids.car, ids.child], together: true });
    expect(Object.keys(data.splitChanges)).to.have.members([String(ids.car), String(ids.child), "together"]);
  });
});
