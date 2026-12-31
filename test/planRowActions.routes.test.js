// Plan items' row actions (#2463) over the sample household: Skip, Change from and End after, each with its Undo, read the same everywhere.

const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

describe("Plan items row actions (#2463)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let app;
  let container;
  let phone;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("plan-row-actions-routes"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    container = ServiceContainer.forDatabase(db);
    container.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12" });
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/forecast").default);
    app.use(errorHandler);
    phone = (await container.get("forecastService").getUnlinkedForecasts()).find((item) => item.notes === "Mobile phone");
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const page = async (query = "") => (await request(app).get(`/api/forecasts${query}`).expect(200)).text;
  const phoneRow = (html) => html.slice(html.indexOf(`data-forecast-id="${phone.id}"`), html.indexOf("</li>", html.indexOf(`data-forecast-id="${phone.id}"`)));
  const plannedOut = (html) => html.match(/Planned out[^$]*\$([\d,]+)/)[1];
  const daysPlan = async (month) => (await container.get("forecastService").getEffectiveMonthlyForecast(month)).expenses.items.map((item) => item.id);
  const ratioPlan = async (month) =>
    (await container.get("budgetRuleService").getPlanBucketSpend(month)).reduce((sum, row) => sum + row.amount, 0);
  const yearPlan = async () => {
    const mix = await container.get("budgetRuleService").getYearMix(2027);
    return mix.planMonths.find((m) => m.month === "2027-02");
  };
  const skip = (month) => request(app).post(`/api/forecast/items/${phone.id}/cancel`).send({ month, isPermanent: false }).expect(200);

  it("Skip leaves the month out of Plan items, Days, Month trends and the ratio; Undo puts it back", async () => {
    const before = { out: plannedOut(await page()), ratio: await ratioPlan("2026-12") };

    const { body } = await skip("2026-12");

    const html = await page();
    expect(phoneRow(html)).to.include("Skipped in Dec 2026");
    expect(plannedOut(html)).to.not.equal(before.out);
    expect(await daysPlan("2026-12")).to.not.include(phone.id);
    expect(await ratioPlan("2026-12")).to.be.closeTo(before.ratio - 65, 0.001);

    await request(app).delete(`/api/forecast/cancellations/${body.data.cancellation.id}`).expect(200);
    expect(plannedOut(await page())).to.equal(before.out);
    expect(await daysPlan("2026-12")).to.include(phone.id);
  });

  it("Skip reads in a month ahead too: Plan items and Year leave it out", async () => {
    const yearBefore = JSON.stringify(await yearPlan());
    const outBefore = plannedOut(await page("?month=2027-02"));

    const { body } = await skip("2027-02");

    const html = await page("?month=2027-02");
    expect(phoneRow(html)).to.include("Skipped in Feb 2027");
    expect(plannedOut(html)).to.not.equal(outBefore);
    expect(JSON.stringify(await yearPlan())).to.not.equal(yearBefore);
    await request(app).delete(`/api/forecast/cancellations/${body.data.cancellation.id}`).expect(200);
  });

  it("Change from: the row reads the new amount from the month, November keeps the old one, and Undo puts it back", async () => {
    const { body } = await request(app).post(`/api/forecast/items/${phone.id}/change-from`).send({ month: "2026-12", amount: -70 }).expect(200);

    expect(body.data.item.amount).to.equal(-70);
    expect(phoneRow(await page())).to.include("-$70.00");
    const november = await container.get("forecastService").getEffectiveMonthlyForecast("2026-11");
    expect(november.expenses.items.find((item) => item.notes === "Mobile phone").amount).to.equal(-65);

    await request(app).post(`/api/forecast/items/${phone.id}/change-from/undo`).send(body.data).expect(200);
    expect(phoneRow(await page())).to.include("-$65.00");
    expect((await container.get("forecastService").getForecastItem(body.data.historyId))).to.equal(null);
  });

  it("Change from lists the line once; the old amount is a muted was note on it, and its months still count (#2546)", async () => {
    const rows = (html) => (html.match(/data-forecast-id="\d+" data-state=/g) || []).length;
    const before = { rows: rows(await page()), out: plannedOut(await page("?month=2026-11")) };

    const { body } = await request(app).post(`/api/forecast/items/${phone.id}/change-from`).send({ month: "2026-12", amount: -70 }).expect(200);

    expect(rows(await page())).to.equal(before.rows);
    expect(phoneRow(await page())).to.include("was -$65.00 until Nov 2026");
    expect(plannedOut(await page("?month=2026-11"))).to.equal(before.out);
    const november = await container.get("forecastService").getEffectiveMonthlyForecast("2026-11");
    expect(november.expenses.items.map((item) => item.id)).to.include(body.data.historyId);

    await request(app).post(`/api/forecast/items/${phone.id}/change-from/undo`).send(body.data).expect(200);
    expect(phoneRow(await page())).to.not.include("was ");
  });

  it("End after: the how-often cell says until the month, and Undo puts back the end it had", async () => {
    const { body } = await request(app).patch(`/api/forecast/items/${phone.id}/end-month`).send({ end_month: "2026-12" }).expect(200);

    expect(body.data.previous).to.equal(null);
    expect(phoneRow(await page())).to.include("Monthly · until Dec 2026");
    expect(await daysPlan("2027-01")).to.not.include(phone.id);

    await request(app).patch(`/api/forecast/items/${phone.id}/end-month`).send({ end_month: body.data.previous }).expect(200);
    expect(phoneRow(await page())).to.not.include("until");
  });

  it("refuses a month that isn't YYYY-MM and an amount that isn't a number", async () => {
    await request(app).post(`/api/forecast/items/${phone.id}/change-from`).send({ month: "Dec", amount: -70 }).expect(400);
    await request(app).post(`/api/forecast/items/${phone.id}/change-from`).send({ month: "2026-12", amount: "lots" }).expect(400);
    await request(app).patch(`/api/forecast/items/${phone.id}/end-month`).send({ end_month: "soon" }).expect(400);
  });
});
