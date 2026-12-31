// #2579: what-if starters that change a need, built from the household's plan, read as a fact against the 50% standard.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { splitChangeWords } = require("../dist/views/whatif/WhatIfLead");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("What-if changes to a need (#2579)", function () {
  this.timeout(20000);
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-needs-levers"));
    await db.waitUntilReady();
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    const forecasts = services.get("forecastService");
    await forecasts.createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
    await forecasts.createForecastItem({ category: "Home Mortgage", amount: -2800, frequency: "monthly", target_month: "2026-01", title: "Home loan" });
    await forecasts.createForecastItem({ category: "Automotive", amount: -300, frequency: "monthly", target_month: "2026-01", title: "Car loan" });
    await forecasts.createForecastItem({ category: "Gasoline/Fuel", amount: -150, frequency: "monthly", target_month: "2026-01" });
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  async function starter(key) {
    const page = await services.get("whatIfPageService").getPage({ compare: [], together: false });
    return { starter: page.starters.find((s) => s.key === key), month: page.newWhatIfMonth };
  }

  async function tryStarter(key, amounts) {
    const { starter: found, month } = await starter(key);
    const items = found.items.map((item) => (item.title in amounts ? { ...item, amount: amounts[item.title] } : item));
    const created = await services.get("scenarioService").createScenarioWithItems({ name: found.name, is_active: false, start_month: month }, items);
    return services.get("whatIfPageService").getPage({ compare: [created.id], together: false });
  }

  const share = (split, bucket) => split.find((s) => s.bucket === bucket).share;

  it("opens each change to a need with the household's own lines, and a line it has none for at $0 to fill", async () => {
    const { starter: roommate } = await starter("roommate");
    expect(roommate.items).to.deep.equal([{ category: "Home Mortgage", title: "Rent from a roommate", amount: 0, frequency: "monthly", target_month: "2027-01" }]);
    const { starter: around } = await starter("get-around");
    expect(around.items.map((i) => [i.title, i.category, i.amount])).to.deep.equal([
      ["Car payment ends", "Automotive", 300],
      ["Fuel ends", "Gasoline/Fuel", 150],
      ["Car insurance ends", "Insurance", 0],
      ["Car upkeep ends", "Automotive", 0],
      ["Transit or bike", "Transportation", 0],
    ]);
  });

  it("files a roommate's rent as a home cost reduction: Needs falls, income is unchanged", async () => {
    const page = await tryStarter("roommate", { "Rent from a roommate": 800 });
    const effect = page.effects.whatIfs[0];
    expect(share(effect.split.after, "Needs")).to.be.closeTo(share(effect.split.before, "Needs") - 16, 0.01);
    expect(effect.leftMonthly - page.effects.plan.leftMonthly).to.equal(800);
    const change = page.splitChanges[String(effect.scenarioId)];
    expect(change).to.include({ bucket: "Needs", crosses: true, from: "2027-01" });
    const words = splitChangeWords(change);
    expect(`${words.lead}, ${words.rest}`).to.equal("Needs 65% → 49%, under the 50% standard from January 2027");
    expect(findVoiceBreaches(`${words.lead}, ${words.rest}`)).to.deep.equal([]);
  });

  it("sets a cheaper place's new cost against today's from the what-if's month", async () => {
    const page = await tryStarter("cheaper-place", { "Home cost at the new place": -2200 });
    const effect = page.effects.whatIfs[0];
    expect(effect.leftMonthly - page.effects.plan.leftMonthly).to.equal(600);
    expect(share(effect.split.after, "Needs")).to.be.closeTo(53, 0.01);
  });

  it("ends the car's costs and starts transit for another way to get around", async () => {
    const page = await tryStarter("get-around", { "Transit or bike": -90 });
    const effect = page.effects.whatIfs[0];
    expect(effect.leftMonthly - page.effects.plan.leftMonthly).to.equal(360);
  });
});
