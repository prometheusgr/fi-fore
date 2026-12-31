const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DaysPageService } = require("../dist/services/DaysPageService");
const { CardPaymentPatternService } = require("../dist/services/CardPaymentPatternService");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { getCurrentMonth } = require("../dist/utils/dateUtils");
const sinon = require("sinon");
const { countMonthNeedsReview } = require("../dist/services/needsReviewGroups");

const MONTH = "2026-03";
const ACCOUNT_TYPES = ["cash", "credit"];

describe("DaysPageService (#1635)", function () {
  let dbManager;
  let container;
  let daysPage;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("days-page-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    daysPage = container.get("daysPageService");

    await container.get("accountService").createAccount("Days Checking", "cash");
    await container.get("transactionService").importTransactions(
      [
        "date,description,amount,account,category,balance",
        "2026-02-27,February rent,-900.00,Days Checking,Rent,1500.00",
        "2026-03-10,Corner shop,-42.50,Days Checking,Groceries,1457.50",
      ].join("\n"),
    );
  });

  after(async function () {
    await dbManager.close();
  });

  it("is registered in the service container", function () {
    expect(daysPage).to.be.instanceOf(DaysPageService);
  });

  describe("getMonthReviews (#2354)", function () {
    it("counts only the account types it is given", async function () {
      const march = (reviews) => reviews.find((review) => review.month === MONTH);
      const all = march(await daysPage.getMonthReviews());
      const credit = march(await daysPage.getMonthReviews(["credit"]));

      expect(all.unmatchedTransactions.length).to.be.greaterThan(0);
      expect(credit.unmatchedTransactions).to.have.length(0);
    });
  });

  describe("getPageData", function () {
    it("builds match evidence only when Needs Review may render (#2383)", async function () {
      const spy = sinon.spy(container.get("reconciliationService"), "generateShownMatchSuggestions");
      try {
        for (const tab of ["cash", "categories", "review", undefined]) await daysPage.getPageData(MONTH, ACCOUNT_TYPES, tab);
        expect(spy.getCalls().map((c) => c.args[3]?.withEvidence)).to.deep.equal([false, false, true, true]);
        spy.resetHistory();
        await daysPage.countReview(MONTH);
        expect(spy.getCalls().map((c) => c.args[3]?.withEvidence)).to.deep.equal([false]);
      } finally {
        spy.restore();
      }
    });

    it("assembles the month the page shows", async function () {
      const data = await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "cash");
      expect(data.currentMonth).to.equal(MONTH);
      expect(data.accountTypes).to.deep.equal(ACCOUNT_TYPES);
      expect(data.reconciliation).to.be.an("object");
      expect(data.categories).to.be.an("array");
      expect(data.scenarios).to.be.an("array");
    });

    it("gives Categories each category's actual, forecast and variance", async function () {
      const data = await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "categories");
      expect(data.categoryReconciliation.map((c) => c.actual_total)).to.include(-42.5);
      expect(data.incomeReconciliation).to.be.an("array");
    });

    it("carries the cash position the Cash tab shows", async function () {
      const data = await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "cash");
      expect(data.accountBalances.cash).to.include.keys("actual", "forecast");
      expect(data.cashChurnData.outflowCount).to.equal(1);
      expect(data).to.have.property("priorMonthCashBalance");
      expect(data.cashForecastData).to.include.keys("incomeTotal", "expenseTotal");
    });

    it("gives the month range the picker steps through on every tab", async function () {
      for (const tab of ["cash", "review", "ratio", "categories"]) {
        expect((await daysPage.getPageData(MONTH, ACCOUNT_TYPES, tab)).monthRange).to.deep.include({ earliest: "2026-02" });
      }
    });
  });

  describe("getPageData loads only the open tab's data (#2349)", function () {
    let spies;

    beforeEach(function () {
      spies = {
        cash: sinon.spy(daysPage, "getCashPosition"),
        categories: sinon.spy(container.get("reconciliationService"), "getCategoryReconciliation"),
        income: sinon.spy(container.get("reconciliationService"), "getIncomeCategoryReconciliation"),
        pastCharges: sinon.spy(container.get("matchingService"), "getPastCharges"),
      };
    });

    afterEach(() => sinon.restore());

    const called = () => Object.keys(spies).filter((key) => spies[key].called);

    it("Cash computes the cash position and skips Categories and Needs review's history", async function () {
      await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "cash");
      expect(called()).to.deep.equal(["cash"]);
    });

    it("Needs review computes each plan item's past charges and nothing of Cash or Categories", async function () {
      const data = await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "review");
      expect(called()).to.deep.equal(["pastCharges"]);
      expect(data.pastCharges).to.be.instanceOf(Map);
    });

    it("Needs review counts the month's charges with no category, over the month's dates (#2425)", async function () {
      const count = sinon.stub(container.get("categoryRuleService"), "uncategorizedCount").resolves(4);
      const data = await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "review");
      expect(count.calledOnceWith("2026-03-01", "2026-03-31")).to.equal(true);
      expect(data.uncategorizedCount).to.equal(4);
    });

    it("Categories computes its spending and income rows and nothing of Cash", async function () {
      await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "categories");
      expect(called()).to.include.members(["categories", "income"]).and.not.include("cash");
    });

    it("Ratio loads its card lazily, so the page computes none of the sections", async function () {
      await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "ratio");
      expect(called()).to.deep.equal([]);
    });

    it("with no tab, opens on Needs review while it has items and loads only that", async function () {
      const data = await daysPage.getPageData(MONTH, ACCOUNT_TYPES);
      expect(data.reviewCount).to.be.greaterThan(0);
      expect(called()).to.deep.equal(["pastCharges"]);
    });

    it("counts Needs review on every tab, as Home does, so the tab's pill is right wherever it opens", async function () {
      const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(MONTH, ACCOUNT_TYPES);
      const expected = countMonthNeedsReview(
        reconciliation,
        await container.get("reconciliationService").generateShownMatchSuggestions(MONTH, ACCOUNT_TYPES, reconciliation),
        await container.get("surpriseService").getOffAmount(reconciliation),
      );
      expect(expected).to.be.greaterThan(0);
      for (const tab of ["cash", "review", "ratio", "categories"]) {
        expect((await daysPage.getPageData(MONTH, ACCOUNT_TYPES, tab)).reviewCount, tab).to.equal(expected);
      }
    });
  });

  describe("getCashPosition", function () {
    it("matches the cash position the full page shows", async function () {
      const page = await daysPage.getPageData(MONTH, ACCOUNT_TYPES, "cash");
      const cash = await daysPage.getCashPosition(MONTH, ACCOUNT_TYPES, page.reconciliation);

      expect(cash.accountBalances).to.deep.equal(page.accountBalances);
      expect(cash.priorMonthCashBalance).to.equal(page.priorMonthCashBalance);
      expect(cash.cashChurnData).to.deep.equal(page.cashChurnData);
      expect(cash.cashForecastData).to.deep.equal(page.cashForecastData);
      expect(cash.projectedStart).to.deep.equal(page.projectedStart);
    });
  });

  describe("card payment inference (#2089)", function () {
    afterEach(() => sinon.restore());

    it("loads the projection bases once for one cash position", async function () {
      const page = await daysPage.getPageData(getCurrentMonth(), ACCOUNT_TYPES);
      const loads = sinon.spy(CardPaymentPatternService.prototype, "loadProjectionBases");

      await daysPage.getCashPosition(getCurrentMonth(), ACCOUNT_TYPES, page.reconciliation);

      expect(loads.callCount).to.equal(1);
    });

    it("loads them again for the next cash position, so a stale result never outlives its load", async function () {
      const page = await daysPage.getPageData(getCurrentMonth(), ACCOUNT_TYPES);
      const loads = sinon.spy(CardPaymentPatternService.prototype, "loadProjectionBases");

      await daysPage.getCashPosition(getCurrentMonth(), ACCOUNT_TYPES, page.reconciliation);
      await daysPage.getCashPosition(getCurrentMonth(), ACCOUNT_TYPES, page.reconciliation);

      expect(loads.callCount).to.equal(2);
    });
  });

  describe("getCashStatus (#1286)", function () {
    it("is Days' Cash Status for the month on the default account types, so Home shows the same numbers", async function () {
      const defaults = ["cash", "credit", "investment"];
      const page = await daysPage.getPageData(MONTH, defaults, "cash");
      const status = await daysPage.getCashStatus(MONTH);

      expect(status.currentMonth).to.equal(MONTH);
      expect(status.accountTypes).to.deep.equal(defaults);
      expect(status.accountBalances).to.deep.equal(page.accountBalances);
      expect(status.priorMonthCashBalance).to.equal(page.priorMonthCashBalance);
      expect(status.cashChurnData).to.deep.equal(page.cashChurnData);
      expect(status.cashForecastData).to.deep.equal(page.cashForecastData);
      expect(status.projectedStart).to.deep.equal(page.projectedStart);
    });
  });
  describe("a future month's projected start (#1911)", function () {
    const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");

    before(async function () {
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type) VALUES ('Salary', 500, 'monthly', 'cash')",
      );
    });

    after(async function () {
      await dbManager.runAsync("DELETE FROM forecasts WHERE category = 'Salary'");
    });

    async function projectedStartOf(month) {
      const reconciliation = await container.get("reconciliationService").getMonthlyReconciliation(month, ["cash"]);
      return (await daysPage.getCashPosition(month, ["cash"], reconciliation)).projectedStart;
    }

    it("starts from today's cash, not from a balance that already holds the months between", async function () {
      const todayCash = (await container.get("accountService").getBalanceTotalsByType()).cash;
      const threeAhead = await projectedStartOf(addMonths(getCurrentMonth(), 3));

      expect(threeAhead.todayCash).to.equal(todayCash);
    });

    it("moves by one month's plan for each month further out", async function () {
      const twoAhead = await projectedStartOf(addMonths(getCurrentMonth(), 2));
      const threeAhead = await projectedStartOf(addMonths(getCurrentMonth(), 3));

      expect(threeAhead.startingCash - twoAhead.startingCash).to.equal(500);
    });
  });
});
