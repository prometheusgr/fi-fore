const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("UserPreferenceService", () => {
  let service;
  let repository;
  let dbManager;
  let testServices;

  before(async () => {
    const testDbPath = getTestDatabasePath("user-preference-service");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    testServices = createTestServices(dbManager);

    // Wait for database to initialize
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  beforeEach(async () => {
    // Create service fresh for each test
    const { UserPreferenceService } = require("../dist/services/UserPreferenceService");
    repository = testServices.userPreferenceRepo;
    service = new UserPreferenceService(repository);

    // Reset preferences to defaults
    await dbManager.runAsync(
      "UPDATE user_preferences SET preference_value = 'false' WHERE preference_key = 'onboarding_completed'",
    );
    await dbManager.runAsync(
      "UPDATE user_preferences SET preference_value = 'days' WHERE preference_key = 'primary_focus'",
    );
    await dbManager.runAsync(
      "UPDATE user_preferences SET preference_value = '/days' WHERE preference_key = 'default_landing_page'",
    );
    await dbManager.runAsync(
      "UPDATE user_preferences SET preference_value = '{}' WHERE preference_key = 'questionnaire_answers'",
    );
  });

  describe("hasCompletedOnboarding", () => {
    it("should return false initially", async () => {
      const completed = await service.hasCompletedOnboarding();
      expect(completed).to.be.false;
    });

    it("should return true after marking complete", async () => {
      await service.setPreference("onboarding_completed", "true");
      const completed = await service.hasCompletedOnboarding();
      expect(completed).to.be.true;
    });
  });

  describe("getPreference and setPreference", () => {
    it("should get existing preference", async () => {
      const value = await service.getPreference("primary_focus");
      expect(value).to.equal("days");
    });

    it("should return null for non-existent preference", async () => {
      const value = await service.getPreference("non_existent");
      expect(value).to.be.null;
    });

    it("should set preference value", async () => {
      await service.setPreference("primary_focus", "months");
      const value = await service.getPreference("primary_focus");
      expect(value).to.equal("months");
    });
  });

  describe("calculateFocus - Questionnaire Scoring Logic", () => {
    it("should return 'days' for all A answers", async () => {
      const answers = { q1: "A", q2: "A", q3: "A" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("days");
    });

    it("should return 'months' for all B answers", async () => {
      const answers = { q1: "B", q2: "B", q3: "B" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("months");
    });

    it("should return 'years' for all C answers", async () => {
      const answers = { q1: "C", q2: "C", q3: "C" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("years");
    });

    it("should return 'days' for tie (default)", async () => {
      const answers = { q1: "A", q2: "B", q3: "C" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("days");
    });

    it("should return 'months' for majority B answers", async () => {
      const answers = { q1: "B", q2: "B", q3: "A" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("months");
    });

    it("should return 'years' for majority C answers", async () => {
      const answers = { q1: "C", q2: "C", q3: "B" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("years");
    });

    it("should handle only 2 questions (q3 optional)", async () => {
      const answers = { q1: "B", q2: "B" };
      const focus = await service.saveOnboardingAnswers(answers);
      expect(focus).to.equal("months");
    });
  });

  describe("saveOnboardingAnswers", () => {
    it("should save answers as JSON", async () => {
      const answers = { q1: "A", q2: "B", q3: "C" };
      await service.saveOnboardingAnswers(answers);

      const saved = await service.getPreference("questionnaire_answers");
      expect(saved).to.be.a("string");
      const parsed = JSON.parse(saved);
      expect(parsed).to.deep.equal(answers);
    });

    it("should set primary_focus based on answers", async () => {
      const answers = { q1: "C", q2: "C", q3: "C" };
      await service.saveOnboardingAnswers(answers);

      const focus = await service.getPreference("primary_focus");
      expect(focus).to.equal("years");
    });

    it("should update default_landing_page based on focus", async () => {
      const answers = { q1: "C", q2: "C", q3: "C" };
      await service.saveOnboardingAnswers(answers);

      const landingPage = await service.getPreference("default_landing_page");
      expect(landingPage).to.equal("/years");
    });

    it("should return the calculated focus", async () => {
      const answers = { q1: "B", q2: "B", q3: "B" };
      const focus = await service.saveOnboardingAnswers(answers);

      expect(focus).to.equal("months");
    });
  });

  describe("End-to-end onboarding flow", () => {
    it("should complete full onboarding workflow", async () => {
      // 1. Initially not completed
      expect(await service.hasCompletedOnboarding()).to.be.false;

      // 2. User answers questionnaire
      const answers = { q1: "B", q2: "B", q3: "A" };
      const focus = await service.saveOnboardingAnswers(answers);

      // 3. Focus is calculated correctly
      expect(focus).to.equal("months");

      // 4. Preferences are saved
      expect(await service.getPreference("primary_focus")).to.equal("months");
      expect(await service.getPreference("default_landing_page")).to.equal(
        "/months",
      );

      // 5. Answers are stored
      const savedAnswers = JSON.parse(
        await service.getPreference("questionnaire_answers"),
      );
      expect(savedAnswers).to.deep.equal(answers);

      // 6. Mark onboarding complete
      await service.setPreference("onboarding_completed", "true");
      expect(await service.hasCompletedOnboarding()).to.be.true;
    });
  });
});
