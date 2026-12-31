const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");

const { DatabaseManager } = require("../../dist/database/DatabaseManager");
const {
  HouseholdRegistry,
} = require("../../dist/database/HouseholdRegistry");
const { AuthService } = require("../../dist/auth/AuthService");

/**
 * AuthService: the seam between HouseholdRegistry's data (#106) and the
 * session cookie the middleware layer reads. Answers "who is this, and which
 * household do they belong to" (authenticate) and "is this session still
 * good" (session lookup) — see docs/HOUSEHOLD_MEMBER_MODEL.md's diagram.
 */
describe("AuthService", () => {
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
      `auth-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2)}`,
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

  async function makeMemberWithPassword(password, overrides = {}) {
    const household = registry.createHousehold({
      name: overrides.householdName ?? "Test Household",
    });
    const member = registry.addMember(household.id, {
      email: overrides.email ?? "test@example.com",
      displayName: overrides.displayName ?? "Test Member",
    });
    await authService.setPassword(member.id, password);
    return { household, member };
  }

  describe("authenticate", () => {
    it("resolves a member and household id for correct credentials", async () => {
      const { household, member } = await makeMemberWithPassword("hunter2");

      const result = await authService.authenticate(
        "test@example.com",
        "hunter2",
      );

      expect(result).to.not.equal(null);
      expect(result.member.id).to.equal(member.id);
      expect(result.householdId).to.equal(household.id);
    });

    it("is case-insensitive on email, matching how it is stored", async () => {
      await makeMemberWithPassword("hunter2", { email: "Test@Example.com" });

      const result = await authService.authenticate(
        "test@example.com",
        "hunter2",
      );

      expect(result).to.not.equal(null);
    });

    it("rejects the wrong password", async () => {
      await makeMemberWithPassword("hunter2");

      const result = await authService.authenticate(
        "test@example.com",
        "wrong",
      );

      expect(result).to.equal(null);
    });

    it("rejects an email with no member", async () => {
      const result = await authService.authenticate(
        "nobody@example.com",
        "whatever",
      );

      expect(result).to.equal(null);
    });

    it("rejects a member that has no credentials set yet (invited, not activated)", async () => {
      const household = registry.createHousehold({ name: "Household" });
      registry.addMember(household.id, {
        email: "invited@example.com",
        displayName: "Invited Member",
      });

      const result = await authService.authenticate(
        "invited@example.com",
        "anything",
      );

      expect(result).to.equal(null);
    });
  });

  describe("sessions", () => {
    it("creates a session that resolves back to the member and household", async () => {
      const { household, member } = await makeMemberWithPassword("hunter2");

      const session = await authService.createSession(member.id, household.id);
      const resolved = await authService.getSession(session.id);

      expect(resolved).to.not.equal(null);
      expect(resolved.memberId).to.equal(member.id);
      expect(resolved.householdId).to.equal(household.id);
    });

    it("returns null for an unknown session id", async () => {
      const resolved = await authService.getSession("does-not-exist");

      expect(resolved).to.equal(null);
    });

    it("mints a distinct, unguessably long session id each time", async () => {
      const { household, member } = await makeMemberWithPassword("hunter2");

      const a = await authService.createSession(member.id, household.id);
      const b = await authService.createSession(member.id, household.id);

      expect(a.id).to.not.equal(b.id);
      expect(a.id.length).to.be.greaterThan(20);
    });

    it("treats an expired session as gone", async () => {
      const { household, member } = await makeMemberWithPassword("hunter2");
      const session = await authService.createSession(member.id, household.id);

      // Force it into the past directly, rather than waiting out the real TTL.
      registry
        .getRawDatabase()
        .prepare("UPDATE sessions SET expires_at = ? WHERE id = ?")
        .run(new Date(Date.now() - 1000).toISOString(), session.id);

      const resolved = await authService.getSession(session.id);

      expect(resolved).to.equal(null);
    });

    it("destroys a session so it no longer resolves (logout)", async () => {
      const { household, member } = await makeMemberWithPassword("hunter2");
      const session = await authService.createSession(member.id, household.id);

      await authService.destroySession(session.id);

      expect(await authService.getSession(session.id)).to.equal(null);
    });
  });
});
