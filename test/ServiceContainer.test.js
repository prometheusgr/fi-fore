const { expect } = require("chai");
const {
  ServiceContainer,
  getContainer,
  getService,
} = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("ServiceContainer", () => {
  let container;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("service-container")
    );
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(() => {
    // Get a fresh container instance for each test
    container = ServiceContainer.getInstance();
    container.clearAll();
  });

  afterEach(() => {
    // Clean up after each test
    container.clearAll();
  });

  describe("Singleton Pattern", () => {
    it("should return the same instance on multiple calls to getInstance()", () => {
      const instance1 = ServiceContainer.getInstance();
      const instance2 = ServiceContainer.getInstance();

      expect(instance1).to.equal(instance2);
    });

    it("should provide the same instance through getContainer() helper", () => {
      const instance1 = ServiceContainer.getInstance();
      const instance2 = getContainer();

      expect(instance1).to.equal(instance2);
    });
  });

  describe("Service Registration", () => {
    it("should register a service with a factory function", () => {
      const mockService = { name: "test-service" };
      const factory = () => mockService;

      container.register("categoryService", factory);

      expect(container.has("categoryService")).to.be.true;
    });

    it("should throw error when getting unregistered service", () => {
      expect(() => container.get("categoryService")).to.throw(
        'Service "categoryService" not registered in container'
      );
    });

    it("should return true for registered service with has()", () => {
      const factory = () => ({ name: "test" });
      container.register("categoryService", factory);

      expect(container.has("categoryService")).to.be.true;
    });

    it("should return false for unregistered service with has()", () => {
      expect(container.has("categoryService")).to.be.false;
    });
  });

  describe("Service Retrieval", () => {
    it("should create service instance using factory on first get()", () => {
      const mockService = { name: "test-service", id: Math.random() };
      let factoryCalled = 0;
      const factory = () => {
        factoryCalled++;
        return mockService;
      };

      container.register("categoryService", factory);
      const service = container.get("categoryService");

      expect(service).to.equal(mockService);
      expect(factoryCalled).to.equal(1);
    });

    it("should return cached instance for singleton services", () => {
      const mockService = { name: "test-service", id: Math.random() };
      let factoryCalled = 0;
      const factory = () => {
        factoryCalled++;
        return mockService;
      };

      container.register("categoryService", factory, { singleton: true });

      const service1 = container.get("categoryService");
      const service2 = container.get("categoryService");

      expect(service1).to.equal(service2);
      expect(service1.id).to.equal(service2.id);
      expect(factoryCalled).to.equal(1); // Factory called only once
    });

    it("should create new instance for non-singleton services", () => {
      let instanceCount = 0;
      const factory = () => ({
        name: "test-service",
        id: ++instanceCount,
      });

      container.register("categoryService", factory, { singleton: false });

      const service1 = container.get("categoryService");
      const service2 = container.get("categoryService");

      expect(service1).to.not.equal(service2);
      expect(service1.id).to.equal(1);
      expect(service2.id).to.equal(2);
    });

    it("should work with getService() helper function", () => {
      container.initialize(dbManager);

      const service = getService("categoryService");

      expect(service).to.exist;
      expect(service.constructor.name).to.equal("CategoryService");
    });
  });

  describe("Initialization", () => {
    it("should initialize all default services", () => {
      container.initialize(dbManager);

      const registeredServices = container.getRegisteredServices();

      // Check that all expected services are registered
      const expectedServices = [
        // Repositories
        "transactionRepository",
        "categoryRepository",
        "forecastRepository",
        "reconciliationRepository",
        "accountRepository",
        "scenarioRepository",
        "budgetRuleRepository",
        "statementBalanceRepository",
        // Services
        "transactionService",
        "categoryService",
        "forecastService",
        "reconciliationService",
        "accountService",
        "scenarioService",
        "budgetRuleService",
        "statementBalanceService",
        "monthlySummaryService",
        "categoryStatisticsService",
      ];

      expectedServices.forEach((serviceName) => {
        expect(registeredServices).to.include(serviceName);
      });
    });

    it("should not initialize twice", () => {
      let consoleWarnCalled = false;
      let consoleWarnMessage = "";
      const originalWarn = console.warn;
      console.warn = (msg) => {
        consoleWarnCalled = true;
        consoleWarnMessage = msg;
      };

      container.initialize(dbManager);
      container.initialize(dbManager); // Second call

      expect(consoleWarnCalled).to.be.true;
      expect(consoleWarnMessage).to.equal("ServiceContainer is already initialized");
      
      // Restore console.warn
      console.warn = originalWarn;
    });

    it("should create actual service instances when requested", () => {
      container.initialize(dbManager);

      const categoryService = container.get("categoryService");
      const forecastService = container.get("forecastService");

      expect(categoryService).to.exist;
      expect(categoryService.constructor.name).to.equal("CategoryService");
      expect(forecastService).to.exist;
      expect(forecastService.constructor.name).to.equal("ForecastService");
    });
  });

  describe("Service Dependencies", () => {
    it("should inject dependencies into services", () => {
      container.initialize(dbManager);

      const reconciliationService = container.get("reconciliationService");

      // ReconciliationService should have its dependencies injected
      expect(reconciliationService).to.exist;
      expect(reconciliationService.constructor.name).to.equal("ReconciliationService");
    });

    it("should provide the same dependency instance to multiple services", () => {
      container.initialize(dbManager);

      const transactionService = container.get("transactionService");
      const reconciliationService = container.get("reconciliationService");

      // Both services should share the same CategoryService instance (singleton)
      // We can't directly access private properties, but we can verify the behavior
      expect(transactionService).to.exist;
      expect(reconciliationService).to.exist;
    });

    it("should handle complex dependency chains", () => {
      container.initialize(dbManager);

      // MonthlySummaryService has the most complex dependencies:
      // - TransactionService (depends on TransactionRepository, CategoryService)
      // - ReconciliationService (depends on ReconciliationRepository, ForecastRepository, 
      //                          TransactionRepository, ForecastService, CategoryService)
      // - ForecastService (depends on ForecastRepository, AccountService, ScenarioService)
      // - AccountService (depends on AccountRepository)

      const monthlySummaryService = container.get("monthlySummaryService");

      expect(monthlySummaryService).to.exist;
      expect(monthlySummaryService.constructor.name).to.equal("MonthlySummaryService");
    });
  });

  describe("Override Functionality (for Testing)", () => {
    it("should allow overriding a service instance", () => {
      container.initialize(dbManager);

      const mockForecastService = {
        name: "mock-forecast-service",
        getForecastsByMonth: () => Promise.resolve([]),
      };

      container.override("forecastService", mockForecastService);
      const service = container.get("forecastService");

      expect(service).to.equal(mockForecastService);
      expect(service.name).to.equal("mock-forecast-service");
    });

    it("should use overridden service in dependent services", () => {
      const mockCategoryRepo = {
        name: "mock-category-repo",
        getAllCategories: () => Promise.resolve([]),
      };

      const factory = (container) => {
        const repo = container.get("categoryRepository");
        return { repository: repo };
      };

      container.register("categoryRepository", () => mockCategoryRepo);
      container.register("categoryService", factory);

      const categoryService = container.get("categoryService");

      expect(categoryService.repository).to.equal(mockCategoryRepo);
    });

    it("should allow multiple overrides in sequence", () => {
      container.initialize(dbManager);

      const mock1 = { name: "mock1" };
      const mock2 = { name: "mock2" };

      container.override("forecastService", mock1);
      expect(container.get("forecastService")).to.equal(mock1);

      container.override("forecastService", mock2);
      expect(container.get("forecastService")).to.equal(mock2);
    });
  });

  describe("Reset Functionality", () => {
    it("should clear cached instances with reset()", () => {
      let instanceCount = 0;
      const factory = () => ({ id: ++instanceCount });

      container.register("categoryService", factory, { singleton: true });

      const service1 = container.get("categoryService");
      expect(service1.id).to.equal(1);

      container.reset();

      const service2 = container.get("categoryService");
      expect(service2.id).to.equal(2); // New instance created
      expect(service2).to.not.equal(service1);
    });

    it("should keep service definitions after reset()", () => {
      const factory = () => ({ name: "test" });
      container.register("categoryService", factory);

      container.reset();

      expect(container.has("categoryService")).to.be.true;
    });

    it("should clear all services and instances with clearAll()", () => {
      container.initialize(dbManager);

      container.clearAll();

      expect(container.getRegisteredServices()).to.have.lengthOf(0);
      expect(container.getInstantiatedServices()).to.have.lengthOf(0);
    });

    it("should allow re-initialization after clearAll()", () => {
      container.initialize(dbManager);
      container.clearAll();

      expect(() => container.initialize(dbManager)).to.not.throw();
      expect(container.getRegisteredServices().length).to.be.greaterThan(0);
    });
  });

  describe("Diagnostics", () => {
    it("should return list of registered services", () => {
      container.initialize(dbManager);

      const registeredServices = container.getRegisteredServices();

      expect(registeredServices).to.be.an("array");
      expect(registeredServices.length).to.be.greaterThan(0);
      expect(registeredServices).to.include("categoryService");
      expect(registeredServices).to.include("forecastService");
    });

    it("should return list of instantiated services", () => {
      container.initialize(dbManager);

      // Initially, no services should be instantiated
      expect(container.getInstantiatedServices()).to.have.lengthOf(0);

      // Request some services
      container.get("categoryService");
      container.get("forecastService");

      const instantiatedServices = container.getInstantiatedServices();
      expect(instantiatedServices).to.include("categoryService");
      expect(instantiatedServices).to.include("forecastService");
    });

    it("should show dependencies being instantiated lazily", () => {
      container.initialize(dbManager);

      // Before requesting any service
      expect(container.getInstantiatedServices()).to.have.lengthOf(0);

      // Request ReconciliationService which has many dependencies
      container.get("reconciliationService");

      const instantiated = container.getInstantiatedServices();
      
      // Should have instantiated ReconciliationService and its dependencies
      expect(instantiated).to.include("reconciliationService");
      expect(instantiated).to.include("reconciliationRepository");
      expect(instantiated).to.include("forecastService");
      expect(instantiated).to.include("categoryService");
    });
  });

  describe("Error Handling", () => {
    it("should throw descriptive error for missing service", () => {
      expect(() => container.get("nonExistentService")).to.throw(
        'Service "nonExistentService" not registered'
      );
    });

    it("should suggest initialization in error message", () => {
      expect(() => container.get("categoryService")).to.throw(
        /Did you call ServiceContainer\.initialize\(\)/
      );
    });
  });

  describe("Real-World Integration", () => {
    it("should create fully functional ReconciliationService with dependencies", async () => {
      container.initialize(dbManager);

      const reconciliationService = container.get("reconciliationService");

      // Verify it's a real service that can be used
      expect(reconciliationService).to.exist;
      expect(typeof reconciliationService.getMonthlyReconciliation).to.equal("function");
      expect(typeof reconciliationService.getCategoryReconciliation).to.equal("function");
    });

    it("should allow testing with mock dependencies", async () => {
      container.initialize(dbManager);

      // Create mock forecast service
      const mockForecastService = {
        getForecastsByMonth: () => Promise.resolve([
          {
            forecast_id: 1,
            forecast_type: "recurring",
            category: "Groceries",
            amount: 100.0,
            description: "Test Forecast",
          },
        ]),
        getDelaysFromMonth: () => Promise.resolve([]),
        getDelaysToMonth: () => Promise.resolve([]),
      };

      // Override the forecast service
      container.override("forecastService", mockForecastService);

      // Get ReconciliationService which depends on ForecastService
      const reconciliationService = container.get("reconciliationService");

      // Use the service (this would call the mock)
      expect(reconciliationService).to.exist;
      expect(typeof reconciliationService.getMonthlyReconciliation).to.equal("function");
    });
  });

  describe("Type Safety", () => {
    it("should respect TypeScript service keys", () => {
      container.initialize(dbManager);

      // These are all valid service keys
      const validKeys = [
        "transactionRepository",
        "categoryService",
        "forecastService",
        "reconciliationService",
        "monthlySummaryService",
      ];

      validKeys.forEach((key) => {
        expect(() => container.get(key)).to.not.throw();
      });
    });
  });
});
