const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Onboarding Routes", () => {
  let app;
  let services;
  let dbManager;

  before(async () => {
    // Create test database
    const testDbPath = getTestDatabasePath("onboarding-routes");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    services = createTestServices(dbManager);

    await dbManager.waitUntilReady();

    // Create Express app with routes
    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));

    // Import and mount onboarding routes
    const { createOnboardingRouter } = require("../dist/routes/onboarding");
    const router = createOnboardingRouter(services);
    app.use("/onboarding", router);
  });

  after(async () => {
    if (dbManager) {
      await dbManager.close();
    }
  });

  beforeEach(async () => {
    // Reset onboarding status before each test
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

  describe("GET /onboarding/landing (#1175)", () => {
    const setLanding = (value) =>
      dbManager.runAsync(
        "INSERT OR REPLACE INTO user_preferences (preference_key, preference_value) VALUES ('default_landing_page', ?)",
        [value],
      );

    it("redirects to the page chosen in onboarding", async () => {
      await setLanding("/years");
      const response = await request(app).get("/onboarding/landing");
      expect(response.status).to.equal(302);
      expect(response.headers.location).to.equal("/years");
    });

    it("redirects to Home when no preference is stored", async () => {
      await dbManager.runAsync(
        "DELETE FROM user_preferences WHERE preference_key = 'default_landing_page'",
      );
      const response = await request(app).get("/onboarding/landing");
      expect(response.headers.location).to.equal("/home");
    });

    it("redirects to Home when the stored page is not a known landing page", async () => {
      await setLanding("https://evil.example/");
      const response = await request(app).get("/onboarding/landing");
      expect(response.headers.location).to.equal("/home");
    });
  });

  describe("How fi-fore works, once for a household already using fi-fore (#2299)", () => {
    const ONCE = "/api/how-it-works?new=1";
    const landing = async (target = app) => (await request(target).get("/onboarding/landing")).headers.location;
    const setOnboarded = (value) =>
      dbManager.runAsync("UPDATE user_preferences SET preference_value = ? WHERE preference_key = 'onboarding_completed'", [value]);

    beforeEach(() => dbManager.runAsync("DELETE FROM user_preferences WHERE preference_key = 'how_it_works_seen'"));

    it("opens at the first launch and never again, whatever was clicked on it", async () => {
      await setOnboarded("true");
      expect(await landing()).to.equal(ONCE);
      expect(await landing()).to.not.equal(ONCE);
    });

    it("leaves a household still in first run to the start page", async () => {
      await setOnboarded("false");
      expect(await landing()).to.not.equal(ONCE);
      await setOnboarded("true");
      expect(await landing(), "not used up by the launch before").to.equal(ONCE);
    });

    it("skips a household whose first run already showed the page", async () => {
      await setOnboarded("false");
      await request(app).get("/onboarding/skip");
      expect(await landing()).to.not.equal(ONCE);
    });

    it("waits while the sample is open, so the household's own launch still shows it", async () => {
      await setOnboarded("true");
      const inSample = express();
      inSample.use((req, _res, next) => {
        req.isSampleHousehold = true;
        next();
      });
      inSample.use(app);
      expect(await landing(inSample)).to.not.equal(ONCE);
      expect(await landing()).to.equal(ONCE);
    });
  });

  describe("no mode choice (#586)", () => {
    it("GET /onboarding sends an old link to Home instead of a mode choice", async () => {
      const res = await request(app).get("/onboarding");
      expect(res.status).to.equal(302);
      expect(res.headers.location).to.equal("/home");
    });

    it("has no choose-mode route", async () => {
      const res = await request(app).post("/onboarding/choose-mode").type("form").send({ mode: "guided" });
      expect(res.status).to.equal(404);
      expect(await services.userPreferenceService.getPreference("progression_mode")).to.not.equal("guided");
    });
  });

  describe("GET /onboarding/skip", () => {
    it("should mark onboarding complete and redirect to Home (#1168)", async () => {
      const response = await request(app).get("/onboarding/skip");

      expect(response.status).to.equal(302);
      expect(response.header.location).to.equal("/home");

      // Verify onboarding was marked complete
      const completed = await services.userPreferenceRepo.findByKey(
        "onboarding_completed",
      );
      expect(completed.preference_value).to.equal("true");
    });

    it("should set default focus to days", async () => {
      await request(app).get("/onboarding/skip");

      const focus =
        await services.userPreferenceRepo.findByKey("primary_focus");
      expect(focus.preference_value).to.equal("days");
    });

    it("should not create onboarding budget-rule side effects", async () => {
      const beforeRules = await dbManager.allAsync(
        "SELECT id FROM budget_rules WHERE is_active = true",
      );

      await request(app).get("/onboarding/skip");

      // v1: onboarding skip should not auto-create budget rule data.
      const afterRules = await dbManager.allAsync(
        "SELECT id FROM budget_rules WHERE is_active = true",
      );
      expect(afterRules).to.have.lengthOf(beforeRules.length);
    });
  });
});
