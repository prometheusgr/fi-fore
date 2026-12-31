// Month trends on the sample household, December 14 2026: the round-2 readings of #2412 (#2430).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

const THIS_MONTH = "2026-12";
const FULL_MONTHS = ["2026-09", "2026-10", "2026-11"];

describe("MonthTrendsService (#2430)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let trends;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-trends-service"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", {
      today: async () => "2026-12-14",
      currentMonth: async () => THIS_MONTH,
    });
    await services.get("monthTrendsService").setAccountTypes(["cash", "credit", "investment"]);
    trends = await services.get("monthTrendsService").getTrends(12);
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  const monthOf = (month) => trends.months.find((row) => row.month === month);
  const readingOf = (kind) => trends.readings.find((reading) => reading.kind === kind);

  describe("months", () => {
    it("runs half the range back to this month and half ahead", () => {
      expect(trends.range).to.equal(12);
      expect(trends.thisMonth).to.equal(THIS_MONTH);
      expect(trends.months.map((row) => row.month)).to.deep.equal([
        "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
        "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06",
      ]);
      expect(monthOf("2026-11").kind).to.equal("past");
      expect(monthOf("2026-12").kind).to.equal("current");
      expect(monthOf("2027-01").kind).to.equal("ahead");
    });

    it("counts money in from income categories and spent as Needs plus Wants, saved the difference", () => {
      const september = monthOf("2026-09").actual;
      expect(september.moneyIn).to.equal(5724.62);
      expect(september.spent).to.equal(3685.39);
      expect(september.saved).to.equal(2039.23);
      expect(september.savingsRate).to.be.closeTo(35.63, 0.01);
    });

    it("has no actuals for a month before the household's data, nor for a month ahead", () => {
      expect(monthOf("2026-07").actual).to.equal(null);
      expect(monthOf("2027-02").actual).to.equal(null);
    });

    it("plans every month with Year › Charges' figures", async () => {
      const years = services.get("decadeProjectionService");
      const reach = { first: 2026, last: 2027 };
      const charges = [...(await years.getYearCharges(2026, reach)).months, ...(await years.getYearCharges(2027, reach)).months];
      for (const row of trends.months) {
        const year = charges.find((month) => month.month === row.month);
        expect(row.plan, row.month).to.deep.include({ moneyIn: year.income, spent: year.spending, saved: year.saved });
      }
    });

    it("splits each month into its buckets against the 50/30/20 lines", () => {
      expect(trends.lines.map(({ bucket, line }) => [bucket, line])).to.deep.equal([["Needs", 50], ["Wants", 30], ["Savings", 20]]);
      const needs = monthOf("2026-09").split.actual.find((share) => share.bucket === "Needs");
      expect(needs.amount).to.equal(3245.67);
      expect(needs.share).to.be.closeTo(56.70, 0.01);
      expect(monthOf("2027-02").split.actual).to.equal(null);
      expect(monthOf("2027-02").split.plan.map((share) => share.bucket)).to.deep.equal(["Needs", "Wants", "Savings"]);
    });

    it("gives cash at the end of past months from balances and of this month and the months ahead from the plan", () => {
      for (const month of FULL_MONTHS) expect(monthOf(month).cashAtEnd, month).to.be.a("number");
      expect(monthOf("2026-12").cashAtEnd).to.be.a("number");
      expect(monthOf("2027-06").cashAtEnd).to.be.a("number");
      for (const row of trends.months.filter((m) => m.cashAtEnd !== null)) {
        expect(Math.round(row.cashAtEnd * 100) / 100, row.month).to.equal(row.cashAtEnd);
      }
    });
  });

  describe("readings", () => {
    it("reads spending about $175 a month above plan, three months running", () => {
      const spending = readingOf("spending");
      expect(spending.amount).to.be.closeTo(175, 1);
      expect(spending.monthsRunning).to.equal(3);
      expect(spending.since).to.equal("2026-09");
      expect(spending.text).to.equal("Spending about $175 a month above plan since September, 3 months running.");
    });

    it("reads savings steady at $2,064 a month", () => {
      const saved = readingOf("saved");
      expect(saved.amount).to.be.closeTo(2064, 1);
      expect(saved.text).to.equal("Savings steady at $2,064 a month, 36% of money in.");
    });

    it("reads money in steady at about $5,725 a month", () => {
      const moneyIn = readingOf("moneyIn");
      expect(moneyIn.amount).to.be.closeTo(5725, 5);
      expect(moneyIn.text).to.match(/^Money in steady at \$5,7\d\d a month\.$/);
    });

    it("reads February's plan spends more than comes in", () => {
      const dip = readingOf("dip");
      expect(dip.month).to.equal("2027-02");
      expect(dip.amount).to.be.closeTo(-188, 1);
      expect(dip.text).to.equal("February's plan spends $188 more than comes in.");
    });

    it("reads the bucket furthest from its line", () => {
      const split = readingOf("split");
      expect(split.text).to.match(/^Wants at \d+% of money in, below the 30% line since September, 3 months running\.$/);
    });

    it("reads cash at month end ahead", () => {
      expect(readingOf("cash").text).to.match(/^Cash at month end goes from \$[\d,]+ in December to \$[\d,]+ in June\.$/);
    });

    it("states facts only", () => {
      for (const reading of trends.readings) expect(findVoiceBreaches(reading.text), reading.text).to.deep.equal([]);
    });
  });

  describe("category drift", () => {
    it("lists the plan lines the months disagree with: over, unplanned, then under", () => {
      expect(trends.drift.map(({ category, kind, average, plan }) => [category, kind, Math.round(average), Math.round(plan)])).to.deep.equal([
        ["Groceries", "over", 707, 620],
        ["Clothing/Shoes", "unplanned", 110, 0],
        ["Hobbies", "unplanned", 52, 0],
        ["Personal Care", "unplanned", 42, 0],
        ["Restaurants", "under", 176, 260],
      ]);
    });

    it("says how long and since when, with each month's figures", () => {
      const groceries = trends.drift[0];
      expect(groceries).to.include({ bucket: "Needs", monthsRunning: 3, since: "2026-09" });
      expect(groceries.months.map((m) => m.month)).to.deep.equal(FULL_MONTHS);
      expect(groceries.months[0]).to.deep.equal({ month: "2026-09", actual: 708.11, plan: 620 });
    });

    it("leaves out a category under plan by less than the drift gap in one of the months (Fuel)", () => {
      expect(trends.drift.map((d) => d.category)).to.not.include("Gasoline/Fuel");
    });
  });

  describe("range", () => {
    it("is 12 months until the household picks one, then the one it picked", async () => {
      const service = services.get("monthTrendsService");
      expect(await service.getRange()).to.equal(12);
      await service.setRange(6);
      expect(await service.getRange()).to.equal(6);
      const six = await service.getTrends();
      expect(six.months.map((row) => row.month)).to.deep.equal(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
      await service.setRange(24);
      expect((await service.getTrends()).months).to.have.length(24);
      await service.setRange(12);
    });

    it("shows a calendar year's twelve months when given a year, whatever the range", async () => {
      const service = services.get("monthTrendsService");
      const year = await service.getTrends(undefined, 2027);
      expect(year.months.map((row) => row.month)).to.deep.equal(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`));
      expect(year.thisMonth).to.equal(THIS_MONTH);
      expect(year.months.every((row) => row.kind === "ahead")).to.equal(true);
    });

    it("refuses a range other than 6, 12 or 24 months", async () => {
      let error;
      try {
        await services.get("monthTrendsService").setRange(9);
      } catch (caught) {
        error = caught;
      }
      expect(error).to.have.property("name", "ValidationError");
    });
  });

  describe("account types (#2698)", () => {
    const NOVEMBER = "2026-11";
    let byDefault;
    let withInvestment;
    const novemberOf = (view) => view.months.find((row) => row.month === NOVEMBER).actual;
    const hobbiesIn = (view) => view.categories.find((row) => row.category === "Hobbies").months.find((cell) => cell.month === NOVEMBER).actual;
    const wantsTotal = (view) => view.wants.total;

    before(async () => {
      const service = services.get("monthTrendsService");
      await service.setAccountTypes(["cash", "credit"]);
      byDefault = await service.getTrends(12);
      await service.setAccountTypes(["cash", "credit", "investment"]);
      withInvestment = await service.getTrends(12);
    });

    it("leaves investment accounts out until the household checks Investment", async () => {
      await db.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", ["month_trends.account_types"]);
      expect(await services.get("monthTrendsService").getAccountTypes()).to.deep.equal(["cash", "credit"]);
    });

    it("counts the brokerage dividend in money in only with Investment checked", () => {
      expect(novemberOf(withInvestment).moneyIn).to.be.greaterThan(novemberOf(byDefault).moneyIn);
    });

    it("keeps a Wants charge on an investment account out of spent, the months table and Where Wants go", async () => {
      const brokerage = (await db.allAsync("SELECT id FROM accounts WHERE account_type = ?", ["investment"]))[0].id;
      await db.runAsync("INSERT INTO transactions (date, description, amount, category, account_id) VALUES (?, ?, ?, ?, ?)", ["2026-11-20", "Brokerage Craft Kit", -100, "Hobbies", brokerage]);
      const service = services.get("monthTrendsService");
      await service.setAccountTypes(["cash", "credit"]);
      const without = await service.getTrends(12);
      await service.setAccountTypes(["cash", "credit", "investment"]);
      const including = await service.getTrends(12);
      expect(novemberOf(without).spent).to.equal(novemberOf(byDefault).spent);
      expect(hobbiesIn(without)).to.equal(hobbiesIn(byDefault));
      expect(wantsTotal(without)).to.equal(wantsTotal(byDefault));
      expect(novemberOf(including).spent).to.be.closeTo(novemberOf(withInvestment).spent + 100, 0.001);
      expect(hobbiesIn(including)).to.be.closeTo(hobbiesIn(withInvestment) + 100, 0.001);
      expect(wantsTotal(including)).to.be.closeTo(wantsTotal(withInvestment) + 100, 0.001);
    });

    it("counts a charge on no account as cash, the way the rest of the app reads it", async () => {
      await db.runAsync("INSERT INTO transactions (date, description, amount, category, account_id) VALUES (?, ?, ?, ?, NULL)", ["2026-11-21", "Unlinked Craft Fair", -40, "Hobbies"]);
      const service = services.get("monthTrendsService");
      await service.setAccountTypes(["cash", "credit"]);
      const view = await service.getTrends(12);
      expect(novemberOf(view).spent).to.be.closeTo(novemberOf(byDefault).spent + 40, 0.001);
      expect(hobbiesIn(view)).to.be.closeTo(hobbiesIn(byDefault) + 40, 0.001);
      expect(wantsTotal(view)).to.be.closeTo(wantsTotal(byDefault) + 40, 0.001);
    });

    it("reads drift and the plan actions on every account, since a plan line covers them all", async () => {
      const service = services.get("monthTrendsService");
      // A month with nothing on the picked accounts still counts toward a drift run.
      await db.runAsync("DELETE FROM transactions WHERE date LIKE ? AND account_id IN (SELECT id FROM accounts WHERE account_type = ?)", ["2026-10%", "investment"]);
      const cashOnly = await service.getTrends(12, undefined, ["cash"]);
      const every = await service.getTrends(12, undefined, ["cash", "credit", "investment"]);
      expect(cashOnly.drift).to.deep.equal(every.drift);
      expect((await service.getTrends(12, undefined, ["investment"])).drift).to.deep.equal(every.drift);
      const shown = cashOnly.categories.filter((row) => row.action);
      expect(shown).to.not.be.empty;
      for (const row of shown) {
        const household = every.categories.find((candidate) => candidate.category === row.category);
        expect([row.action, row.drift]).to.deep.equal([household.action, household.drift]);
      }
      expect(novemberOf(cashOnly).spent).to.be.lessThan(novemberOf(every).spent);
    });

    it("counts a month with only income toward drift, whatever the pick", async () => {
      await db.runAsync("DELETE FROM transactions WHERE date LIKE ? AND amount < 0", ["2026-10%"]);
      const service = services.get("monthTrendsService");
      const every = await service.getTrends(12, undefined, ["cash", "credit", "investment"]);
      expect((await service.getTrends(12, undefined, ["investment"])).drift).to.deep.equal(every.drift);
    });

    it("reads a month with nothing on the picked accounts as zero, not as a month without data", async () => {
      const credit = await services.get("monthTrendsService").getTrends(12, undefined, ["credit"]);
      const october = credit.months.find((row) => row.month === "2026-10");
      expect(october.actual).to.not.equal(null);
      expect(october.actual.spent).to.equal(0);
    });

    it("counts the same months whatever the pick, even one that nets to nothing on every account", async () => {
      const ids = Object.fromEntries((await db.allAsync("SELECT name, id FROM accounts")).map((row) => [row.name, row.id]));
      await db.runAsync("INSERT INTO transactions (date, description, amount, category, account_id) VALUES (?, ?, ?, ?, ?)", ["2026-08-10", "Card Grocer", -100, "Groceries", ids["Rewards Card"]]);
      await db.runAsync("INSERT INTO transactions (date, description, amount, category, account_id) VALUES (?, ?, ?, ?, ?)", ["2026-08-12", "Grocer Refund", 100, "Groceries", ids["Everyday Checking"]]);
      const service = services.get("monthTrendsService");
      const august = async (types) => (await service.getTrends(12, undefined, types)).months.find((row) => row.month === "2026-08").actual;
      expect(await august(["cash", "credit", "investment"])).to.equal(null);
      expect(await august(["credit"])).to.equal(null);
    });

    it("refuses a pick with no account type", async () => {
      let error;
      try {
        await services.get("monthTrendsService").setAccountTypes(["savings"]);
      } catch (caught) {
        error = caught;
      }
      expect(error).to.have.property("name", "ValidationError");
    });
  });
});
