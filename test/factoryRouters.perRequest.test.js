const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const {
  createOnboardingRouter,
} = require("../dist/routes/onboarding");
const {
  createHouseholdContextMiddleware,
} = require("../dist/middleware/householdContext");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/**
 * The onboarding router is built by a factory that took its
 * services as pre-resolved instances, injected once at startup. That makes them
 * household-blind: every request reaches whichever database the process
 * happened to wire up. They must resolve per request like every other route,
 * while keeping the direct-injection seam the existing tests rely on.
 */
describe("factory routers resolve services per request", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `factory-routers-${process.pid}-${Date.now()}`
  );
  const householdsRoot = path.join(sandbox, "households");
  let previousTestDbPath;

  before(async () => {
    fs.mkdirSync(path.join(householdsRoot, "alpha"), { recursive: true });
    fs.mkdirSync(path.join(householdsRoot, "beta"), { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
    ServiceContainer.getInstance().clearAll();
    ServiceContainer.getInstance().initialize(DatabaseManager.getInstance());
    await DatabaseManager.getInstance().waitUntilReady();
  });

  after(async () => {
    await DatabaseManager.closeAll();
    ServiceContainer.getInstance().clearAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  function appFor(router, mountPath) {
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.auth = { householdId: req.headers["x-household"] };
      next();
    });
    app.use(createHouseholdContextMiddleware());
    app.use(mountPath, router);
    return app;
  }

  async function post(app, urlPath, householdId, body) {
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    try {
      const res = await fetch(
        `http://127.0.0.1:${server.address().port}${urlPath}`,
        {
          method: "POST",
          headers: {
            "x-household": householdId,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          redirect: "manual",
        }
      );
      return res.status;
    } finally {
      server.close();
    }
  }

  it("writes onboarding preferences to the requesting household's database", async () => {
    const app = appFor(createOnboardingRouter(), "/onboarding");

    const status = await post(app, "/onboarding/dismiss-guide", "alpha", {});
    expect(status).to.equal(200);

    // Read both households back through their own containers.
    const readMode = async (id) =>
      ServiceContainer.forDatabase(
        DatabaseManager.getInstanceForHousehold(id)
      )
        .get("userPreferenceService")
        .getPreference("onboarding_guide_dismissed");

    expect(await readMode("alpha")).to.equal("true");
    // beta never dismissed the guide; it must not see alpha's write.
    expect(await readMode("beta")).to.not.equal("true");
  });

  it("still accepts directly injected services, for tests and the desktop path", async () => {
    // The existing onboarding route tests rely on this seam.
    const container = ServiceContainer.forDatabase(
      DatabaseManager.getInstanceForHousehold("alpha")
    );
    const router = createOnboardingRouter({
      userPreferenceService: container.get("userPreferenceService"),
    });

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use("/onboarding", router);

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    try {
      const res = await fetch(
        `http://127.0.0.1:${server.address().port}/onboarding/landing`,
        { redirect: "manual" }
      );
      expect(res.status).to.equal(302);
    } finally {
      server.close();
    }
  });

});
