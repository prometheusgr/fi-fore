const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const {
  createHouseholdContextMiddleware,
} = require("../dist/middleware/householdContext");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");

/**
 * Household-resolution middleware: authenticated request -> household id ->
 * DatabaseManager -> ServiceContainer, attached to req for route handlers.
 *
 * Per issue #154 the container is built per request rather than cached, so a
 * container can never outlive an evicted DatabaseManager.
 */
describe("householdContext middleware", () => {
  // The households root is derived from getEffectiveDataPath(), which honors
  // TEST_DB_PATH — so pointing TEST_DB_PATH at a disposable directory keeps
  // this suite out of the real data directory without a test-only setter.
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `households-mw-${process.pid}-${Date.now()}`
  );
  const householdsRoot = path.join(sandbox, "households");
  let previousTestDbPath;

  before(() => {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
  });

  after(async () => {
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  /**
   * Creates a household's data directory, standing in for Epic 03's explicit
   * provisioning step (#106/#107). Resolution deliberately does not do this.
   */
  function provisionHousehold(householdId) {
    fs.mkdirSync(path.join(householdsRoot, householdId), { recursive: true });
  }

  /** Runs one request through the middleware and reports what it saw. */
  function runRequest(middleware, { householdId } = {}) {
    const app = express();
    app.use((req, _res, next) => {
      // Stand-in for the real auth layer, which does not exist yet.
      if (householdId !== undefined) req.auth = { householdId };
      next();
    });
    app.use(middleware);
    app.get("/probe", async (req, res) => {
      res.json({
        householdId: req.householdId,
        hasServices: typeof req.services?.get === "function",
        sameDbManagerAsFactory:
          req.dbManager === DatabaseManager.getInstanceForHousehold(householdId),
      });
    });
    // The PRODUCTION error handler, deliberately: an inline stand-in that
    // reads its own status property would hide the middleware sending a
    // status this handler does not honor.
    app.use(errorHandler);

    return new Promise((resolve, reject) => {
      const server = app.listen(0, async () => {
        try {
          const response = await fetch(
            `http://127.0.0.1:${server.address().port}/probe`
          );
          const text = await response.text();
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            // Non-JSON response; `text` carries the assertion.
          }
          resolve({ status: response.status, body, text });
        } catch (err) {
          reject(err);
        } finally {
          server.close();
        }
      });
    });
  }

  it("attaches a household id, DatabaseManager and ServiceContainer to req", async () => {
    const middleware = createHouseholdContextMiddleware();
    provisionHousehold("alpha");

    const { status, body } = await runRequest(middleware, {
      householdId: "alpha",
    });

    expect(status).to.equal(200);
    expect(body.householdId).to.equal("alpha");
    expect(body.hasServices).to.equal(true);
    expect(body.sameDbManagerAsFactory).to.equal(true);
  });

  it("resolves services that actually read the household's own database", async () => {
    const middleware = createHouseholdContextMiddleware();
    provisionHousehold("beta");
    provisionHousehold("gamma");
    const app = express();
    app.use((req, _res, next) => {
      req.auth = { householdId: req.headers["x-household"] };
      next();
    });
    app.use(middleware);
    app.post("/accounts", async (req, res) => {
      const result = await req.services
        .get("accountService")
        .createAccount(req.headers["x-name"], "cash");
      res.json(result);
    });
    app.get("/accounts", async (req, res) => {
      const accounts = await req.services.get("accountService").getAllAccounts();
      res.json(accounts.map((a) => a.name));
    });

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      const created = await fetch(`${base}/accounts`, {
        method: "POST",
        headers: { "x-household": "beta", "x-name": "Beta Checking" },
      }).then((r) => r.json());
      expect(created.success, created.message).to.equal(true);

      const beta = await fetch(`${base}/accounts`, {
        headers: { "x-household": "beta" },
      }).then((r) => r.json());
      const gamma = await fetch(`${base}/accounts`, {
        headers: { "x-household": "gamma" },
      }).then((r) => r.json());

      expect(beta).to.include("Beta Checking");
      expect(gamma).to.not.include("Beta Checking");

      // The write landed in beta's own directory under the households root,
      // not in the desktop database.
      expect(
        fs.existsSync(path.join(householdsRoot, "beta", "transactions.sqlite"))
      ).to.equal(true);
    } finally {
      server.close();
    }
  });

  it("builds a fresh container per request so none outlives its DatabaseManager", async () => {
    const seen = [];
    const middleware = createHouseholdContextMiddleware();
    provisionHousehold("delta");
    const app = express();
    app.use((req, _res, next) => {
      req.auth = { householdId: "delta" };
      next();
    });
    app.use(middleware);
    app.get("/probe", (req, res) => {
      seen.push(req.services);
      res.sendStatus(204);
    });

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      await fetch(`${base}/probe`);
      await fetch(`${base}/probe`);
    } finally {
      server.close();
    }

    expect(seen).to.have.length(2);
    expect(seen[0]).to.be.instanceOf(ServiceContainer);
    expect(seen[0]).to.not.equal(seen[1]);
  });

  it("rejects a request with no household id", async () => {
    const middleware = createHouseholdContextMiddleware();

    const { status, body } = await runRequest(middleware);

    // Asserted through the production error handler, so a status the handler
    // does not honor shows up here as a 500 rather than passing silently.
    expect(status).to.equal(401);
    expect(body.error.code).to.equal("UNAUTHORIZED");
    expect(body.error.message).to.match(/household/i);
  });

  it("rejects an invalid household id instead of falling back to the desktop database", async () => {
    const middleware = createHouseholdContextMiddleware();

    const { status, body } = await runRequest(middleware, {
      householdId: "../../etc/passwd",
    });

    expect(status).to.equal(400);
    expect(body.error.code).to.equal("BAD_REQUEST");
    expect(body.error.message).to.match(/household/i);
    // The rejected value is not echoed back to the client.
    expect(JSON.stringify(body)).to.not.include("passwd");
  });

  it("rejects a well-formed but unknown household instead of provisioning one", async () => {
    // Resolution must not double as creation. A mistyped id that silently
    // opened a brand-new empty database would look to the user exactly like
    // every account in their household had vanished, and would cost a full
    // migration run per bogus id. Households become real through Epic 03's
    // household/member model (#106/#107), not by being asked for.
    const middleware = createHouseholdContextMiddleware();

    const { status, body } = await runRequest(middleware, {
      householdId: "never-provisioned-tenant",
    });

    expect(status).to.equal(404);
    expect(body.error.message).to.match(/household/i);
    expect(
      fs.existsSync(path.join(householdsRoot, "never-provisioned-tenant"))
    ).to.equal(false);
  });

  it("serves a household once it has been provisioned", async () => {
    const middleware = createHouseholdContextMiddleware();

    // Provisioning is an explicit, separate step from resolution.
    provisionHousehold("zeta");

    const { status, body } = await runRequest(middleware, {
      householdId: "zeta",
    });

    expect(status).to.equal(200);
    expect(body.householdId).to.equal("zeta");
  });

  it("treats falsy non-string ids as missing, not malformed", async () => {
    // false and 0 are "no id", not "bad id" — they reach here from a resolver
    // reading an absent field, so the 401 is the honest answer.
    for (const falsy of [false, 0]) {
      const { status } = await runRequest(createHouseholdContextMiddleware(), {
        householdId: falsy,
      });
      expect(status, JSON.stringify(falsy)).to.equal(401);
    }
  });

  it("does not echo the unknown household id back to the client", async () => {
    // Same no-echo policy as the malformed-id branch: the response body must
    // not confirm which ids exist, or it becomes a household-existence oracle.
    const { status, text } = await runRequest(
      createHouseholdContextMiddleware(),
      { householdId: "probe-for-existence" }
    );

    expect(status).to.equal(404);
    expect(text).to.not.include("probe-for-existence");
  });

  it("checks one household's directory rather than enumerating them all", async () => {
    // listKnownHouseholdIds() readdirs the whole households root. Doing that
    // per request is an O(households) synchronous filesystem scan on the event
    // loop, so resolution asks about the one household it needs instead.
    const readdirSync = fs.readdirSync;
    const rootReads = [];
    fs.readdirSync = function (target, ...rest) {
      if (String(target) === householdsRoot) rootReads.push(String(target));
      return readdirSync.call(this, target, ...rest);
    };

    try {
      provisionHousehold("eta");
      const { status } = await runRequest(createHouseholdContextMiddleware(), {
        householdId: "eta",
      });
      expect(status).to.equal(200);
    } finally {
      fs.readdirSync = readdirSync;
    }

    expect(rootReads).to.deep.equal([]);
  });

  it("accepts a custom household resolver", async () => {
    provisionHousehold("epsilon");
    const middleware = createHouseholdContextMiddleware({
      resolveHouseholdId: (req) => req.headers["x-tenant"],
    });
    const app = express();
    app.use(middleware);
    app.get("/probe", (req, res) => res.json({ id: req.householdId }));

    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    try {
      const body = await fetch(
        `http://127.0.0.1:${server.address().port}/probe`,
        { headers: { "x-tenant": "epsilon" } }
      ).then((r) => r.json());
      expect(body.id).to.equal("epsilon");
    } finally {
      server.close();
    }
  });
});
