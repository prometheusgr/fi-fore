const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

const { DatabaseManager } = require("../../dist/database/DatabaseManager");
const {
  HouseholdRegistry,
} = require("../../dist/database/HouseholdRegistry");
const { AuthService } = require("../../dist/auth/AuthService");
const { signSessionCookie, SESSION_COOKIE_NAME } = require("../../dist/auth/SessionCookie");
const {
  createSessionAuthMiddleware,
} = require("../../dist/middleware/sessionAuth");
const {
  createHouseholdContextMiddleware,
} = require("../../dist/middleware/householdContext");
const { errorHandler } = require("../../dist/middleware/errorHandler");

/**
 * sessionAuth middleware: cookie -> session -> req.auth.householdId.
 *
 * Per docs/HOUSEHOLD_MEMBER_MODEL.md, this middleware's only obligation to
 * createHouseholdContextMiddleware() is populating req.auth.householdId —
 * these tests run both middlewares in sequence to pin that contract, the
 * same way householdContext.middleware.test.js pins householdContext's half.
 */
describe("sessionAuth middleware", () => {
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
      `session-auth-mw-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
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

  function buildApp() {
    const app = express();
    app.use(createSessionAuthMiddleware({ authService, secret }));
    app.get("/probe", (req, res) => {
      res.json({ auth: req.auth ?? null });
    });
    app.use(errorHandler);
    return app;
  }

  async function runRequest(app, cookieHeader) {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/probe`,
        cookieHeader ? { headers: { cookie: cookieHeader } } : undefined,
      );
      return { status: response.status, body: await response.json() };
    } finally {
      server.close();
    }
  }

  it("sets req.auth.householdId from a valid session cookie", async () => {
    const household = registry.createHousehold({ name: "Household" });
    const member = registry.addMember(household.id, {
      email: "a@example.com",
      displayName: "A",
    });
    await authService.setPassword(member.id, "pw");
    const session = await authService.createSession(member.id, household.id);
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(signSessionCookie(session.id, secret))}`;

    const { status, body } = await runRequest(buildApp(), cookie);

    expect(status).to.equal(200);
    expect(body.auth.householdId).to.equal(household.id);
  });

  it("leaves req.auth unset when there is no cookie", async () => {
    const { status, body } = await runRequest(buildApp());

    expect(status).to.equal(200);
    expect(body.auth).to.equal(null);
  });

  it("leaves req.auth unset for a tampered cookie", async () => {
    const household = registry.createHousehold({ name: "Household" });
    const member = registry.addMember(household.id, {
      email: "a@example.com",
      displayName: "A",
    });
    await authService.setPassword(member.id, "pw");
    const session = await authService.createSession(member.id, household.id);
    const signed = signSessionCookie(session.id, secret);
    // Flip the last character to something it provably isn't, so this test
    // is deterministic instead of a no-op tamper on the rare run where the
    // last character already happens to be "0".
    const lastChar = signed.slice(-1);
    const flippedChar = lastChar === "0" ? "1" : "0";
    const tampered = signed.slice(0, -1) + flippedChar;
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(tampered)}`;

    const { body } = await runRequest(buildApp(), cookie);

    expect(body.auth).to.equal(null);
  });

  it("leaves req.auth unset for a session that does not exist (e.g. after logout)", async () => {
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(signSessionCookie("no-such-session", secret))}`;

    const { body } = await runRequest(buildApp(), cookie);

    expect(body.auth).to.equal(null);
  });

  it("composes with createHouseholdContextMiddleware: a valid session resolves household services", async () => {
    const household = registry.createHousehold({ name: "Household" });
    await registry.provisionHouseholdDatabase(household.id);
    const member = registry.addMember(household.id, {
      email: "a@example.com",
      displayName: "A",
    });
    await authService.setPassword(member.id, "pw");
    const session = await authService.createSession(member.id, household.id);
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(signSessionCookie(session.id, secret))}`;

    const app = express();
    app.use(createSessionAuthMiddleware({ authService, secret }));
    app.use(createHouseholdContextMiddleware());
    app.get("/probe", (req, res) => {
      res.json({
        householdId: req.householdId,
        hasServices: typeof req.services?.get === "function",
      });
    });
    app.use(errorHandler);

    const { status, body } = await runRequest(app, cookie);

    expect(status).to.equal(200);
    expect(body.householdId).to.equal(household.id);
    expect(body.hasServices).to.equal(true);
  });

  it("composes with createHouseholdContextMiddleware: no session means 401, not the desktop database", async () => {
    const app = express();
    app.use(createSessionAuthMiddleware({ authService, secret }));
    app.use(createHouseholdContextMiddleware());
    app.get("/probe", (req, res) => res.json({ ok: true }));
    app.use(errorHandler);

    const { status, body } = await runRequest(app);

    expect(status).to.equal(401);
    expect(body.error.code).to.equal("UNAUTHORIZED");
  });
});
