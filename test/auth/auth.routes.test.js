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
const { createAuthRouter } = require("../../dist/routes/auth");
const { SESSION_COOKIE_NAME } = require("../../dist/auth/SessionCookie");

/**
 * Login/session routes (#107). Acceptance criteria pinned here:
 *   - login issues a session that resolves to a household id
 *   - wrong credentials are rejected
 *   - logout clears the session
 *   - the whole surface refuses outside server mode (desktop gets zero auth UI)
 */
describe("auth routes", () => {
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
      `auth-routes-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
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
      createAuthRouter({ authService, secret, serverMode, registry }),
    );
    return app;
  }

  async function createMember(password, email = "a@example.com") {
    const household = registry.createHousehold({ name: "Household" });
    const member = registry.addMember(household.id, {
      email,
      displayName: "A",
    });
    await authService.setPassword(member.id, password);
    return { household, member };
  }

  describe("GET /login", () => {
    it("renders the login form once a household exists", async () => {
      await createMember("hunter2");

      const res = await request(buildApp()).get("/login");

      expect(res.status).to.equal(200);
      expect(res.text).to.include('action="/login"');
    });

    it("does not exist outside server mode", async () => {
      const res = await request(buildApp({ serverMode: false })).get(
        "/login",
      );

      expect(res.status).to.equal(404);
    });

    it("redirects straight to /setup when the registry has zero households (#204)", async () => {
      const res = await request(buildApp()).get("/login");

      expect(res.status).to.equal(302);
      expect(res.headers.location).to.equal("/setup");
    });
  });

  describe("POST /login", () => {
    it("sets a session cookie and redirects for correct credentials", async () => {
      await createMember("hunter2");

      const res = await request(buildApp())
        .post("/login")
        .type("form")
        .send({ email: "a@example.com", password: "hunter2" });

      expect(res.status).to.equal(302);
      const setCookie = res.headers["set-cookie"] || [];
      expect(setCookie.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))).to
        .equal(true);
      // Security over Convenience: no session cookie without HttpOnly.
      expect(setCookie.some((c) => /HttpOnly/i.test(c))).to.equal(true);
    });

    it("re-renders the login form with an error for the wrong password", async () => {
      await createMember("hunter2");

      const res = await request(buildApp())
        .post("/login")
        .type("form")
        .send({ email: "a@example.com", password: "wrong" });

      expect(res.status).to.equal(401);
      expect(res.text).to.match(/invalid email or password/i);
      expect(res.headers["set-cookie"]).to.equal(undefined);
    });

    it("gives the same error for an email that does not exist, not a distinguishable one", async () => {
      const res = await request(buildApp())
        .post("/login")
        .type("form")
        .send({ email: "nobody@example.com", password: "whatever" });

      expect(res.status).to.equal(401);
      expect(res.text).to.match(/invalid email or password/i);
    });

    it("does not exist outside server mode", async () => {
      await createMember("hunter2");

      const res = await request(buildApp({ serverMode: false }))
        .post("/login")
        .type("form")
        .send({ email: "a@example.com", password: "hunter2" });

      expect(res.status).to.equal(404);
    });

    it("a cookie from successful login resolves back to the household via AuthService", async () => {
      const { household } = await createMember("hunter2");

      const res = await request(buildApp())
        .post("/login")
        .type("form")
        .send({ email: "a@example.com", password: "hunter2" });

      const setCookie = res.headers["set-cookie"][0];
      const raw = decodeURIComponent(
        setCookie.split(";")[0].split("=").slice(1).join("="),
      );
      const sessionId = raw.split(".")[0];

      const session = await authService.getSession(sessionId);
      expect(session.householdId).to.equal(household.id);
    });
  });

  describe("POST /logout", () => {
    it("destroys the underlying session, not just the cookie", async () => {
      await createMember("hunter2");
      const app = buildApp();

      const loginRes = await request(app)
        .post("/login")
        .type("form")
        .send({ email: "a@example.com", password: "hunter2" });
      const setCookie = loginRes.headers["set-cookie"][0];
      const raw = decodeURIComponent(
        setCookie.split(";")[0].split("=").slice(1).join("="),
      );
      const sessionId = raw.split(".")[0];
      expect(await authService.getSession(sessionId)).to.not.equal(null);

      const logoutRes = await request(app)
        .post("/logout")
        .set("Cookie", setCookie.split(";")[0]);
      expect(logoutRes.status).to.equal(302);

      expect(await authService.getSession(sessionId)).to.equal(null);
    });

    it("expires the cookie in the response", async () => {
      await createMember("hunter2");
      const app = buildApp();
      const loginRes = await request(app)
        .post("/login")
        .type("form")
        .send({ email: "a@example.com", password: "hunter2" });
      const loginCookie = loginRes.headers["set-cookie"][0];

      const logoutRes = await request(app)
        .post("/logout")
        .set("Cookie", loginCookie.split(";")[0]);

      const logoutCookie = (logoutRes.headers["set-cookie"] || []).find((c) =>
        c.startsWith(`${SESSION_COOKIE_NAME}=`),
      );
      expect(logoutCookie).to.not.equal(undefined);
      expect(/Expires=/i.test(logoutCookie) || /Max-Age=0/i.test(logoutCookie))
        .to.equal(true);
    });

    it("does not exist outside server mode", async () => {
      const res = await request(buildApp({ serverMode: false })).post(
        "/logout",
      );

      expect(res.status).to.equal(404);
    });
  });
});
