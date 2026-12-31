const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager.js");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("UserPreferenceRepository", () => {
  let services;
  let userPrefRepo;
  let dbManager;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath("user-preference-repo"),
    );
    services = createTestServices(dbManager);
    userPrefRepo = services.userPreferenceRepo;

    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  beforeEach(async () => {
    // Clear all preferences except defaults
    await dbManager.runAsync(
      "DELETE FROM user_preferences WHERE preference_key NOT IN ('onboarding_completed', 'primary_focus', 'default_landing_page', 'questionnaire_answers')",
    );
    // Reset defaults to initial values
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

  describe("findByKey", () => {
    it("should return null for non-existent key", async () => {
      const pref = await userPrefRepo.findByKey("non_existent_key");
      expect(pref).to.be.null;
    });

    it("should return preference for existing key", async () => {
      const pref = await userPrefRepo.findByKey("onboarding_completed");
      expect(pref).to.not.be.null;
      expect(pref.preference_key).to.equal("onboarding_completed");
      expect(pref.preference_value).to.equal("false");
    });

    it("should return preference with all columns", async () => {
      const pref = await userPrefRepo.findByKey("primary_focus");
      expect(pref).to.have.property("id");
      expect(pref).to.have.property("preference_key");
      expect(pref).to.have.property("preference_value");
      expect(pref).to.have.property("display_name");
      expect(pref).to.have.property("description");
      expect(pref).to.have.property("created_at");
      expect(pref).to.have.property("updated_at");
    });
  });

  describe("create", () => {
    it("should create a new preference", async () => {
      const created = await userPrefRepo.create(
        "test_key",
        "test_value",
        "Test Preference",
        "A test preference for unit testing",
      );

      expect(created).to.have.property("id");
      expect(created.preference_key).to.equal("test_key");
      expect(created.preference_value).to.equal("test_value");
      expect(created.display_name).to.equal("Test Preference");
      expect(created.description).to.equal(
        "A test preference for unit testing",
      );
    });

    it("should create preference without display_name and description", async () => {
      const created = await userPrefRepo.create("simple_key", "simple_value");

      expect(created).to.have.property("id");
      expect(created.preference_key).to.equal("simple_key");
      expect(created.preference_value).to.equal("simple_value");
      expect(created.display_name).to.be.null;
      expect(created.description).to.be.null;
    });

    it("should throw error for duplicate key", async () => {
      await userPrefRepo.create("duplicate_key", "value1");

      try {
        await userPrefRepo.create("duplicate_key", "value2");
        expect.fail("Should have thrown error for duplicate key");
      } catch (err) {
        expect(err.message).to.match(/UNIQUE constraint|Constraint Error/i);
      }
    });
  });

  describe("update", () => {
    it("should update existing preference value", async () => {
      await userPrefRepo.update("onboarding_completed", "true");

      const updated = await userPrefRepo.findByKey("onboarding_completed");
      expect(updated.preference_value).to.equal("true");
    });

    it("should update multiple times", async () => {
      await userPrefRepo.update("primary_focus", "months");
      let pref = await userPrefRepo.findByKey("primary_focus");
      expect(pref.preference_value).to.equal("months");

      await userPrefRepo.update("primary_focus", "years");
      pref = await userPrefRepo.findByKey("primary_focus");
      expect(pref.preference_value).to.equal("years");
    });

    it("should throw error for non-existent key", async () => {
      try {
        await userPrefRepo.update("non_existent_key", "value");
        expect.fail("Should have thrown error for non-existent key");
      } catch (err) {
        expect(err.message).to.include("Preference key not found");
      }
    });
  });

  describe("findAll", () => {
    it("should return all preferences", async () => {
      const prefs = await userPrefRepo.findAll();

      expect(prefs).to.be.an("array");
      expect(prefs.length).to.be.at.least(4); // At least the 4 default preferences

      const keys = prefs.map((p) => p.preference_key);
      expect(keys).to.include("onboarding_completed");
      expect(keys).to.include("primary_focus");
      expect(keys).to.include("default_landing_page");
      expect(keys).to.include("questionnaire_answers");
    });

    it("should include custom preferences", async () => {
      await userPrefRepo.create("custom_pref1", "value1");
      await userPrefRepo.create("custom_pref2", "value2");

      const prefs = await userPrefRepo.findAll();
      const keys = prefs.map((p) => p.preference_key);

      expect(keys).to.include("custom_pref1");
      expect(keys).to.include("custom_pref2");
    });
  });

  describe("upsert", () => {
    it("should create preference if it does not exist", async () => {
      const result = await userPrefRepo.upsert("new_pref", "new_value");

      expect(result).to.have.property("id");
      expect(result.preference_key).to.equal("new_pref");
      expect(result.preference_value).to.equal("new_value");
    });

    it("should update preference if it already exists", async () => {
      await userPrefRepo.create("existing_pref", "old_value");
      const result = await userPrefRepo.upsert("existing_pref", "new_value");

      expect(result.preference_value).to.equal("new_value");

      // Verify there's still only one record
      const allPrefs = await userPrefRepo.findAll();
      const matchingPrefs = allPrefs.filter(
        (p) => p.preference_key === "existing_pref",
      );
      expect(matchingPrefs).to.have.lengthOf(1);
    });
  });

  describe("insertIfAbsent (#1343)", () => {
    it("writes a key that is not there and says so", async () => {
      expect(await userPrefRepo.insertIfAbsent("first_wins", "a")).to.equal(true);
      expect((await userPrefRepo.findByKey("first_wins")).preference_value).to.equal("a");
    });

    it("leaves a key already there as it is, in one statement", async () => {
      await userPrefRepo.create("first_wins", "a");

      const [second, third] = await Promise.all([
        userPrefRepo.insertIfAbsent("first_wins", "b"),
        userPrefRepo.insertIfAbsent("first_wins", "c"),
      ]);

      expect([second, third]).to.deep.equal([false, false]);
      expect((await userPrefRepo.findByKey("first_wins")).preference_value).to.equal("a");
    });

    it("lets an upsert racing it on a new key win without a constraint error", async () => {
      const [upserted] = await Promise.all([
        userPrefRepo.upsert("raced_key", "chosen"),
        userPrefRepo.insertIfAbsent("raced_key", "seed"),
      ]);

      expect(upserted.preference_value).to.equal("chosen");
      expect((await userPrefRepo.findByKey("raced_key")).preference_value).to.equal("chosen");
    });
  });
});
