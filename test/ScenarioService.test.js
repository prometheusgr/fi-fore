const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("ScenarioService", () => {
  let service;
  let dbManager;
  let testServices;

  before(async () => {
    // Create test database instance with unique path
    const testDbPath = getTestDatabasePath("scenario-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);
    service = testServices.scenarioService;

    // Wait for database to initialize
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  afterEach(async () => {
    // Clean up test data
    await dbManager.runAsync("DELETE FROM forecasts");
    await dbManager.runAsync("DELETE FROM scenarios WHERE id > 0");
  });

  describe("createScenarioItem", () => {
    it("stores target month and notes in their own columns", async () => {
      await dbManager.runAsync(
        "INSERT INTO scenarios (id, name, description, is_active, start_month) VALUES (?, ?, ?, ?, ?)",
        [1, "Test Scenario", "Test Description", 1, "2026-01"],
      );

      const item = await service.createScenarioItem(
        1,
        "Groceries",
        100,
        "once",
        "2026-02",
        "hello",
      );

      expect(item.target_month).to.equal("2026-02");
      expect(item.notes).to.equal("hello");
    });
  });

  describe("createScenarioWithItems: a line that ends (#2465)", () => {
    const scenario = { name: "A car", is_active: false, start_month: "2027-03" };
    const loan = { category: "Automotive", amount: -385, frequency: "monthly", target_month: "2027-03" };

    it("stores a line's end month", async () => {
      const created = await service.createScenarioWithItems(scenario, [{ ...loan, end_month: "2032-02" }]);
      const [item] = await service.getScenarioItems(created.id);
      expect(item.end_month).to.equal("2032-02");
    });

    it("refuses an end month before the line starts, storing nothing", async () => {
      let error;
      try {
        await service.createScenarioWithItems(scenario, [{ ...loan, end_month: "2027-02" }]);
      } catch (caught) {
        error = caught;
      }
      expect(error.statusCode).to.equal(400);
      expect(await service.getAllScenarios()).to.have.length(0);
    });
  });
});
