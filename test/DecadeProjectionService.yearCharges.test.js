// Years › Charges: the plan laid out month by month for one year (#2319), every charge counted (#2332).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("DecadeProjectionService - year charges (#2319)", function () {
  this.timeout(15000);
  const year = 2030;
  const reach = { first: 2029, last: 2032 };
  let db;
  let container;
  let years;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("decade-year-charges"));
    await db.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(db);
    await container.get("budgetRuleService").ensureDefaultRuleExists();
    years = container.get("decadeProjectionService");
    const scenarios = container.get("scenarioService");
    const active = await scenarios.createScenario("Raise", undefined, true, "2030-07", "2030-09");
    const inactive = await scenarios.createScenario("Sabbatical", undefined, false, "2030-01");
    const add = (input) => container.get("forecastService").createForecastItem(input);
    await add({ category: "Income", amount: 5000, frequency: "monthly", target_month: "2029-06" });
    await add({ category: "Rent", amount: -2000, frequency: "monthly", target_month: "2029-06" });
    await add({ category: "Investments", amount: -1000, frequency: "monthly", target_month: "2029-06" });
    await add({ category: "Insurance", amount: -900, frequency: "quarterly", target_month: "2030-02" });
    await add({ category: "Gym", amount: -40, frequency: "monthly", target_month: "2029-06", end_month: "2030-03" });
    await add({ category: "Laptop", amount: -1500, frequency: "once", target_month: "2030-04" });
    const phone = await add({ category: "Phone", amount: -60, frequency: "monthly", target_month: "2030-05" });
    await container.get("forecastService").cancelForecast(phone.id, "2030-05", false);
    const fee = await add({ category: "Fee", amount: -25, frequency: "monthly", target_month: "2030-10", end_month: "2030-11" });
    await container.get("forecastService").delayForecast(fee.id, "2030-10", "2030-12");
    await add({ category: "Income", amount: 500, frequency: "monthly", scenario_id: active.id });
    await add({ category: "Rent", amount: -3000, frequency: "monthly", scenario_id: inactive.id });
  });

  after(async () => {
    await db.close();
    container.clearAll();
  });

  it("lays out each month of the year with what comes in, spending and what is saved", async () => {
    const charges = await years.getYearCharges(year, reach);
    const row = (month) => charges.months.find((m) => m.month === `${year}-${month}`);

    expect(charges.year).to.equal(year);
    expect(charges.months.map((m) => m.month)).to.deep.equal(
      ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((mm) => `${year}-${mm}`),
    );
    expect(row("01")).to.deep.include({ income: 5000, spending: 2040, saved: 2960 });
    expect(row("02")).to.deep.include({ income: 5000, spending: 2940, saved: 2060 });
    expect(row("08")).to.deep.include({ income: 5500, spending: 2960, saved: 2540 });
  });

  it("counts a one-time item in the month it lands (#2332)", async () => {
    const { months } = await years.getYearCharges(year, reach);
    expect(months.find((m) => m.month === "2030-04")).to.deep.include({ income: 5000, spending: 3500, saved: 1500 });
  });

  it("leaves a cancelled occurrence out and counts a delayed one in the month it moved to (#2332)", async () => {
    const { months } = await years.getYearCharges(year, reach);
    const row = (month) => months.find((m) => m.month === `${year}-${month}`);
    expect(row("05").spending, "Phone cancelled in May").to.equal(2900);
    expect(row("06").spending, "Phone from June").to.equal(2060);
    expect(row("10").spending, "Fee delayed out of October").to.equal(2060);
    expect(row("11").spending, "Fee's own November").to.equal(2985);
    expect(row("12").spending, "October's Fee delayed into December").to.equal(2085);
  });

  it("matches the plan ratio's Month figures, which count the same charges (#2332)", async () => {
    const { months } = await years.getYearCharges(year, reach);
    const flows = await years.getPlanMonthFlows(months.map((m) => m.month));
    expect(flows).to.deep.equal(months);
  });

  it("totals the year from its months", async () => {
    const { months, total } = await years.getYearCharges(year, reach);
    const sum = (key) => months.reduce((s, m) => s + m[key], 0);

    expect(total.income).to.equal(sum("income"));
    expect(total.spending).to.equal(sum("spending"));
    expect(total.saved).to.equal(total.income - total.spending);
    expect(total.income).to.equal(5000 * 12 + 500 * 3);
  });

  it("finds a year whose only charge is a one-time item (#2332)", async () => {
    await container.get("forecastService").createForecastItem({ category: "Car", amount: -9000, frequency: "once", target_month: "2027-03" });
    try {
      expect(await years.getYearCharges(2027, { first: 2026, last: 2032 })).to.deep.include({ hasCharges: true });
    } finally {
      await db.runAsync("DELETE FROM forecasts WHERE category = 'Car'");
    }
  });

  it("steps to a neighbouring year only when it has charges and lies within reach", async () => {
    expect(await years.getYearCharges(2030, reach)).to.deep.include({ previousYear: 2029, nextYear: 2031 });
    expect(await years.getYearCharges(2029, reach)).to.deep.include({ previousYear: null, nextYear: 2030 });
    expect(await years.getYearCharges(2032, reach)).to.deep.include({ previousYear: 2031, nextYear: null });
    expect(await years.getYearCharges(2029, { first: 2028, last: 2032 })).to.deep.include({ previousYear: null });
  });

  it("steps over a year with no charges to the nearest that has some, and back toward reach", async () => {
    const wide = { first: 2026, last: 2032 };

    expect(await years.getYearCharges(2027, wide)).to.deep.include({ hasCharges: false, previousYear: null, nextYear: 2029 });
    expect(await years.getYearCharges(2036, wide)).to.deep.include({ previousYear: 2032, nextYear: null });
  });

  it("says whether the year has any charge at all", async () => {
    expect((await years.getYearCharges(2030, reach)).hasCharges).to.equal(true);
    expect((await years.getYearCharges(2028, { first: 2028, last: 2032 })).hasCharges).to.equal(false);
  });
});
