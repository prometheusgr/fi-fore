// GET /days computes only the open tab's section, and the Needs review pill on every tab (#2349).

const { expect } = require("chai");
const sinon = require("sinon");
const express = require("express");
const request = require("supertest");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DaysPageService } = require("../dist/services/DaysPageService");
const { ReconciliationService } = require("../dist/services/ReconciliationService");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const MONTH = "2026-03";
const pill = (html) => html.match(/data-testid="days-tab-review-count">(\d+)/)?.[1];

describe("GET /days loads only the open tab (#2349)", function () {
  let app;
  let dbManager;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("days-route-tabs"));
    await dbManager.waitUntilReady();
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(dbManager);
    const container = ServiceContainer.getInstance();
    await container.get("accountService").createAccount("Tabs Checking", "cash");
    await container.get("transactionService").importTransactions(
      [
        "date,description,amount,account,category,balance",
        "2026-02-27,February rent,-900.00,Tabs Checking,Rent,1500.00",
        "2026-03-10,Corner shop,-42.50,Tabs Checking,Groceries,1457.50",
      ].join("\n"),
    );
    await container.get("userPreferenceService").setPreference("onboarding_completed", "true");

    app = express();
    app.use(require("../dist/routes/days").default);
    app.use(require("../dist/middleware/errorHandler").errorHandler);
  });

  afterEach(() => sinon.restore());

  after(async function () {
    ServiceContainer.getInstance().clearAll();
    await dbManager.close();
  });

  function spySections() {
    return {
      cash: sinon.spy(DaysPageService.prototype, "getCashPosition"),
      categories: sinon.spy(ReconciliationService.prototype, "getCategoryReconciliation"),
    };
  }

  const cases = [
    { tab: "cash", computes: ["cash"] },
    { tab: "review", computes: [] },
    { tab: "ratio", computes: [] },
    { tab: "categories", computes: ["categories"] },
  ];

  for (const { tab, computes } of cases) {
    it(`?tab=${tab} renders its panel, the pill count, and computes ${computes.join(", ") || "no other section"}`, async function () {
      const spies = spySections();
      const response = await request(app).get(`/days?month=${MONTH}&tab=${tab}`);

      expect(response.status).to.equal(200);
      expect(response.text).to.include(`data-testid="days-panel-${tab}"`);
      expect(pill(response.text)).to.equal("1");
      expect(Object.keys(spies).filter((key) => spies[key].called)).to.deep.equal(computes);
    });
  }

  it("with no tab, opens on Needs review while it has items, without computing Cash or Categories", async function () {
    const spies = spySections();
    const response = await request(app).get(`/days?month=${MONTH}`);

    expect(response.text).to.include('data-testid="days-panel-review"');
    expect(spies.cash.called || spies.categories.called).to.equal(false);
  });
});
