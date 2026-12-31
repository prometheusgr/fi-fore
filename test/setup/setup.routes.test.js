const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const request = require("supertest");

const { DatabaseManager } = require("../../dist/database/DatabaseManager");
const {
  HouseholdRegistry,
} = require("../../dist/database/HouseholdRegistry");
const { AuthService } = require("../../dist/auth/AuthService");
const { createSetupRouter } = require("../../dist/routes/setup");

/**
 * First-run bootstrap route (#204). Acceptance criteria pinned here:
 *   - /setup renders and works only while the registry has zero households
 *   - a successful submission creates household + member + credential and
 *     provisions the household's finance database
 *   - once any household exists, /setup (GET and POST) is unreachable — same
 *     404 posture as the rest of auth.ts, not a 403 that would confirm setup
 *     already ran
 *   - the whole surface refuses outside server mode
 */
describe("setup routes", () => {
  const secret = "test-secret";
  let registry;
  let authService;
  let dataRoot;
  let previousTestDbPath;

  beforeEach(() => {
    previousTestDbPath = process.env.TEST_DB_PATH;
    dataRoot = path.join(
      process.cwd(),
      "test",
      "data",
      `setup-routes-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
    );
    fs.mkdirSync(dataRoot, { recursive: true });
    process.env.TEST_DB_PATH = path.join(dataRoot, "transactions.sqlite");

    registry = HouseholdRegistry.openForTesting();
    authService = new AuthService(registry);
  });

  afterEach(async () => {
    if (registry) registry.close();
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.rmSync(dataRoot, { recursive: true, force: true });
        break;
      } catch (err) {
        if (attempt === 4) throw err;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });

  function buildApp({ serverMode = true } = {}) {
    const app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use(
      "/",
      createSetupRouter({ registry, authService, secret, serverMode }),
    );
    return app;
  }

  describe("GET /setup", () => {
    it("renders the setup form when the registry has zero households", async () => {
      const res = await request(buildApp()).get("/setup");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('action="/setup"');
    });

    it("404s once a household already exists", async () => {
      registry.createHousehold({ name: "Existing Household" });

      const res = await request(buildApp()).get("/setup");

      expect(res.status).to.equal(404);
    });

    it("does not exist outside server mode", async () => {
      const res = await request(buildApp({ serverMode: false })).get(
        "/setup",
      );

      expect(res.status).to.equal(404);
    });
  });

  describe("POST /setup", () => {
    function validPayload() {
      return {
        householdName: "The Household",
        displayName: "Alex",
        email: "alex@example.com",
        password: "correct-horse-battery",
      };
    }

    it("creates the household, member, credential, and provisions the database, then redirects to /login", async () => {
      const res = await request(buildApp())
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(res.status).to.equal(302);
      expect(res.headers.location).to.equal("/login");

      const households = registry.listHouseholds();
      expect(households).to.have.length(1);
      expect(households[0].name).to.equal("The Household");

      const member = registry.findMemberByEmail("alex@example.com");
      expect(member).to.not.equal(null);
      expect(member.displayName).to.equal("Alex");
      expect(member.householdId).to.equal(households[0].id);

      const authResult = await authService.authenticate(
        "alex@example.com",
        "correct-horse-battery",
      );
      expect(authResult).to.not.equal(null);
      expect(authResult.householdId).to.equal(households[0].id);

      expect(DatabaseManager.isProvisionedHousehold(households[0].id)).to
        .equal(true);
    });

    it("removes the on-disk household directory if provisioning fails partway, not just the registry row", async () => {
      const originalProvision = registry.provisionHouseholdDatabase.bind(
        registry,
      );
      let provisionedHouseholdId;
      registry.provisionHouseholdDatabase = async (householdId) => {
        // Actually provision (creates the directory + cached instance),
        // then fail — reproducing a migration throwing partway through,
        // after the directory already exists on disk.
        await originalProvision(householdId);
        provisionedHouseholdId = householdId;
        throw new Error("migration exploded");
      };

      const res = await request(buildApp())
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(res.status).to.equal(400);
      expect(registry.listHouseholds()).to.have.length(0);
      expect(provisionedHouseholdId).to.not.equal(undefined);
      expect(DatabaseManager.isProvisionedHousehold(provisionedHouseholdId)).to
        .equal(false);

      registry.provisionHouseholdDatabase = originalProvision;
    });

    it("rolls back the household row if provisioning fails, leaving /setup retryable", async () => {
      const originalProvision = registry.provisionHouseholdDatabase.bind(
        registry,
      );
      registry.provisionHouseholdDatabase = async () => {
        throw new Error("disk full");
      };

      const failedRes = await request(buildApp())
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(failedRes.status).to.equal(400);
      // The household row must not survive a failed provision — otherwise
      // alreadyProvisioned() sees it and every future /setup 404s forever,
      // with no admin recovery path (#204 code review finding).
      expect(registry.listHouseholds()).to.have.length(0);
      expect(registry.findMemberByEmail("alex@example.com")).to.equal(null);

      registry.provisionHouseholdDatabase = originalProvision;

      const retryRes = await request(buildApp())
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(retryRes.status).to.equal(302);
      expect(retryRes.headers.location).to.equal("/login");
      expect(registry.listHouseholds()).to.have.length(1);
    });

    it("404s once a household already exists, without creating a second one", async () => {
      registry.createHousehold({ name: "Existing Household" });

      const res = await request(buildApp())
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(res.status).to.equal(404);
      expect(registry.listHouseholds()).to.have.length(1);
    });

    it("handles the two-tab race: a household created between GET and POST 404s the POST", async () => {
      const app = buildApp();
      const getRes = await request(app).get("/setup");
      expect(getRes.status).to.equal(200);

      // Simulate a second tab (or a concurrent request) finishing setup first.
      registry.createHousehold({ name: "Won The Race" });

      const postRes = await request(app)
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(postRes.status).to.equal(404);
      expect(registry.listHouseholds()).to.have.length(1);
      expect(registry.findMemberByEmail("alex@example.com")).to.equal(null);
    });

    it("does not exist outside server mode", async () => {
      const res = await request(buildApp({ serverMode: false }))
        .post("/setup")
        .type("form")
        .send(validPayload());

      expect(res.status).to.equal(404);
      expect(registry.listHouseholds()).to.have.length(0);
    });

    const requiredFields = [
      "householdName",
      "displayName",
      "email",
      "password",
    ];

    for (const field of requiredFields) {
      it(`400s and re-renders the form when ${field} is missing`, async () => {
        const payload = validPayload();
        delete payload[field];

        const res = await request(buildApp())
          .post("/setup")
          .type("form")
          .send(payload);

        expect(res.status).to.equal(400);
        expect(res.text).to.include('action="/setup"');
        expect(registry.listHouseholds()).to.have.length(0);
      });
    }
  });
});
