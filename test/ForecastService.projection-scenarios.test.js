// Scenario forecasts in projected balances (#445, #449).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ForecastService - scenario forecasts in balance projection", () => {
  let dbManager;
  let forecastService;
  let accountService;
  let scenarioService;
  let forecastRepo;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("forecast-projection-scenarios"),
    );
    ({ forecastService, accountService, scenarioService, forecastRepo } =
      createTestServices(dbManager));
    await accountService.createAccount("Projection Checking", "cash");
    await accountService.createAccount("Projection Card", "credit");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("UPDATE scenarios SET is_active = 0");
    for (const f of await forecastService.getAllForecastItems()) {
      await forecastService.deleteForecastItem(f.id);
    }
  });

  const scenarioItem = async ({
    active = true,
    accountType = "cash",
    endMonth,
  } = {}) => {
    const scenario = await scenarioService.createScenario(
      `Scenario ${Date.now()}-${Math.random()}`,
      "",
      active,
      "2026-03",
      null,
    );
    return forecastService.createForecastItem(
      { category: "Scenario Spend", amount: -100, frequency: "monthly", target_month: "2026-03", scenario_id: scenario.id, forecast_type: "transaction", account_type: accountType, end_month: endMonth },
    );
  };

  const typeNets = async (accountType, months, includeScenarios = true) => {
    const projection = await forecastService.getForecastProjection(months, "2026-03", includeScenarios);
    const nets = projection.monthlyNetForecastByType[accountType] ?? {};
    return projection.months.map((month) => nets[month] ?? 0);
  };

  const balanceChanges = async (accountType, includeScenarios = true) => {
    let running = 0;
    return (await typeNets(accountType, 2, includeScenarios)).map((net) => (running += net));
  };

  it("counts a type's plan once however many accounts share the type (#1782)", async () => {
    const savings = await accountService.createAccount("Projection Savings", "cash");
    await forecastRepo.create("Groceries", -100, "monthly", undefined, "2026-03");

    const projection = await forecastService.getForecastProjection(2, "2026-03", false);
    await accountService.deleteAccount(savings.accountId);
    const cashAccounts = projection.accountProjections.filter((a) => a.accountType === "cash");

    expect(cashAccounts).to.have.lengthOf(2);
    for (const account of cashAccounts) {
      expect(account).to.not.have.property("monthlyBalances");
    }
    expect(projection.monthlyNetForecastByType.cash).to.deep.equal({ "2026-03": -100, "2026-04": -100 });
  });

  it("counts an active scenario's forecast once", async () => {
    await scenarioItem();

    expect(await balanceChanges("cash")).to.deep.equal([
      -100, -200,
    ]);
  });

  it("ignores an inactive scenario's forecast", async () => {
    await scenarioItem({ active: false });

    expect(await balanceChanges("cash")).to.deep.equal([0, 0]);
  });

  it("leaves scenario forecasts out when scenarios are excluded", async () => {
    await scenarioItem();

    expect(await balanceChanges("cash", false)).to.deep.equal([
      0, 0,
    ]);
  });

  it("applies a credit scenario forecast to credit balances only", async () => {
    await scenarioItem({ accountType: "credit" });

    expect(await balanceChanges("cash")).to.deep.equal([0, 0]);
    expect(await balanceChanges("credit")).to.deep.equal([-100, -200]);
  });

  it("stops a scenario forecast after its own end month", async () => {
    await scenarioItem({ endMonth: "2026-03" });

    expect(await balanceChanges("cash")).to.deep.equal([
      -100, -100,
    ]);
  });

  describe("regular items without a target month (#461)", () => {
    const sevenMonthChanges = () => typeNets("cash", 7, false);

    it("applies a quarterly item every third month from the base month", async () => {
      await forecastRepo.create("Quarterly Fee", -90, "quarterly");

      expect(await sevenMonthChanges()).to.deep.equal([
        -90, 0, 0, -90, 0, 0, -90,
      ]);
    });

    it("applies a yearly item once a year from the base month", async () => {
      await forecastRepo.create("Yearly Fee", -120, "yearly");

      expect(await sevenMonthChanges()).to.deep.equal([-120, 0, 0, 0, 0, 0, 0]);
    });

    it("never applies a one-time item", async () => {
      await forecastRepo.create("Legacy One-Off", -500, "once");

      expect(await sevenMonthChanges()).to.deep.equal([0, 0, 0, 0, 0, 0, 0]);
    });
  });
});
