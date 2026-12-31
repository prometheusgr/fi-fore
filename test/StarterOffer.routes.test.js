/**
 * Issue #933: GET /api/categories/starter-offer returns the plan for the household of the request
 * and writes nothing.
 */
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { seedV1Household, snapshot } = require("./helpers/starterV1Household");

describe("GET /api/categories/starter-offer (#933)", () => {
  let desktopDb;
  let householdDb;
  let desktopContainer;

  const appFor = (container) => {
    const app = express();
    app.use((req, _res, next) => {
      if (container) req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/categories").default);
    return app;
  };

  before(async () => {
    desktopDb = DatabaseManager.getTestInstance(getTestDatabasePath("starter-offer-route-desktop"));
    householdDb = DatabaseManager.getTestInstance(getTestDatabasePath("starter-offer-route-household"));
    await Promise.all([desktopDb.waitUntilReady(), householdDb.waitUntilReady()]);
    desktopContainer = ServiceContainer.getInstance();
    desktopContainer.clearAll();
    desktopContainer.initialize(desktopDb);
  });

  after(async () => {
    desktopContainer.clearAll();
    await Promise.all([desktopDb.close(), householdDb.close()]);
  });

  it("is empty for a household at the current version", async () => {
    const res = await request(appFor()).get("/api/categories/starter-offer").expect(200);

    expect(res.body.data).to.deep.equal({ version: 2, lines: [], skipped: [], noticeCount: 0 });
  });

  it("returns the lines for the household the request belongs to, and writes nothing", async () => {
    await seedV1Household(householdDb);
    const before = await snapshot(householdDb);
    const desktopBefore = await snapshot(desktopDb);
    const household = ServiceContainer.forDatabase(householdDb);

    const res = await request(appFor(household)).get("/api/categories/starter-offer").expect(200);

    expect(res.body.data.lines).to.have.length(26);
    expect(res.body.data.noticeCount).to.equal(26);
    expect(res.body.data.skipped).to.deep.equal([{ name: "Child/Dependent", reason: "Childcare already exists" }]);
    expect(await snapshot(householdDb)).to.deep.equal(before);
    expect(await snapshot(desktopDb)).to.deep.equal(desktopBefore);
  });
});
