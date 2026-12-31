// The month in review reconciles each month once per page load (#2678).

const fs = require("fs");
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { buildSampleHousehold } = require("../dist/services/sampleHousehold");
const { writeSampleHousehold } = require("../dist/repositories/sampleHouseholdRepository");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

const DECEMBER = { today: async () => "2026-12-14", currentMonth: async () => "2026-12" };

describe("MonthReviewService reconciliations (#2678)", function () {
  this.timeout(30000);
  pinTimezone("America/New_York");
  let db;
  let services;
  let calls;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-review-reconciliations"));
    await db.waitUntilReady();
    await writeSampleHousehold(db, buildSampleHousehold(new Date(2026, 11, 14, 9)), "2026-12-14");
    services = ServiceContainer.forDatabase(db);
    services.override("householdClockService", DECEMBER);
    const useCase = services.get("getMonthlyReconciliationUseCase");
    const execute = useCase.execute.bind(useCase);
    calls = [];
    useCase.execute = (month, ...rest) => {
      calls.push(month);
      return execute(month, ...rest);
    };
  });

  after(async () => {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  it("reconciles each month of one page load at most once", async () => {
    await services.get("monthReviewService").reviewOf("2026-11");
    const repeated = calls.filter((month, i) => calls.indexOf(month) !== i);
    expect(repeated, `months reconciled twice: ${repeated}`).to.deep.equal([]);
  });
});
