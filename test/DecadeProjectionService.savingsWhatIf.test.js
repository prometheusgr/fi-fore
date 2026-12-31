// Years out: today's Savings share and the standard, each run through the same projection (#1816).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { DecadeProjectionService } = require("../dist/services/DecadeProjectionService");
const { ProjectionSettingsRepository } = require("../dist/repositories/ProjectionSettingsRepository");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

async function projectionService(name, plan) {
  const dbManager = DatabaseManager.getTestInstance(getTestDatabasePath(name));
  await dbManager.waitUntilReady();
  const services = createTestServices(dbManager);
  const years = new DecadeProjectionService(
    new ProjectionSettingsRepository(dbManager),
    services.forecastService,
    services.accountService,
    services.scenarioService,
  );
  for (const [category, amount] of plan) {
    await services.forecastService.createForecastItem({ category, amount, frequency: "monthly" });
  }
  return { dbManager, years, services };
}

describe("DecadeProjectionService - Savings what-if (#1816)", function () {
  this.timeout(15000);

  describe("below the standard", () => {
    let ctx;

    before(async () => {
      ctx = await projectionService("savings-what-if-below", [
        ["Salary", 5000],
        ["Rent", -4300],
      ]);
      for (const key of ["investment_growth_rate", "savings_interest_rate", "inflation_rate", "income_growth_rate"]) {
        await ctx.years.updateProjectionSetting(key, 0);
      }
    });

    after(async () => {
      if (ctx) await ctx.dbManager.close();
    });

    it("reads today's share from the projection's own baseline and ends where the chart ends", async () => {
      const projection = await ctx.years.getDecadeProjection(5);
      const whatIf = ctx.years.getSavingsWhatIf(projection, 20);
      const last = projection.projections[projection.projections.length - 1];

      expect(whatIf.year).to.equal(last.year);
      expect(whatIf.today.share).to.be.closeTo(14, 1e-9);
      expect(whatIf.today.endNetWorth).to.equal(last.endNetWorth);
      expect(whatIf.relation).to.equal("below");
    });

    it("runs the standard share through the same projection", async () => {
      const projection = await ctx.years.getDecadeProjection(5);
      const whatIf = ctx.years.getSavingsWhatIf(projection, 20);

      expect(whatIf.standard.share).to.equal(20);
      expect(whatIf.yearlyDifference).to.be.closeTo(3600, 1e-6);
      expect(whatIf.standard.endNetWorth - whatIf.today.endNetWorth).to.be.closeTo(3600 * 5, 1e-6);
    });

    it("follows the growth and inflation settings like the chart", async () => {
      await ctx.years.updateProjectionSetting("inflation_rate", 3);
      const projection = await ctx.years.getDecadeProjection(5);
      const whatIf = ctx.years.getSavingsWhatIf(projection, 14);
      await ctx.years.updateProjectionSetting("inflation_rate", 0);

      expect(whatIf.standard.endNetWorth).to.be.closeTo(whatIf.today.endNetWorth, 1e-6);
      expect(whatIf.relation).to.equal("at");
    });
  });

  describe("above the standard", () => {
    let ctx;

    before(async () => {
      ctx = await projectionService("savings-what-if-above", [
        ["Salary", 5000],
        ["Rent", -3600],
      ]);
    });

    after(async () => {
      if (ctx) await ctx.dbManager.close();
    });

    it("shows the same pair the other way: today keeps more for tomorrow", async () => {
      const projection = await ctx.years.getDecadeProjection(10);
      const whatIf = ctx.years.getSavingsWhatIf(projection, 20);

      expect(whatIf.today.share).to.be.closeTo(28, 1e-9);
      expect(whatIf.relation).to.equal("above");
      expect(whatIf.yearlyDifference).to.be.closeTo(4800, 1e-6);
      expect(whatIf.today.endNetWorth).to.be.greaterThan(whatIf.standard.endNetWorth);
    });
  });

  describe("no recurring income", () => {
    let ctx;

    before(async () => {
      ctx = await projectionService("savings-what-if-no-income", [["Rent", -1000]]);
    });

    after(async () => {
      if (ctx) await ctx.dbManager.close();
    });

    it("has no share to read", async () => {
      const projection = await ctx.years.getDecadeProjection(5);
      expect(ctx.years.getSavingsWhatIf(projection, 20)).to.equal(null);
    });
  });

  describe("the standard", () => {
    let ctx;

    before(async () => {
      ctx = await projectionService("savings-what-if-standard", []);
      await ctx.services.budgetRuleService.ensureDefaultRuleExists();
    });

    after(async () => {
      if (ctx) await ctx.dbManager.close();
    });

    it("is the active rule's Savings target", async () => {
      expect(await ctx.services.budgetRuleService.getSavingsTarget()).to.equal(20);
    });
  });
});
