const fs = require("fs");
const { expect } = require("chai");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { findOffAmount, DEFAULT_OFF_AMOUNT_PERCENT } = require("../dist/services/SurpriseService");

// The reconciliation month (2026-10) is over when the household is in 2026-11.
const CLOSED = "2026-11";
const OPEN = "2026-10";

function reconciliation(overrides = {}) {
  return {
    month: "2026-10",
    forecast_items: [],
    unmatched_forecasts: [],
    unmatched_transactions: [],
    ...overrides,
  };
}

function matched(overrides = {}) {
  return {
    forecast_id: 1,
    category: "Electric",
    forecasted_amount: -110,
    actual_amount: -148,
    frequency: "monthly",
    forecast_type: "transaction",
    occurrence_month: "2026-10",
    is_matched: true,
    ...overrides,
  };
}

describe("findOffAmount (#503, #1428)", () => {
  it("flags a matched charge more than the threshold above plan", () => {
    const [surprise] = findOffAmount(reconciliation({ forecast_items: [matched()] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise).to.include({ kind: "off-amount", label: "Electric", amount: -148, difference: 38, forecastId: 1 });
  });

  it("carries the plan amount and the matched charge's facts for its Needs Review row (#2338)", () => {
    const [surprise] = findOffAmount(
      reconciliation({
        forecast_items: [
          matched({
            transaction_date: "2026-10-06",
            transaction_description: "SHELL OIL 5741",
            transaction_account: "Chase Sapphire",
            account_type: "credit",
          }),
        ],
      }),
      DEFAULT_OFF_AMOUNT_PERCENT,
      CLOSED,
    );
    expect(surprise).to.include({
      planned: -110,
      category: "Electric",
      date: "2026-10-06",
      description: "SHELL OIL 5741",
      account: "Chase Sapphire",
    });
  });

  it("flags a matched charge more than the threshold below plan, as a negative difference", () => {
    const [surprise] = findOffAmount(
      reconciliation({ forecast_items: [matched({ actual_amount: -90 })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise).to.include({ kind: "off-amount", difference: -20 });
  });

  it("compares magnitudes, so income below plan reads below", () => {
    const [surprise] = findOffAmount(
      reconciliation({ forecast_items: [matched({ category: "Pay", forecasted_amount: 2000, actual_amount: 1700 })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise).to.include({ difference: -300 });
  });

  it("leaves a charge within the threshold alone", () => {
    const surprises = findOffAmount(
      reconciliation({ forecast_items: [matched({ actual_amount: -120 })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprises).to.deep.equal([]);
  });

  it("leaves a charge exactly at the threshold alone", () => {
    const surprises = findOffAmount(
      reconciliation({ forecast_items: [matched({ forecasted_amount: -100, actual_amount: -110 })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprises).to.deep.equal([]);
  });

  it("names a plan item by its notes when it has them, like Coming up", () => {
    const [surprise] = findOffAmount(
      reconciliation({ forecast_items: [matched({ category: "Utilities", notes: " Electric " })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise.label).to.equal("Electric");
  });

  it("leaves cent amounts exactly at the threshold alone despite float division", () => {
    const surprises = findOffAmount(
      reconciliation({ forecast_items: [matched({ forecasted_amount: -13.7, actual_amount: -15.07 })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprises).to.deep.equal([]);
  });

  it("reads a refund against an expense plan as below plan, not on plan", () => {
    const [surprise] = findOffAmount(
      reconciliation({ forecast_items: [matched({ forecasted_amount: -100, actual_amount: 100 })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise).to.include({ kind: "off-amount", difference: -200 });
  });

  it("follows the household's threshold", () => {
    const surprises = findOffAmount(reconciliation({ forecast_items: [matched()] }), 50, CLOSED);
    expect(surprises).to.deep.equal([]);
  });

  it("leaves an accepted (reviewed) amount alone", () => {
    const surprises = findOffAmount(
      reconciliation({ forecast_items: [matched({ reviewed: true })] }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprises).to.deep.equal([]);
  });

  it("leaves category budgets and unplanned-zero items alone", () => {
    const surprises = findOffAmount(
      reconciliation({
        forecast_items: [
          matched({ forecast_type: "category" }),
          matched({ forecast_id: 9, forecasted_amount: 0 }),
        ],
      }), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprises).to.deep.equal([]);
  });
});

describe("SurpriseService (#503, #1428)", () => {
  let dbManager;
  let dbPath;
  let service;
  const run = (sql, params = []) => dbManager.runAsync(sql, params);

  before(async () => {
    dbPath = getTestDatabasePath("surprise-service");
    dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    service = ServiceContainer.forDatabase(dbManager).get("surpriseService");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {
      // Windows may still hold the file; the cleanup script sweeps it later.
    }
  });

  beforeEach(async () => {
    await run("DELETE FROM reconciliation_matches");
    await run("DELETE FROM forecasts");
    await run("DELETE FROM transactions");
    await run("DELETE FROM user_preferences WHERE preference_key = 'surprise_off_amount_percent'");
  });

  it("defaults the off-amount threshold to 10%", async () => {
    expect(await service.getOffAmountPercent()).to.equal(10);
  });

  it("stores a new threshold and reads it back on the next call", async () => {
    await service.setOffAmountPercent(25);
    expect(await service.getOffAmountPercent()).to.equal(25);
  });

  it("rejects a threshold outside 1 to 100", async () => {
    for (const bad of [0, 101, 2.5, Number.NaN]) {
      let thrown = null;
      try {
        await service.setOffAmountPercent(bad);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, `threshold ${bad}`).to.be.an("error");
    }
    expect(await service.getOffAmountPercent()).to.equal(10);
  });


  it("finds off-amount charges at the default threshold", async () => {
    const [surprise] = await service.getOffAmount(reconciliation({ forecast_items: [matched()] }));
    expect(surprise).to.include({ kind: "off-amount", difference: 38 });
  });

  it("uses the stored threshold when finding off-amount charges", async () => {
    await service.setOffAmountPercent(50);
    const surprises = await service.getOffAmount(reconciliation({ forecast_items: [matched()] }));
    expect(surprises).to.deep.equal([]);
  });

  it("reads the open month from the household clock (#2310)", async () => {
    const month = await ServiceContainer.forDatabase(dbManager).get("householdClockService").currentMonth();
    const budgetFor = (m) => ({
      forecast: { forecast_id: 7, category: "Groceries", forecasted_amount: -500, frequency: "monthly", forecast_type: "category", occurrence_month: m, is_matched: false },
      transactions: [],
      forecastAmount: -500,
      actualTotal: -100,
      transactionCount: 2,
    });
    const running = await service.getOffAmount(reconciliation({ month, category_forecast_aggregations: [budgetFor(month)] }));
    const closed = await service.getOffAmount(reconciliation({ month: "2020-01", category_forecast_aggregations: [budgetFor("2020-01")] }));
    expect(running).to.deep.equal([]);
    expect(closed).to.have.length(1);
  });
});

describe("findOffAmount category budgets (#1330)", () => {
  function budget(overrides = {}, actualTotal = -612, transactionCount = 5) {
    return {
      forecast: {
        forecast_id: 7,
        category: "Groceries",
        forecasted_amount: -500,
        frequency: "monthly",
        forecast_type: "category",
        occurrence_month: "2026-10",
        is_matched: false,
        ...overrides,
      },
      transactions: [],
      forecastAmount: overrides.forecasted_amount ?? -500,
      actualTotal,
      transactionCount,
    };
  }
  const withBudgets = (...aggregations) => reconciliation({ category_forecast_aggregations: aggregations });

  it("flags a budget whose month total runs above it", () => {
    const [surprise] = findOffAmount(withBudgets(budget()), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise).to.include({ kind: "off-amount", label: "Groceries", amount: -612, difference: 112, forecastId: 7 });
  });

  it("flags a budget whose month total runs below it", () => {
    const [surprise] = findOffAmount(withBudgets(budget({}, -300)), DEFAULT_OFF_AMOUNT_PERCENT, CLOSED);
    expect(surprise).to.include({ amount: -300, difference: -200 });
  });

  it("leaves a budget below plan alone while the month is open (#2310)", () => {
    expect(findOffAmount(withBudgets(budget({}, -300)), DEFAULT_OFF_AMOUNT_PERCENT, OPEN)).to.deep.equal([]);
  });

  it("still flags a budget above plan while the month is open (#2310)", () => {
    const [surprise] = findOffAmount(withBudgets(budget()), DEFAULT_OFF_AMOUNT_PERCENT, OPEN);
    expect(surprise).to.include({ label: "Groceries", difference: 112 });
  });

  it("still flags an income budget above plan while the month is open (#2310)", () => {
    const [surprise] = findOffAmount(withBudgets(budget({ forecasted_amount: 500 }, 612)), DEFAULT_OFF_AMOUNT_PERCENT, OPEN);
    expect(surprise).to.include({ difference: 112 });
  });

  it("leaves an income budget below plan alone while the month is open (#2310)", () => {
    expect(findOffAmount(withBudgets(budget({ forecasted_amount: 500 }, 300)), DEFAULT_OFF_AMOUNT_PERCENT, OPEN)).to.deep.equal([]);
  });

  it("still flags a matched charge below plan while the month is open (#2310)", () => {
    const [surprise] = findOffAmount(reconciliation({ forecast_items: [matched({ actual_amount: -60 })] }), DEFAULT_OFF_AMOUNT_PERCENT, OPEN);
    expect(surprise).to.include({ difference: -50 });
  });

  it("treats a month ahead of the household's today as open (#2310)", () => {
    expect(findOffAmount(withBudgets(budget({}, -300)), DEFAULT_OFF_AMOUNT_PERCENT, "2026-09")).to.deep.equal([]);
  });

  it("leaves a budget exactly at the threshold alone", () => {
    expect(findOffAmount(withBudgets(budget({}, -550)), DEFAULT_OFF_AMOUNT_PERCENT)).to.deep.equal([]);
  });

  it("leaves a reviewed budget alone", () => {
    expect(findOffAmount(withBudgets(budget({ reviewed: true })), DEFAULT_OFF_AMOUNT_PERCENT)).to.deep.equal([]);
  });

  it("leaves a budget with no spending yet alone", () => {
    expect(findOffAmount(withBudgets(budget({}, 0, 0)), DEFAULT_OFF_AMOUNT_PERCENT)).to.deep.equal([]);
  });

  it("leaves a delayed or cancelled budget alone", () => {
    const delayed = budget({ delayed_to: "2026-11" });
    const cancelled = budget({ cancelled: true });
    expect(findOffAmount(withBudgets(delayed, cancelled), DEFAULT_OFF_AMOUNT_PERCENT)).to.deep.equal([]);
  });

  it("lists budgets with matched charges, largest first", () => {
    const smaller = budget({ forecast_id: 8, category: "Fun", forecasted_amount: -100 }, -150);
    const surprises = findOffAmount(
      reconciliation({ forecast_items: [matched()], category_forecast_aggregations: [smaller, budget()] }),
      DEFAULT_OFF_AMOUNT_PERCENT,
    );
    expect(surprises.map((s) => s.label)).to.deep.equal(["Groceries", "Fun", "Electric"]);
  });
});
