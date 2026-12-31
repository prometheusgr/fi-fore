const fs = require("fs");
const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { SampleHouseholdSwitch } = require("../dist/services/SampleHouseholdSwitch");
const { generateCashTiles } = require("../dist/views/days/CashTiles");
const { renderCashBreakdown } = require("../dist/views/days/CashBreakdown");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");

// The sample's Days › Cash shows every trust state, whatever day it is opened on (#1994).
describe("sample household trust states on Days", function () {
  this.timeout(60000);
  pinTimezone("America/New_York");

  for (const [year, month, day] of [[2026, 11, 3], [2026, 11, 20], [2026, 12, 30]]) {
    describe(`opened on ${year}-${month}-${day}`, () => {
      const monthKey = `${year}-${String(month).padStart(2, "0")}`;
      let real;
      let samples;
      let clock;
      let days;
      let status;
      let section;
      let planBreakdown;

      before(async () => {
        const now = new Date(year, month - 1, day, 9);
        clock = sinon.useFakeTimers({ now, toFake: ["Date"], shouldClearNativeTimers: true });
        real = DatabaseManager.getTestInstance(getTestDatabasePath(`sample-trust-${monthKey}-${day}`));
        samples = new SampleHouseholdSwitch(() => new Date());
        await samples.openSample(real, "desktop");
        days = ServiceContainer.forDatabase(samples.sampleDatabaseFor(real)).get("daysPageService");
        status = await days.getCashStatus(monthKey);
        section = generateCashTiles(status);
        planBreakdown = renderCashBreakdown(await days.getCashStatusBreakdown(monthKey, "remaining-expense"));
      });

      after(async () => {
        clock.restore();
        await DatabaseManager.discardSampleInstanceFor(real);
        await real.close();
        fs.rmSync(real.getDatabasePath(), { force: true });
      });

      it("has one stale imported account", () => {
        expect(status.freshness.stale.map((a) => [a.accountName, a.kind, a.linked])).to.deep.equal([["Rainy Day Savings", "old", false]]);
        expect(section).to.include('data-testid="cash-stale"');
      });

      it("has one bank gap line", () => {
        expect(status.cashGaps.map((g) => g.accountName)).to.deep.equal(["Everyday Checking"]);
        expect(section).to.include('data-testid="cash-gap"');
      });

      it("has one pending charge", () => {
        expect(status.pendingSpend.map((p) => [p.accountName, p.count])).to.deep.equal([["Everyday Checking", 1]]);
        expect(section).to.include('data-testid="pending-spend"');
      });

      it("has the card payment on its inferred day", () => {
        expect(status.cardPayments.map((p) => [p.cardName, p.date])).to.deep.equal([["Rewards Card", `${monthKey}-25`]]);
        expect(planBreakdown).to.include('data-kind="card-payment"');
      });

      it("has an overdue plan item: the gym fee, past its day with nothing matched", () => {
        const overdue = [...status.rows.plan.projectionExpense, ...status.rows.plan.projectionIncome].filter((row) => row.overdue && row.kind === "item");
        expect(overdue.map((row) => row.label)).to.include("Gym membership");
        expect(planBreakdown).to.include('data-overdue="true"');
      });
    });
  }
});
