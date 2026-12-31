const { expect } = require("chai");
const path = require("path");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { planItemLabel, planItemTitle } = require("../dist/models/Forecast");
const { scoreMatch } = require("../dist/services/matchScore");

// #2283: a plan item's Title is what the household calls it; its notes are the text matched against bank descriptions.

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");
const TITLE_VERSION = 93;

describe("Migration 093: forecasts.title (#2283)", function () {
  this.timeout(30000);

  let db;
  beforeEach(async function () {
    db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: TITLE_VERSION - 1 });
    db.prepare("INSERT INTO forecasts (category, amount, frequency, notes) VALUES ('Shopping', -80, 'monthly', 'AMZN MKTP US')").run();
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations({ targetVersion: TITLE_VERSION });
  });

  afterEach(function () {
    db.close();
  });

  it("keeps an existing row's notes as its matching text, with no title", function () {
    expect(db.prepare("SELECT notes, title FROM forecasts").get()).to.deep.equal({ notes: "AMZN MKTP US", title: null });
  });
});

describe("planItemLabel and planItemTitle (#2283)", () => {
  it("names an item by its title first", () => {
    expect(planItemLabel({ title: "Household supplies", notes: "AMZN MKTP US", category: "Shopping" })).to.equal("Household supplies");
  });

  it("falls back to the matching text, then the category", () => {
    expect(planItemLabel({ title: "  ", notes: "AMZN MKTP US", category: "Shopping" })).to.equal("AMZN MKTP US");
    expect(planItemLabel({ title: null, notes: null, category: "Shopping" })).to.equal("Shopping");
  });

  it("gives no title when the item has neither title nor matching text", () => {
    expect(planItemTitle({ title: null, notes: "", category: "Shopping" })).to.equal("");
    expect(planItemTitle({ title: "Rent", notes: "ACH LANDLORD", category: "Housing" })).to.equal("Rent");
  });
});

describe("match score reads only the matching text (#2283)", () => {
  const transaction = { category: "Other", amount: -45, description: "Household supplies store" };

  it("a title that resembles the description does not change the score", () => {
    const plain = scoreMatch({ category: "Shopping", forecasted_amount: -50, notes: "AMZN MKTP US" }, transaction, []);
    const titled = scoreMatch(
      { category: "Shopping", forecasted_amount: -50, notes: "AMZN MKTP US", title: "Household supplies store" },
      transaction,
      [],
    );
    expect(titled.confidence).to.equal(plain.confidence);
  });
});

describe("plan item title is stored beside the matching text (#2283)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("plan-item-title"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM scenarios");
  });

  const input = { category: "Shopping", amount: -80, frequency: "monthly", target_month: "2027-01" };

  it("creates and updates a plan item with both fields", async () => {
    const created = await services.forecastService.createForecastItem({ ...input, title: "Household supplies", notes: "AMZN MKTP US" });
    expect(created).to.include({ title: "Household supplies", notes: "AMZN MKTP US" });
    const updated = await services.forecastService.updateForecastItem(created.id, { ...input, title: "Supplies", notes: "AMZN" });
    expect(updated).to.include({ title: "Supplies", notes: "AMZN" });
    const cleared = await services.forecastService.updateForecastItem(created.id, { ...input, title: "", notes: "AMZN" });
    expect(cleared.title).to.equal(null);
  });

  it("keeps the title when a caller that knows nothing of it rewrites the item", async () => {
    const created = await services.forecastService.createForecastItem({ ...input, title: "Household supplies", notes: "AMZN" });
    const repo = services.forecastService.repository;
    await repo.update(created.id, "Shopping", -90, "monthly", "AMZN", "2027-02");
    expect((await repo.getById(created.id)).title).to.equal("Household supplies");
  });

  it("selects the title in every list read", async () => {
    const created = await services.forecastService.createForecastItem({ ...input, title: "Household supplies", notes: "AMZN" });
    const repo = services.forecastService.repository;
    const reads = [await repo.getAll(), await repo.getByCategory("Shopping"), await repo.getExpenses(), await repo.getUnlinked()];
    for (const rows of reads) {
      expect(rows.find((row) => row.id === created.id).title).to.equal("Household supplies");
    }
  });

  it("keeps the title on a one-month category change's copy", async () => {
    const created = await services.forecastService.createForecastItem({ ...input, title: "Household supplies", notes: "AMZN" });
    const copy = await services.forecastService.changeForecastCategory(created.id, "Groceries", "occurrence", "2027-03");
    expect(copy).to.include({ title: "Household supplies", notes: "AMZN" });
  });

  it("copies both fields onto scenario items, from lines and from the item form", async () => {
    const scenarios = services.scenarioService;
    const scenario = await scenarios.createScenarioWithItems(
      { name: "Move", is_active: false, start_month: "2027-01" },
      [{ ...input, title: "Moving truck", notes: "UHAUL", frequency: "once" }],
    );
    const [line] = await scenarios.getScenarioItems(scenario.id);
    expect(line).to.include({ title: "Moving truck", notes: "UHAUL" });
    const item = await scenarios.createScenarioItem(scenario.id, "Shopping", -40, "once", "2027-02", "IKEA", "Furniture");
    expect(item).to.include({ title: "Furniture", notes: "IKEA" });
    const forecasts = await scenarios.repository.getScenarioForecasts(scenario.id);
    expect(forecasts.map((row) => row.title)).to.have.members(["Moving truck", "Furniture"]);
  });
});
