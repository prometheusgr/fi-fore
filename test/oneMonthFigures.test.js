const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { SampleHouseholdSwitch } = require("../dist/services/SampleHouseholdSwitch");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

// #2421: one month's Spent reads the same on Home, Check-in, Trends, Month in review and Outlook.
describe("one month's figures on every page (#2421)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  const month = "2026-10";
  let real;
  let services;

  before(async () => {
    real = DatabaseManager.getTestInstance(getTestDatabasePath("one-month-figures"));
    const samples = new SampleHouseholdSwitch(() => new Date(2026, 10, 20, 9));
    await samples.openSample(real, "desktop");
    services = ServiceContainer.forDatabase(samples.sampleDatabaseFor(real));
  });

  after(async () => {
    await DatabaseManager.discardSampleInstanceFor(real);
    await real.close();
    fs.rmSync(real.getDatabasePath(), { force: true });
  });

  it("Home's and Check-in's ratio card counts Spent as Trends does: Needs and Wants, savings moves left out", async () => {
    const [ratio, figures] = await Promise.all([
      services.get("homeService").getRatio(month),
      services.get("monthTrendsService").getMonthFigures([month]),
    ]);
    const trends = figures.months[0];

    expect(trends.actual).to.not.equal(null);
    expect(ratio.spent).to.equal(trends.actual.spent);
    expect(ratio.planned).to.equal(trends.plan.spent);
  });

  it("Month in review and Outlook read the same Spent as Trends", async () => {
    const [review, figures, year] = await Promise.all([
      services.get("monthReviewService").summaryOf(month),
      services.get("monthTrendsService").getMonthFigures([month]),
      services.get("monthTrendsService").getYearFigures(2026),
    ]);
    const trends = figures.months[0];
    const outlook = year.months.find((row) => row.month === month);

    expect(review.actual.spent).to.equal(trends.actual.spent);
    expect(review.plan.spent).to.equal(trends.plan.spent);
    expect(outlook.actual.spent).to.equal(trends.actual.spent);
    expect(outlook.plan.spent).to.equal(trends.plan.spent);
  });
});
