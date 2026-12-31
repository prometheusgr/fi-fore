// #2582: Month's Needs row tries a change that lowers a need, as a preview the household can keep as a what-if.

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");
const { needsChangeWords } = require("../dist/views/month/NeedsChange");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Month › Needs: Try a change (#2582)", function () {
  this.timeout(20000);
  let db;
  let services;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("needs-change"));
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

  const needs = () => services.get("needsChangeService");

  async function stored() {
    const [whatIfs, items] = await Promise.all([services.get("scenarioService").getAllScenarios(), services.get("forecastService").getAllForecastItems()]);
    return { whatIfs: whatIfs.length, items: items.length };
  }

  it("lists the starters that change a need, by name, beside Needs' share of an average month", async () => {
    const { levers, needs: share } = await needs().overview();
    expect(share).to.deep.equal({ bucket: "Needs", share: 65, line: 50 });
    expect(levers.map((l) => [l.key, l.name])).to.deep.equal([
      ["roommate", "A roommate"],
      ["cheaper-place", "A cheaper place"],
      ["cheaper-car", "A cheaper car"],
      ["get-around", "Another way to get around"],
    ]);
  });

  it("previews a roommate's rent as Needs and the split recalculated, as a fact, and stores nothing", async () => {
    const before = await stored();
    const preview = await needs().preview("roommate", { 0: 800 });
    expect(preview.name).to.equal("A roommate");
    expect(preview.month).to.equal("2027-01");
    expect(preview.inputs).to.deep.equal([{ index: 0, label: "Rent from a roommate", frequency: "monthly", direction: "in", amount: 800 }]);
    const share = (split, bucket) => Math.round(split.find((s) => s.bucket === bucket).share);
    expect(share(preview.split.before, "Needs")).to.equal(65);
    expect(share(preview.split.after, "Needs")).to.equal(49);
    expect(share(preview.split.after, "Savings")).to.equal(share(preview.split.before, "Savings") + 16);
    expect(needsChangeWords(preview)).to.deep.equal({ lead: "Needs 65% → 49%", rest: "under the 50% standard from January 2027" });
    expect(findVoiceBreaches(preview.reason)).to.deep.equal([]);
    expect(await stored()).to.deep.equal(before);
  });

  it("reads no figures until an amount is entered, so a stopped cost is never read against a new one at $0", async () => {
    const preview = await needs().preview("cheaper-place", {});
    expect(preview.entered).to.equal(false);
    expect(preview.inputs[0]).to.include({ label: "Home cost at the new place", amount: 0 });
    expect(preview.change).to.equal(null);
    expect(preview.split.after).to.deep.equal(preview.split.before);
  });

  it("says Needs holds when an amount moves it under a point", async () => {
    const preview = await needs().preview("roommate", { 0: 10 });
    expect(preview.entered).to.equal(true);
    expect(needsChangeWords(preview)).to.deep.equal({ lead: "Needs stays at 65%", rest: "15 points over 50%" });
  });

  it("states the costs a change stops at the plan's own amounts, and asks only for the new ones", async () => {
    const preview = await needs().preview("get-around", { 4: 90 });
    expect(preview.stops.map((l) => [l.label, l.amount])).to.deep.equal([
      ["Car payment ends", 300],
      ["Fuel ends", 150],
    ]);
    expect(preview.inputs.map((l) => [l.index, l.label, l.amount])).to.deep.equal([
      [2, "Car insurance ends", 0],
      [3, "Car upkeep ends", 0],
      [4, "Transit or bike", 90],
    ]);
    expect(needsChangeWords(preview)).to.deep.equal({ lead: "Needs 65% → 58%", rest: "8 points over 50%" });
  });

  it("keeps the change as a what-if being tried, with the starter's lines and the amounts entered", async () => {
    const kept = await needs().keep("roommate", { 0: 800 });
    const found = await services.get("scenarioService").getScenarioWithItems(kept.id);
    expect(kept.name).to.equal("A roommate");
    expect(found.scenario).to.include({ name: "A roommate", start_month: "2027-01" });
    expect(!!found.scenario.is_active).to.equal(false);
    expect(found.items.map((i) => [i.category, i.amount, i.frequency, i.target_month])).to.deep.equal([["Home Mortgage", 800, "monthly", "2027-01"]]);
  });

  it("reads only the amounts entered: a stopped cost with no new amount typed stays as it is (#2606)", async () => {
    const preview = await needs().preview("cheaper-car", { 4: 250 });
    expect(needsChangeWords(preview)).to.deep.equal({ lead: "Needs 65% → 64%", rest: "14 points over 50%" });
    const kept = await needs().keep("cheaper-car", { 4: 250 });
    const { items } = await services.get("scenarioService").getScenarioWithItems(kept.id);
    expect(items.map((i) => [i.title, i.amount])).to.deep.equal([
      ["Car payment now", 300],
      ["New car payment", -250],
    ]);
  });

  it("leaves a change out of the list when none of its lines has a category to fill (#2606)", async () => {
    const { NeedsChangeService } = require("../dist/services/NeedsChangeService");
    const names = (await services.get("categoryService").getCategoryNames()).filter((n) => n.toLowerCase() !== "rent");
    const deps = {
      whatIfEffectService: services.get("whatIfEffectService"),
      categoryService: { getCategoryNames: async () => names },
      forecastService: { getAllForecastItems: async () => (await services.get("forecastService").getAllForecastItems()).filter((i) => i.category !== "Home Mortgage") },
      scenarioService: services.get("scenarioService"),
      householdClock: { currentMonth: async () => "2026-12" },
    };
    const lean = new NeedsChangeService(deps);
    expect((await lean.overview()).levers.map((l) => l.key)).to.not.include("roommate");
    let error;
    try {
      await lean.preview("roommate", { 0: 800 });
    } catch (e) {
      error = e;
    }
    expect(error).to.have.property("statusCode", 400);
  });

  it("refuses a change that isn't a need's, an amount below $0, and Keep with no amount entered", async () => {
    for (const call of [
      () => needs().preview("child", {}),
      () => needs().preview("roommate", { 0: -5 }),
      () => needs().keep("roommate", { 0: "abc" }),
      () => needs().keep("roommate", {}),
    ]) {
      let error;
      try {
        await call();
      } catch (e) {
        error = e;
      }
      expect(error, String(call)).to.have.property("statusCode", 400);
    }
  });
});
