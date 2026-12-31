const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #2466: What-if is one page at /api/scenarios; its writes are Rename and dates, Duplicate, Delete with Undo.

describe("What-if routes (#2466)", () => {
  let db;
  let app;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("whatif-routes"));
    await db.waitUntilReady();
    const services = ServiceContainer.forDatabase(db);
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = services;
      next();
    });
    app.use("/api/scenarios", require("../dist/routes/scenarios").default);
    app.use(errorHandler);
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM forecasts");
    await db.runAsync("DELETE FROM scenarios");
  });

  after(async () => {
    await db.close();
  });

  async function car() {
    const res = await request(app)
      .post("/api/scenarios")
      .send({
        name: "A car",
        start_month: "2027-03",
        items: [{ category: "Automotive", title: "Car loan", amount: -420, frequency: "monthly", target_month: "2027-03", end_month: "2031-02" }],
      })
      .expect(201);
    return res.body;
  }

  it("serves the page with the chosen what-if's answer, ratios, columns and lines", async () => {
    const { id } = await car();
    const res = await request(app).get(`/api/scenarios?compare=${id}`).expect(200);
    expect(res.text).to.include('data-testid="whatif-answer"');
    expect(res.text).to.include('data-testid="net-worth-chart"');
    expect(res.text).to.include('data-testid="whatif-split"');
    expect(res.text).to.include('data-testid="whatif-compare"');
    expect(res.text).to.include("Car loan");
    expect(res.text).to.not.include("About Scenarios");
    expect(res.text.match(/<h1\b/g), "the app bar holds the one h1").to.have.length(1);
  });

  it("serves the starters on an empty page", async () => {
    const res = await request(app).get("/api/scenarios").expect(200);
    expect(res.text).to.include('data-testid="whatif-starter"');
    expect(res.text).to.not.include('data-testid="net-worth-chart"');
  });

  it("sends an old what-if address to the page with it chosen", async () => {
    const res = await request(app).get("/api/scenarios/12").expect(302);
    expect(res.headers.location).to.equal("/api/scenarios?compare=12");
  });

  for (const [method, url] of [
    ["get", "/api/scenarios/list"],
    ["get", "/api/scenarios/active"],
    ["get", "/api/scenarios/1/summary"],
    ["get", "/api/scenarios/1/items/1"],
    ["put", "/api/scenarios/1/items/1"],
    ["delete", "/api/scenarios/1/items/1"],
    ["post", "/api/scenarios/1/toggle-active"],
  ]) {
    it(`no longer answers ${method.toUpperCase()} ${url}`, async () => {
      await request(app)[method](url).send({}).expect(404);
    });
  }

  it("renames and moves the dates, keeping what it leaves out", async () => {
    const { id } = await car();
    const res = await request(app).put(`/api/scenarios/${id}`).send({ name: "A used car", start_month: "2027-05", end_month: null }).expect(200);
    expect(res.body.name).to.equal("A used car");
    expect(res.body.start_month).to.equal("2027-05");
    expect(Boolean(res.body.is_active)).to.equal(false);
  });

  it("answers an Until before From with a 400 and the reason", async () => {
    const { id } = await car();
    const res = await request(app).put(`/api/scenarios/${id}`).send({ name: "A car", start_month: "2027-05", end_month: "2027-01" }).expect(400);
    expect(res.body.error.message).to.equal("Until must be the From month or later");
  });

  it("duplicates as a Trying copy with its lines", async () => {
    const { id } = await car();
    const res = await request(app).post(`/api/scenarios/${id}/duplicate`).expect(201);
    expect(res.body.name).to.equal("A car (copy)");
    const lines = await db.allAsync("SELECT title, end_month FROM forecasts WHERE scenario_id = ?", [res.body.id]);
    expect(lines).to.deep.equal([{ title: "Car loan", end_month: "2031-02" }]);
  });

  it("deletes and restores with its lines", async () => {
    const { id } = await car();
    await request(app).delete(`/api/scenarios/${id}`).expect(200);
    expect(await db.allAsync("SELECT id FROM scenarios")).to.have.length(0);
    expect(await db.allAsync("SELECT id FROM forecasts")).to.have.length(0);
    await request(app).post(`/api/scenarios/${id}/restore`).expect(200);
    expect(await db.allAsync("SELECT id, name FROM scenarios")).to.deep.equal([{ id, name: "A car" }]);
    expect(await db.allAsync("SELECT title FROM forecasts WHERE scenario_id = ?", [id])).to.deep.equal([{ title: "Car loan" }]);
  });

  it("answers a delete of an unknown what-if with a 404", async () => {
    await request(app).delete("/api/scenarios/999").expect(404);
  });

  describe("Add to plan and Take out of the plan (#2467)", () => {
    const state = (id) => db.getAsync("SELECT is_active, plan_from, plan_until FROM scenarios WHERE id = ?", [id]);

    it("creates a what-if as Trying, whatever the body says", async () => {
      const res = await request(app).post("/api/scenarios").send({ name: "A car", start_month: "2027-03", is_active: true }).expect(201);
      expect(Boolean(res.body.is_active)).to.equal(false);
    });

    it("leaves its place in the plan alone on Rename and dates", async () => {
      const { id } = await car();
      await request(app).put(`/api/scenarios/${id}`).send({ name: "A car", start_month: "2027-03", is_active: true }).expect(200);
      expect((await state(id)).is_active).to.equal(0);
    });

    it("adds what-ifs from a month, and the Undo puts them back", async () => {
      const first = await car();
      const second = await car();
      const res = await request(app).post("/api/scenarios/plan").send({ ids: [first.id, second.id], month: "2027-06" }).expect(200);
      expect(await state(first.id)).to.deep.equal({ is_active: 1, plan_from: "2027-06", plan_until: null });
      expect(await state(second.id)).to.deep.equal({ is_active: 1, plan_from: "2027-06", plan_until: null });

      await request(app).post("/api/scenarios/plan/undo").send(res.body).expect(200);
      expect(await state(first.id)).to.deep.equal({ is_active: 0, plan_from: null, plan_until: null });
      expect(await state(second.id)).to.deep.equal({ is_active: 0, plan_from: null, plan_until: null });
    });

    it("takes a what-if out of the plan from a month, and the Undo puts it back", async () => {
      const { id } = await car();
      await request(app).post("/api/scenarios/plan").send({ ids: [id], month: "2027-03" }).expect(200);
      const res = await request(app).post(`/api/scenarios/${id}/take-out`).send({ month: "2028-01" }).expect(200);
      expect(await state(id)).to.deep.equal({ is_active: 1, plan_from: "2027-03", plan_until: "2027-12" });

      await request(app).post("/api/scenarios/plan/undo").send(res.body).expect(200);
      expect(await state(id)).to.deep.equal({ is_active: 1, plan_from: "2027-03", plan_until: null });
    });

    it("answers a month that isn't one, bad ids, an unknown what-if and a bad Undo with the reason", async () => {
      const { id } = await car();
      const bad = await request(app).post("/api/scenarios/plan").send({ ids: [id], month: "soon" }).expect(400);
      expect(bad.body.error.message).to.equal("Pick a month");
      await request(app).post("/api/scenarios/plan").send({ ids: "1", month: "2027-06" }).expect(400);
      await request(app).post("/api/scenarios/plan").send({ ids: [999], month: "2027-06" }).expect(404);
      await request(app).post("/api/scenarios/999/take-out").send({ month: "2027-06" }).expect(404);
      await request(app).post("/api/scenarios/plan/undo").send({ before: [{ id, is_active: "yes", plan_from: null, plan_until: null }] }).expect(400);
    });
  });
});
