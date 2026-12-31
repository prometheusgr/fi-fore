const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #1143: one label's spent, planned and remaining over a date range, and the transactions behind them.
describe("LabelReportService (#1143)", function () {
  this.timeout(30000);

  const YEAR = { from: "2026-01-01", to: "2026-12-31" };
  let dbManager;
  let container;
  let labels;
  let reports;

  const addTransaction = async (description, amount, date = "2026-03-05") => {
    const [row] = await dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES (?, ?, ?, 'Home') RETURNING id",
      [date, description, amount],
    );
    return row.id;
  };

  const addPlanItem = (input) =>
    container.get("forecastService").createForecastItem({ category: "Home", frequency: "monthly", target_month: "2026-01", ...input });

  const match = (forecastId, transactionId) =>
    container.get("reconciliationRepository").createMatch(forecastId, transactionId, "manual", undefined, undefined, "2026-03");

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("label-report-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    labels = container.get("labelService");
    reports = container.get("labelReportService");
  });

  afterEach(async () => {
    await dbManager.close();
  });

  it("totals what the label's transactions spent in the range, oldest first", async () => {
    const lumber = await addTransaction("Lumber yard", -250.5, "2026-03-05");
    const paint = await addTransaction("Paint store", -49.5, "2026-02-01");
    const other = await addTransaction("Groceries", -80, "2026-03-06");
    const lastYear = await addTransaction("Old tiles", -999, "2025-12-31");
    for (const id of [lumber, paint, lastYear]) await labels.setTransactionLabels(id, ["Renovation"]);
    await labels.setTransactionLabels(other, ["Food"]);

    const report = await reports.report("renovation", YEAR);
    expect(report.label).to.equal("Renovation");
    expect(report.transactions.map((t) => t.description)).to.deep.equal(["Paint store", "Lumber yard"]);
    expect(report.totals.spent).to.equal(300);
  });

  it("has no planned or remaining figure when no plan item carries the label", async () => {
    await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
    const report = await reports.report("Renovation", YEAR);
    expect(report.planLines).to.deep.equal([]);
    expect(report.totals).to.deep.equal({ spent: 250, planned: null, remaining: null, moneyIn: 0, plannedIn: null });
  });

  it("counts a refund against what was spent", async () => {
    await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
    await labels.setTransactionLabels(await addTransaction("Lumber yard refund", 40), ["Renovation"]);
    expect((await reports.report("Renovation", YEAR)).totals.spent).to.equal(210);
  });

  it("plans each occurrence the range holds and leaves the rest as remaining", async () => {
    const monthly = await addPlanItem({ amount: -100, title: "Contractor" });
    const once = await addPlanItem({ amount: -500, frequency: "once", target_month: "2026-06", title: "Windows" });
    const nextYear = await addPlanItem({ amount: -700, frequency: "once", target_month: "2027-02", title: "Roof" });
    for (const item of [monthly, once, nextYear]) await labels.setForecastLabels(item.id, ["Renovation"]);
    await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);

    const report = await reports.report("Renovation", { from: "2026-03-01", to: "2026-08-31" });
    expect(report.planLines.map((line) => [line.name, line.occurrences, line.total])).to.deep.equal([
      ["Contractor", 6, -600],
      ["Windows", 1, -500],
    ]);
    expect(report.totals).to.deep.equal({ spent: 250, planned: 1100, remaining: 850, moneyIn: 0, plannedIn: null });
  });

  it("plans what the plan holds after cancellations and delays", async () => {
    const monthly = await addPlanItem({ amount: -100, title: "Contractor" });
    const yearly = await addPlanItem({ amount: -300, frequency: "yearly", target_month: "2025-12", title: "Inspection" });
    for (const item of [monthly, yearly]) await labels.setForecastLabels(item.id, ["Renovation"]);
    await dbManager.runAsync("INSERT INTO forecast_cancellations (forecast_id, cancelled_month, is_permanent) VALUES (?, '2026-05', 1)", [monthly.id]);
    await dbManager.runAsync("INSERT INTO forecast_delays (forecast_id, from_month, to_month) VALUES (?, '2025-12', '2026-01')", [yearly.id]);

    const report = await reports.report("Renovation", YEAR);
    expect(report.planLines.map((line) => [line.name, line.occurrences, line.total])).to.deep.equal([
      ["Contractor", 4, -400],
      ["Inspection", 2, -600],
    ]);
  });

  it("plans a labelled what-if line only while its what-if is in the plan, inside its range", async () => {
    const scenarios = container.get("scenarioService");
    const kitchen = await scenarios.createScenario("Kitchen", undefined, true, "2026-10", "2026-11");
    const off = await scenarios.createScenario("Pool", undefined, false, "2026-01");
    const line = await addPlanItem({ amount: -2000, title: "Cabinets", scenario_id: kitchen.id });
    const pool = await addPlanItem({ amount: -5000, title: "Pool", scenario_id: off.id });
    for (const item of [line, pool]) await labels.setForecastLabels(item.id, ["Renovation"]);

    const report = await reports.report("Renovation", YEAR);
    expect(report.planLines.map((l) => [l.name, l.occurrences, l.total])).to.deep.equal([["Cabinets", 2, -4000]]);
  });

  it("names an uncategorized or undescribed row as Transactions does", async () => {
    const [row] = await dbManager.allAsync("INSERT INTO transactions (date, description, amount, category) VALUES ('2026-03-05', NULL, -5, NULL) RETURNING id");
    await labels.setTransactionLabels(row.id, ["Renovation"]);
    const [t] = (await reports.report("Renovation", YEAR)).transactions;
    expect([t.description, t.category]).to.deep.equal(["", "Uncategorized"]);
  });

  it("refuses a range longer than the report reads", async () => {
    await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
    let error;
    try {
      await reports.report("Renovation", { from: "0001-01-01", to: "9999-12-31" });
    } catch (err) {
      error = err;
    }
    expect(error).to.have.property("statusCode", 400);
    expect((await reports.report("Renovation", { from: "1999-01-01", to: "2026-12-31" })).totals.spent).to.equal(250);
  });

  it("keeps a label's income apart from what it spent and planned to spend", () => {
    const { buildLabelReport } = require("../dist/services/LabelReportService");
    const rows = [
      { id: 1, date: "2026-02-01", description: "Rent", amount: 2000, category: "Rent", account: "Checking" },
      { id: 2, date: "2026-02-03", description: "Mortgage", amount: -1500, category: "Housing", account: "Checking" },
      { id: 3, date: "2026-02-09", description: "Plumber refund", amount: 50, category: "Housing", account: "Checking" },
    ];
    const plan = [
      { id: 7, category: "Rent", amount: 2000, frequency: "monthly", target_month: "2026-01", title: "Rent" },
      { id: 8, category: "Housing", amount: -1500, frequency: "monthly", target_month: "2026-01", title: "Mortgage" },
    ];
    const report = buildLabelReport("Rental", { from: "2026-01-01", to: "2026-03-31" }, rows, plan, {}, new Set(["Rent"]));
    expect(report.totals).to.deep.equal({ spent: 1450, planned: 4500, remaining: 3050, moneyIn: 2000, plannedIn: 6000 });
    expect(report.planLines.map((line) => [line.name, line.income])).to.deep.equal([["Rent", true], ["Mortgage", false]]);
  });

  it("follows a transaction's own labels over its matched plan item's", async () => {
    const item = await addPlanItem({ amount: -100, title: "Contractor" });
    await labels.setForecastLabels(item.id, ["Renovation"]);
    const inherited = await addTransaction("Contractor March", -100);
    const overridden = await addTransaction("Contractor April", -100, "2026-04-02");
    await match(item.id, inherited);
    await match(item.id, overridden);
    await labels.setTransactionLabels(overridden, ["Rental"]);

    const renovation = await reports.report("Renovation", YEAR);
    expect(renovation.transactions.map((t) => t.description)).to.deep.equal(["Contractor March"]);
    expect((await reports.report("Rental", YEAR)).transactions.map((t) => t.description)).to.deep.equal(["Contractor April"]);
  });

  it("counts an item carrying two labels once in each label's report", async () => {
    const shared = await addTransaction("Lumber yard", -250);
    await labels.setTransactionLabels(shared, ["Renovation", "Rental"]);
    const item = await addPlanItem({ amount: -100, frequency: "once", target_month: "2026-03", title: "Permit" });
    await labels.setForecastLabels(item.id, ["Renovation", "Rental"]);
    await match(item.id, shared);

    for (const name of ["Renovation", "Rental"]) {
      const report = await reports.report(name, YEAR);
      expect(report.transactions, name).to.have.length(1);
      expect(report.totals, name).to.deep.equal({ spent: 250, planned: 100, remaining: -150, moneyIn: 0, plannedIn: null });
    }
  });

  it("counts a payment from cash to a loan, and leaves out its other leg", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (3, 'Mortgage', 'credit')");
    await dbManager.runAsync("INSERT INTO loans (account_id) VALUES (3)");
    await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (8, 1, 3)");
    const paid = await addTransaction("Mortgage payment", -1500);
    const received = await addTransaction("Payment received", 1500);
    await dbManager.runAsync("UPDATE transactions SET transfer_id = 8, account_id = 1 WHERE id = ?", [paid]);
    await dbManager.runAsync("UPDATE transactions SET transfer_id = 8, account_id = 3 WHERE id = ?", [received]);
    for (const id of [paid, received]) await labels.setTransactionLabels(id, ["House"]);

    const report = await reports.report("House", YEAR);
    expect(report.transactions.map((t) => t.description)).to.deep.equal(["Mortgage payment"]);
    expect(report.transfersLeftOut).to.equal(1);
    expect(report.totals.spent).to.equal(1500);
  });

  it("leaves out a card payment, whose charges are the spending, a move to investments and a cash advance", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (3, 'Visa', 'credit'), (4, 'Brokerage', 'investment')");
    await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (7, 1, 3), (8, 1, 4), (9, 3, 1)");
    const cardPayment = await addTransaction("Visa payment", -2000);
    const invested = await addTransaction("To brokerage", -5000);
    const advance = await addTransaction("Cash advance", 300);
    await dbManager.runAsync("UPDATE transactions SET transfer_id = 7, account_id = 1 WHERE id = ?", [cardPayment]);
    await dbManager.runAsync("UPDATE transactions SET transfer_id = 8, account_id = 1 WHERE id = ?", [invested]);
    await dbManager.runAsync("UPDATE transactions SET transfer_id = 9, account_id = 1 WHERE id = ?", [advance]);
    for (const id of [cardPayment, invested, advance]) await labels.setTransactionLabels(id, ["Wedding"]);

    const report = await reports.report("Wedding", YEAR);
    expect(report.transactions).to.deep.equal([]);
    expect(report.transfersLeftOut).to.equal(3);
  });

  it("leaves transfers out and says how many", async () => {
    await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Savings', 'cash')");
    await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (7, 1, 2)");
    const move = await addTransaction("To renovation savings", -1000);
    await dbManager.runAsync("UPDATE transactions SET transfer_id = 7, account_id = 1 WHERE id = ?", [move]);
    await labels.setTransactionLabels(move, ["Renovation"]);
    await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);

    const report = await reports.report("Renovation", YEAR);
    expect(report.transactions.map((t) => t.description)).to.deep.equal(["Lumber yard"]);
    expect(report.transfersLeftOut).to.equal(1);
    expect(report.totals.spent).to.equal(250);
  });

  it("refuses a label that doesn't exist and a range that ends before it starts", async () => {
    const statusOf = async (promise) => {
      try {
        await promise;
      } catch (error) {
        return error.statusCode;
      }
      return 200;
    };
    expect(await statusOf(reports.report("Nope", YEAR))).to.equal(404);
    await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
    expect(await statusOf(reports.report("Renovation", { from: "2026-05-01", to: "2026-04-01" }))).to.equal(400);
  });
  describe("comparison with and without the label (#2289)", () => {
    const readings = ({ comparison }) => [comparison.with, comparison.without];

    it("has no plan to compare against: spent with and without, planned and remaining null", async () => {
      await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
      await addTransaction("Groceries", -80);
      const [withLabel, without] = readings(await reports.report("Renovation", YEAR));
      expect(withLabel).to.deep.equal({ spent: 330, planned: null, remaining: null });
      expect(without).to.deep.equal({ spent: 80, planned: null, remaining: null });
    });

    it("takes the label's plan items out of the without plan, and its refunds out of what was spent", async () => {
      const contractor = await addPlanItem({ amount: -100, frequency: "once", target_month: "2026-03", title: "Contractor" });
      await addPlanItem({ amount: -50, frequency: "once", target_month: "2026-03", title: "Groceries plan" });
      await labels.setForecastLabels(contractor.id, ["Renovation"]);
      await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
      await labels.setTransactionLabels(await addTransaction("Lumber refund", 40), ["Renovation"]);
      await addTransaction("Groceries", -80);
      const [withLabel, without] = readings(await reports.report("Renovation", YEAR));
      expect(withLabel).to.deep.equal({ spent: 290, planned: 150, remaining: -140 });
      expect(without).to.deep.equal({ spent: 80, planned: 50, remaining: -30 });
    });

    it("counts a transaction in two labels once in the whole and takes it out of each label's without", async () => {
      await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation", "Rental"]);
      await addTransaction("Groceries", -80);
      const renovation = await reports.report("Renovation", YEAR);
      expect(renovation.comparison.with.spent).to.equal(330);
      expect(renovation.comparison.without.spent).to.equal(80);
      expect((await reports.report("Rental", YEAR)).comparison.without.spent).to.equal(80);
    });

    it("takes a transaction out whose label comes from its matched plan item alone", async () => {
      const item = await addPlanItem({ amount: -100, frequency: "once", target_month: "2026-03", title: "Contractor" });
      await labels.setForecastLabels(item.id, ["Renovation"]);
      await match(item.id, await addTransaction("Contractor March", -100));
      await addTransaction("Groceries", -80);
      const { comparison } = await reports.report("Renovation", YEAR);
      expect(comparison.with).to.deep.equal({ spent: 180, planned: 100, remaining: -80 });
      expect(comparison.without).to.deep.equal({ spent: 80, planned: null, remaining: null });
    });

    it("leaves transfers out of both readings", async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Savings', 'cash')");
      await dbManager.runAsync("INSERT INTO transfers (id, from_account_id, to_account_id) VALUES (7, 1, 2)");
      const move = await addTransaction("To savings", -1000);
      await dbManager.runAsync("UPDATE transactions SET transfer_id = 7, account_id = 1 WHERE id = ?", [move]);
      await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
      const [withLabel, without] = readings(await reports.report("Renovation", YEAR));
      expect([withLabel.spent, without.spent]).to.deep.equal([250, 0]);
    });

    it("shows each month's spending with, without and by the label", async () => {
      await labels.setTransactionLabels(await addTransaction("Lumber yard", -250, "2026-03-05"), ["Renovation"]);
      await addTransaction("Groceries", -80, "2026-03-06");
      await addTransaction("Groceries", -60, "2026-04-06");
      const { comparison } = await reports.report("Renovation", { from: "2026-03-01", to: "2026-04-30" });
      expect(comparison.months).to.deep.equal([
        { month: "2026-03", labelSpent: 250, withSpent: 330, withoutSpent: 80 },
        { month: "2026-04", labelSpent: 0, withSpent: 60, withoutSpent: 60 },
      ]);
    });

    it("says what the label cost and where the year stands without it", async () => {
      const { comparisonSentence } = require("../dist/models/LabelReport");
      const item = await addPlanItem({ amount: -500, frequency: "once", target_month: "2026-03", title: "Groceries plan" });
      await labels.setTransactionLabels(await addTransaction("Lumber yard", -250), ["Renovation"]);
      await addTransaction("Groceries", -80);
      expect(item.id).to.be.a("number");
      const report = await reports.report("Renovation", YEAR);
      expect(comparisonSentence(report)).to.equal("Renovation cost $250.00; without it the year is $420.00 under plan.");
      const over = await reports.report("Renovation", { from: "2026-03-01", to: "2026-03-31" });
      expect(comparisonSentence({ ...over, comparison: { ...over.comparison, without: { spent: 600, planned: 500, remaining: -100 } } })).to.contain("$100.00 over plan");
      expect(comparisonSentence({ ...over, comparison: { ...over.comparison, without: { spent: 80, planned: null, remaining: null } } })).to.equal("Renovation cost $250.00; without it this range spends $80.00.");
    });
  });
});
