// What-if's Add to plan… popover, Add both… on Together, and Take out of the plan… under ⋯ (#2467).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { renderWhatIfPage } = require("../dist/views/WhatIfView");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,;])/g, "$1").trim();

function popover(html, id) {
  const start = html.indexOf(`id="${id}"`);
  expect(start, `popover ${id}`).to.be.greaterThan(-1);
  const open = html.lastIndexOf("<div", start);
  return html.slice(open, html.indexOf("</form>", start));
}

const selected = (fragment) => fragment.match(/<option value="([^"]+)" selected>/)[1];
const options = (fragment) => [...fragment.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);

describe("What-if page: Add to plan and Take out of the plan (#2467)", function () {
  this.timeout(20000);
  let db;
  let page;
  let scenarios;
  const ids = {};

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-view-plan"));
    await db.waitUntilReady();
    const services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    const forecasts = services.get("forecastService");
    await forecasts.createForecastItem({ category: "Paycheck", amount: 5000, frequency: "monthly", target_month: "2026-01" });
    await forecasts.createForecastItem({ category: "Home Mortgage", amount: -2000, frequency: "monthly", target_month: "2026-01" });
    scenarios = services.get("scenarioService");
    ids.car = (
      await scenarios.createScenarioWithItems({ name: "A car", is_active: false, start_month: "2027-03" }, [
        { category: "Automotive", title: "Down payment", amount: -4000, frequency: "once", target_month: "2027-03" },
        { category: "Automotive", title: "Car loan", amount: -900, frequency: "monthly", target_month: "2027-03", end_month: "2032-02" },
      ])
    ).id;
    ids.child = (
      await scenarios.createScenarioWithItems({ name: "A child", is_active: false, start_month: "2027-09" }, [
        { category: "Childcare", amount: -2500, frequency: "monthly", target_month: "2027-09" },
      ])
    ).id;
    ids.kitchen = (
      await scenarios.createScenarioWithItems({ name: "Kitchen redo", is_active: false, start_month: "2027-01" }, [
        { category: "Home Improvement", amount: -300, frequency: "monthly", target_month: "2027-01" },
      ])
    ).id;
    await scenarios.addToPlan([ids.kitchen], "2027-06", "2026-12");
    page = services.get("whatIfPageService");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("offers Add to plan… on a what-if's column, opening a popover from its first month", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car], together: false }));
    const button = html.match(/<button[^>]*data-action="whatif-plan-open"[^>]*>([^<]*)<\/button>/);
    expect(button[1]).to.equal("Add to plan…");
    expect(button[0]).to.include('aria-haspopup="dialog"');
    expect(button[0]).to.include(`aria-controls="whatif-plan-${ids.car}"`);

    const box = popover(html, `whatif-plan-${ids.car}`);
    expect(box).to.include('role="dialog"');
    expect(box).to.include("hidden");
    expect(text(box)).to.include("Add A car to the plan");
    expect(selected(box)).to.equal("2027-03");
    expect(options(box)[0], "the months behind stay as they were").to.equal("2026-12");
    expect(box).to.include(`data-ids="${ids.car}"`);
    const effect = text(box.match(/data-testid="whatif-plan-effect"[^>]*>([\s\S]*?)<\/p>/)[1]);
    expect(effect).to.match(/^Home, Check-in and Trends count its 2 lines from March 2027\.( (Needs|Wants|Savings) goes from \d+% to \d+%\.)?$/);
  });

  it("offers Add both… on Together: both what-ifs in one step from the earlier first month", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.car, ids.child], together: true }));
    expect(text(html)).to.include("Add both…");
    const box = popover(html, "whatif-plan-together");
    expect(text(box)).to.include("Add A car and A child to the plan");
    expect(box).to.include(`data-ids="${ids.car},${ids.child}"`);
    expect(selected(box)).to.equal("2027-03");
    expect(text(box)).to.include("count their 3 lines from March 2027");
  });

  it("leaves a what-if in the plan out of Add to plan, and Add both… adds only the others", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.kitchen, ids.car], together: true }));
    expect(html).to.not.include(`id="whatif-plan-${ids.kitchen}"`);
    expect(html).to.include(`id="whatif-plan-${ids.car}"`);
    expect(html).to.not.include('id="whatif-plan-together"');
  });

  it("puts Take out of the plan… under a what-if's ⋯ once it is in the plan, from its first month in the plan", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.kitchen], together: false }));
    const state = text(html.match(/data-testid="whatif-state"[^>]*>([\s\S]*?)<\/span>/)[1]);
    expect(state).to.equal("In the plan from Jun 2027");
    expect(html).to.match(/data-action="whatif-plan-open"[^>]*>Take out of the plan…<\/button>/);
    const box = popover(html, `whatif-take-out-${ids.kitchen}`);
    expect(text(box)).to.include("Take Kitchen redo out of the plan");
    expect(selected(box)).to.equal("2027-06");
    expect(box).to.include('data-mode="take-out"');
  });

  it("offers neither Take out nor Add to plan once a what-if's months are behind it", async () => {
    const gym = (
      await scenarios.createScenarioWithItems({ name: "Old gym", is_active: false, start_month: "2026-01" }, [
        { category: "Fitness", amount: -50, frequency: "monthly", target_month: "2026-01" },
      ])
    ).id;
    const trip = (
      await scenarios.createScenarioWithItems({ name: "Past trip", is_active: false, start_month: "2026-03", end_month: "2026-10" }, [
        { category: "Travel", amount: -900, frequency: "once", target_month: "2026-03" },
      ])
    ).id;
    await db.runAsync("UPDATE scenarios SET is_active = 1, plan_until = '2026-06' WHERE id = ?", [gym]);
    const html = renderWhatIfPage(await page.getPage({ compare: [gym, trip], together: false }));
    expect(html).to.not.include(`id="whatif-take-out-${gym}"`);
    expect(html).to.not.include('data-testid="whatif-take-out"');
    expect(html).to.not.include(`id="whatif-plan-${trip}"`);
    await scenarios.deleteScenario(gym);
    await scenarios.deleteScenario(trip);
  });

  it("has no Activate, Deactivate or toggle left", async () => {
    const html = renderWhatIfPage(await page.getPage({ compare: [ids.kitchen, ids.car], together: false }));
    expect(html).to.not.match(/activate/i);
    expect(html).to.not.include("whatif-toggle-plan");
    expect(html).to.not.include("Add to the plan");
  });
});
