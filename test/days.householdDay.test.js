// Days judges a plan item past due by the household's day, not the server's (#1343).

const { expect } = require("chai");
const sinon = require("sinon");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");
const { generateCashTiles } = require("../dist/views/days/CashTiles");
const { HOUSEHOLD_TIME_ZONE_KEY } = require("../dist/services/HouseholdClockService");

const MONTH = "2026-10";
// A UTC server; the household is in Los Angeles at 20:00 on Oct 4, already 03:00 Oct 5 in UTC.
const LA_EVENING_OCT_4 = new Date("2026-10-05T03:00:00Z");

describe("Days 'not matched yet' by the household's day (#1343)", function () {
  this.timeout(30000);
  pinTimezone("UTC");

  let dbManager;
  let container;
  let clock;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("days-household-day"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    await container.get("accountService").createAccount("Household Checking", "cash");
    await container.get("transactionService").importTransactions(
      ["date,description,amount,account,category,balance", "2026-09-04,Oakwood rent,-2000.00,Household Checking,Rent,8000.00"].join("\n"),
    );
    await dbManager.runAsync(
      "INSERT INTO forecasts (category, amount, frequency, account_type) VALUES ('Rent', -2000, 'monthly', 'cash')",
    );
    const [{ id: forecastId }] = await dbManager.allAsync("SELECT id FROM forecasts WHERE category = 'Rent'");
    const [{ id: septemberRent }] = await dbManager.allAsync("SELECT id FROM transactions WHERE date = '2026-09-04'");
    await container.get("reconciliationService").createMatch(forecastId, septemberRent, undefined, false, "2026-09");
    await container.get("userPreferenceService").setPreference("onboarding_completed", "true");
    clock = sinon.useFakeTimers({ now: LA_EVENING_OCT_4, toFake: ["Date"], shouldClearNativeTimers: true });
  });

  beforeEach(async function () {
    await dbManager.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", [HOUSEHOLD_TIME_ZONE_KEY]);
  });

  after(async function () {
    clock.restore();
    await dbManager.close();
  });

  const cashPosition = () => container.get("daysPageService").getCashStatus(MONTH, ["cash"]);

  const overdueRent = (position) => position.rows.plan.projectionExpense.filter((row) => row.label === "Rent" && row.overdue);

  it("does not call Oct 4's rent past due while it is still Oct 4 for the household", async function () {
    await container.get("householdClockService").setTimeZone("America/Los_Angeles");

    const position = await cashPosition();

    expect(position.today).to.equal("2026-10-04");
    expect(overdueRent(position)).to.deep.equal([]);
    expect(generateCashTiles(position)).not.to.include('data-testid="overdue-plan-items"');
  });

  it("uses the process zone's day when the household has no zone", async function () {
    const position = await cashPosition();

    expect(position.today).to.equal("2026-10-05");
    expect(overdueRent(position)).to.have.length(1);
    expect(generateCashTiles(position)).to.include("was due Oct 4; not matched yet");
  });

  it("lists Oct 4's rent as still to come on its day, not past due, while it is still Oct 4 for the household (#2337)", async function () {
    await container.get("householdClockService").setTimeZone("America/Los_Angeles");

    const [rent] = (await cashPosition()).rows.plan.projectionExpense;

    expect(rent).to.include({ label: "Rent", date: "2026-10-04", amount: -2000 });
    expect(rent.overdue).to.equal(undefined);
  });

  it("the Days Cash tab lists the rent still to come and says Cash now as of the household's day (#2337)", async function () {
    await container.get("householdClockService").setTimeZone("America/Los_Angeles");
    const app = express();
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use(require("../dist/routes/days").default);

    const res = await request(app).get(`/days?month=${MONTH}&tab=cash`);

    expect(res.text).to.include('data-testid="cash-tiles"');
    expect(res.text).to.include("as of Oct 4");
    expect(res.text).to.match(/cash-tile-item-date">Oct 4<[\s\S]*?cash-tile-item-name"[^>]*>Rent</);
    expect(res.text).not.to.match(/days remaining/i);
  });

  describe("on the household's last evening of October, already November on the server", function () {
    // 20:00 on Oct 31 in Los Angeles is already Nov 1 in UTC.
    const LA_EVENING_OCT_31 = new Date("2026-11-01T03:00:00Z");

    before(() => clock.setSystemTime(LA_EVENING_OCT_31));
    after(() => clock.setSystemTime(LA_EVENING_OCT_4));

    beforeEach(() => container.get("householdClockService").setTimeZone("America/Los_Angeles"));

    it("keeps October open: what is still to come, not the closed month's plan", async function () {
      const october = await container.get("daysPageService").getCashStatus(MONTH, ["cash"]);

      expect(october.cashForecastData.projectionBasis).to.equal("remaining");
    });

    it("projects November's start from October, as a month still ahead", async function () {
      const november = await container.get("daysPageService").getCashStatus("2026-11", ["cash"]);

      expect(november.projectedStart).to.include({ thisMonth: MONTH });
    });
  });

  describe("default month on the main pages", function () {
    // 20:00 on Oct 31 in Los Angeles is already Nov 1 in UTC.
    const LA_EVENING_OCT_31 = new Date("2026-11-01T03:00:00Z");
    let app;

    before(function () {
      app = express();
      app.use((req, _res, next) => {
        req.services = container;
        next();
      });
      app.use(require("../dist/routes/days").default);
      clock.setSystemTime(LA_EVENING_OCT_31);
    });

    after(function () {
      clock.setSystemTime(LA_EVENING_OCT_4);
    });

    it("opens Days on the household's month", async function () {
      await container.get("householdClockService").setTimeZone("America/Los_Angeles");

      const res = await request(app).get("/days");

      expect(res.status).to.equal(200);
      expect(res.text).to.match(/data-testid="days-month-label">October 2026</);
      expect(res.text).not.to.include('data-testid="days-month-current"');
    });

    it("opens Days on the process zone's month when the household has no zone", async function () {
      const res = await request(app).get("/days");

      expect(res.text).to.match(/data-testid="days-month-label">November 2026</);
    });

    it("names October this month and draws its last day while it is still Oct 31 for the household (#2335)", async function () {
      await container.get("householdClockService").setTimeZone("America/Los_Angeles");

      const res = await request(app).get(`/days?month=${MONTH}`);

      expect(res.text).to.match(/data-testid="days-month-relative">This month · day 31 of 31</);
    });

    it("names October last month by the process zone when the household has no zone (#2335)", async function () {
      const res = await request(app).get(`/days?month=${MONTH}`);

      expect(res.text).to.match(/data-testid="days-month-relative">Last month</);
    });

    it("lists the months that hold transactions in the picker, named from the household's month (#2335)", async function () {
      await container.get("householdClockService").setTimeZone("America/Los_Angeles");

      const res = await request(app).get(`/days/month-picker?month=${MONTH}&tab=review`);

      expect(res.status).to.equal(200);
      const options = res.text.match(/<a [^>]*data-testid="days-month-option"[\s\S]*?<\/a>/g);
      expect(options).to.have.length(1);
      expect(options[0]).to.match(/^<a href="\/days\?month=2026-09&amp;tab=review"/);
      expect(options[0]).to.include("September 2026");
      expect(options[0]).to.match(/data-testid="days-month-relative">Last month</);
      expect(options[0]).to.match(/to review</);
    });

    it("keeps a narrowed account type filter on the picker's links and ignores unknown types (#2354)", async function () {
      const res = await request(app).get(`/days/month-picker?month=${MONTH}&accountTypes=cash&accountTypes=bogus`);

      expect(res.status).to.equal(200);
      expect(res.text).to.match(/<a href="\/days\?month=2026-09&amp;accountTypes=cash"/);
      expect(res.text).not.to.include("bogus");
    });

    it("picks onto How it adds up when the chip asked for it, and ignores any other lens (#2374, #2432)", async function () {
      const mix = await request(app).get(`/days/month-picker?month=${MONTH}&lens=mix`);
      expect(mix.text).to.match(/<a href="\/api\/month\/mix\?month=2026-09"/);
      for (const other of ["charges", "cash", "bogus"]) {
        const res = await request(app).get(`/days/month-picker?month=${MONTH}&lens=${other}`);
        expect(res.text, other).to.match(/<a href="\/days\?month=2026-09"/);
      }
    });

    it("picks onto Plan items' month when its chip asked, plan months included (#2462)", async function () {
      const res = await request(app).get(`/days/month-picker?month=2027-03&lens=plan`);

      expect(res.text).to.match(/<a href="\/api\/forecasts\?month=2027-03"[^>]*aria-current="true"/);
      expect(res.text).to.match(/<a href="\/api\/forecasts\?month=2026-09"/);
    });

    it("lists the plan months the steps reach on the How it adds up picker (#2389)", async function () {
      const res = await request(app).get(`/days/month-picker?month=2027-03&lens=mix`);

      expect(res.text).to.match(/<a href="\/api\/month\/mix\?month=2027-03"[^>]*aria-current="true"/);
      expect(res.text).to.match(/<a href="\/api\/month\/mix\?month=2026-09"/);
    });

    it("falls back to the default types when none of them is known (#2354)", async function () {
      const res = await request(app).get(`/days/month-picker?month=${MONTH}&accountTypes=bogus`);

      expect(res.text).to.match(/<a href="\/days\?month=2026-09"/);
    });

    it("names the picker's months from the process zone when the household has no zone (#2335)", async function () {
      const res = await request(app).get(`/days/month-picker?month=${MONTH}`);

      expect(res.text).to.match(/data-testid="days-month-relative">2 months ago</);
    });
  });
});
