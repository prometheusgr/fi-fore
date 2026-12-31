/**
 * Issue #934: POST /api/categories/starter-offer/apply and /keep act on the household of the request.
 * Server mode is switched on by the environment, as the entrypoint does, so a missing container fails closed.
 */
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { seedV1Household, snapshot } = require("./helpers/starterV1Household");

describe("POST /api/categories/starter-offer/apply and /keep (#934)", () => {
  let desktopDb;
  let householdA;
  let householdB;
  let previousServerMode;
  let router;
  let desktopContainer;

  const reload = () => {
    for (const file of ["config/features.js", "core/requestServices.js", "routes/categories.js"]) {
      delete require.cache[path.resolve(__dirname, "../dist", file)];
    }
    router = require("../dist/routes/categories").default;
  };

  const appFor = (container) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (container) req.services = container;
      next();
    });
    app.use("/api", router);
    return app;
  };

  const version = async (db) =>
    (await db.getAsync(`SELECT preference_value AS v FROM user_preferences WHERE preference_key = 'starter_defaults_version'`))?.v ?? null;

  before(async () => {
    previousServerMode = process.env.FIFORE_SERVER_MODE;
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("starter-apply-route-desktop"));
    householdA = DatabaseManager.getTestInstance(getTestDatabasePath("starter-apply-route-a"));
    householdB = DatabaseManager.getTestInstance(getTestDatabasePath("starter-apply-route-b"));
    await Promise.all([desktopDb, householdA, householdB].map((db) => db.waitUntilReady()));
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
    process.env.FIFORE_SERVER_MODE = "true";
    reload();
  });

  after(async () => {
    if (previousServerMode === undefined) delete process.env.FIFORE_SERVER_MODE;
    else process.env.FIFORE_SERVER_MODE = previousServerMode;
    reload();
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdA.close(), householdB.close()]);
  });

  beforeEach(async () => {
    await seedV1Household(householdA);
    await seedV1Household(householdB);
  });

  it("apply changes the posted lines of the requesting household and returns what changed, was skipped and was unknown", async () => {
    const res = await request(appFor(ServiceContainer.forDatabase(householdA)))
      .post("/api/categories/starter-offer/apply")
      .send({ keys: ["rent", "not-a-line"] })
      .expect(200);

    expect(res.body.success).to.equal(true);
    expect(res.body.data.applied.map((line) => line.key)).to.deep.equal(["rent"]);
    expect(res.body.data.unknown).to.deep.equal(["not-a-line"]);
    expect(res.body.data.skipped).to.deep.equal([{ name: "Child/Dependent", reason: "Childcare already exists" }]);
    const rent = await householdA.getAsync(`SELECT p.name AS parent FROM categories c JOIN categories p ON p.id = c.parent_id WHERE c.name = 'Rent'`);
    expect(rent.parent).to.equal("Home");
    expect(await version(householdA)).to.equal("2");
  });

  it("applying in household A leaves household B and the desktop database unchanged", async () => {
    const bBefore = await snapshot(householdB);
    const desktopBefore = await snapshot(desktopDb);

    await request(appFor(ServiceContainer.forDatabase(householdA)))
      .post("/api/categories/starter-offer/apply")
      .send({ keys: ["rent", "home mortgage"] })
      .expect(200);

    expect(await snapshot(householdB)).to.deep.equal(bBefore);
    expect(await snapshot(desktopDb)).to.deep.equal(desktopBefore);
  });

  it("keep records the version for the requesting household only, and answers kept", async () => {
    const res = await request(appFor(ServiceContainer.forDatabase(householdA))).post("/api/categories/starter-offer/keep").expect(200);

    expect(res.body).to.deep.equal({ success: true, data: { kept: true } });
    expect(await version(householdA)).to.equal("2");
    expect(await version(householdB)).to.equal(null);
  });

  it("rejects a body without a keys array, and changes nothing", async () => {
    const before = await snapshot(householdA);

    for (const body of [{}, { keys: "rent" }, { keys: [1] }]) {
      await request(appFor(ServiceContainer.forDatabase(householdA))).post("/api/categories/starter-offer/apply").send(body).expect(400);
    }

    expect(await snapshot(householdA)).to.deep.equal(before);
  });

  it("answers 500 and changes nothing, version row included, when a write fails", async () => {
    const before = await snapshot(householdA);
    const run = householdA.runAsync.bind(householdA);
    let writes = 0;
    householdA.runAsync = async (sql, params) => {
      if (/^\s*(INSERT|UPDATE)/i.test(sql) && ++writes === 3) throw new Error("injected failure");
      return run(sql, params);
    };
    try {
      await request(appFor(ServiceContainer.forDatabase(householdA)))
        .post("/api/categories/starter-offer/apply")
        .send({ keys: ["rent", "home mortgage", "groceries"] })
        .expect(500);
    } finally {
      householdA.runAsync = run;
    }

    expect(await snapshot(householdA)).to.deep.equal(before);
  });

  it("fails closed in server mode without a household container", async () => {
    const before = await snapshot(desktopDb);

    await request(appFor()).post("/api/categories/starter-offer/apply").send({ keys: [] }).expect(500);
    await request(appFor()).post("/api/categories/starter-offer/keep").expect(500);

    expect(await snapshot(desktopDb)).to.deep.equal(before);
  });
});
