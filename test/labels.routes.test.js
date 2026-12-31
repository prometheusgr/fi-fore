const fs = require("fs");
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const labelRoutes = require("../dist/routes/labels").default;
const forecastRoutes = require("../dist/routes/forecast").default;
const transactionRoutes = require("../dist/routes/transactions").default;
const { getTestDatabasePath } = require("./helpers/testDatabase");

/** #1141: the labels API, per household, and the forecast form's labels. */
describe("Labels routes (#1141)", function () {
  this.timeout(30000);

  const households = {};
  let app;

  const open = async (name) => {
    const dbPath = getTestDatabasePath(`labels-routes-${name}`);
    const dbManager = DatabaseManager.getTestInstance(dbPath);
    await dbManager.waitUntilReady();
    households[name] = { dbPath, dbManager, container: ServiceContainer.forDatabase(dbManager) };
  };

  const addTransaction = async (household, description) => {
    const [row] = await households[household].dbManager.allAsync(
      "INSERT INTO transactions (date, description, amount, category) VALUES ('2026-03-05', ?, -50, 'Home') RETURNING id",
      [description],
    );
    return row.id;
  };

  const as = (household, req) => req.set("X-Household", household);

  before(async () => {
    await open("alpha");
    await open("beta");
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.services = households[req.get("X-Household") || "alpha"].container;
      next();
    });
    app.use("/api", transactionRoutes);
    app.use("/api", forecastRoutes);
    app.use("/api", labelRoutes);
    app.use(errorHandler);
  });

  after(async () => {
    for (const { dbManager, dbPath } of Object.values(households)) {
      await dbManager.close();
      try {
        if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
      } catch {
        // Windows may still hold the file; the cleanup script sweeps it later.
      }
    }
  });

  it("sets a transaction's labels and lists them, in that household only", async () => {
    const id = await addTransaction("alpha", "Home Depot");
    const res = await as("alpha", request(app).put(`/api/transactions/${id}/labels`).send({ labels: ["rental-oak-st", "Rental-Oak-St"] }));
    expect(res.status).to.equal(200);
    expect(res.body.data.labels).to.deep.equal(["rental-oak-st"]);
    const alpha = await as("alpha", request(app).get("/api/labels"));
    expect(alpha.body.data.labels.map((l) => l.name)).to.deep.equal(["rental-oak-st"]);
    const beta = await as("beta", request(app).get("/api/labels"));
    expect(beta.body.data.labels).to.deep.equal([]);
  });

  it("reads a transaction's labels back", async () => {
    const id = await addTransaction("alpha", "Lowe's");
    await as("alpha", request(app).put(`/api/transactions/${id}/labels`).send({ labels: ["shared-apt"] }));
    const res = await as("alpha", request(app).get(`/api/transactions/${id}/labels`));
    expect(res.status).to.equal(200);
    expect(res.body.data).to.include({ inherited: false, ownSet: true });
    expect(res.body.data.labels).to.deep.equal(["shared-apt"]);
  });

  it("labels: null goes back to the plan's labels", async () => {
    const id = await addTransaction("alpha", "Ace");
    await as("alpha", request(app).put(`/api/transactions/${id}/labels`).send({ labels: [] }));
    const res = await as("alpha", request(app).put(`/api/transactions/${id}/labels`).send({ labels: null }));
    expect(res.status).to.equal(200);
    expect(res.body.data.ownSet).to.equal(false);
  });

  it("refuses a body with no labels list, a bad label or an unknown transaction", async () => {
    const id = await addTransaction("alpha", "Coffee");
    const missing = await as("alpha", request(app).put(`/api/transactions/${id}/labels`).send({}));
    expect(missing.status).to.equal(400);
    const blank = await as("alpha", request(app).put(`/api/transactions/${id}/labels`).send({ labels: [" "] }));
    expect(blank.status).to.equal(400);
    expect(blank.body.success).to.equal(false);
    const unknown = await as("alpha", request(app).put("/api/transactions/999999/labels").send({ labels: ["x"] }));
    expect(unknown.status).to.equal(404);
  });

  it("renames a label, refuses another label's name, and deletes it", async () => {
    const id = await addTransaction("beta", "Rent");
    await as("beta", request(app).put(`/api/transactions/${id}/labels`).send({ labels: ["remodel", "rental"] }));
    const list = (await as("beta", request(app).get("/api/labels"))).body.data.labels;
    const remodel = list.find((l) => l.name === "remodel");
    const conflict = await as("beta", request(app).patch(`/api/labels/${remodel.id}`).send({ name: "Rental" }));
    expect(conflict.status).to.equal(409);
    const renamed = await as("beta", request(app).patch(`/api/labels/${remodel.id}`).send({ name: "Remodel 2027" }));
    expect(renamed.status).to.equal(200);
    expect((await as("beta", request(app).get(`/api/transactions/${id}/labels`))).body.data.labels).to.deep.equal(["Remodel 2027", "rental"]);
    const deleted = await as("beta", request(app).delete(`/api/labels/${remodel.id}`));
    expect(deleted.status).to.equal(200);
    expect((await as("beta", request(app).get(`/api/transactions/${id}/labels`))).body.data.labels).to.deep.equal(["rental"]);
    expect((await as("beta", request(app).delete(`/api/labels/${remodel.id}`))).status).to.equal(404);
  });

  describe("forecast items", () => {
    const body = (extra) => ({ category: "Home", amount: -500, frequency: "monthly", target_month: "2026-01", notes: "Remodel", ...extra });

    it("create and edit save the labels the form sends", async () => {
      const created = await as("alpha", request(app).post("/api/forecast/items").send(body({ labels: ["remodel-2027"] })));
      expect(created.status).to.equal(201);
      const id = created.body.data.item.id;
      const read = await as("alpha", request(app).get(`/api/forecast/items/${id}/labels`));
      expect(read.body.data.labels).to.deep.equal(["remodel-2027"]);
      await as("alpha", request(app).put(`/api/forecast/items/${id}`).send(body({ labels: ["remodel-2027", "rental-oak-st"] })));
      expect((await as("alpha", request(app).get(`/api/forecast/items/${id}/labels`))).body.data.labels).to.deep.equal([
        "remodel-2027",
        "rental-oak-st",
      ]);
    });

    it("an edit that sends no labels keeps them", async () => {
      const created = await as("alpha", request(app).post("/api/forecast/items").send(body({ labels: ["keep-me"] })));
      const id = created.body.data.item.id;
      await as("alpha", request(app).put(`/api/forecast/items/${id}`).send(body({ amount: -450 })));
      expect((await as("alpha", request(app).get(`/api/forecast/items/${id}/labels`))).body.data.labels).to.deep.equal(["keep-me"]);
    });

    it("a one-month category change keeps the forecast's labels on that month's copy", async () => {
      const created = await as("alpha", request(app).post("/api/forecast/items").send(body({ labels: ["rental-oak-st"] })));
      const id = created.body.data.item.id;
      const res = await as("alpha", request(app).patch(`/api/forecast/items/${id}/category`).send({ category: "Utilities", scope: "occurrence", month: "2026-04" }));
      expect(res.status).to.equal(200);
      const copy = res.body.data.item;
      expect(copy.id).to.not.equal(id);
      expect((await as("alpha", request(app).get(`/api/forecast/items/${copy.id}/labels`))).body.data.labels).to.deep.equal(["rental-oak-st"]);
    });

    it("a bad label refuses the save before anything is written", async () => {
      const before = (await households.alpha.container.get("forecastService").getAllForecastItems()).length;
      const res = await as("alpha", request(app).post("/api/forecast/items").send(body({ labels: ["x".repeat(41)] })));
      expect(res.status).to.equal(400);
      expect((await households.alpha.container.get("forecastService").getAllForecastItems()).length).to.equal(before);
    });
  });

  describe("Transactions page", () => {
    it("filters by one label and shows it as a removable chip", async () => {
      const tagged = await addTransaction("beta", "Tagged Hardware Store");
      await addTransaction("beta", "Untagged Coffee Shop");
      await as("beta", request(app).put(`/api/transactions/${tagged}/labels`).send({ labels: ["remodel-2027"] }));
      const res = await as("beta", request(app).get("/api/transactions?label=remodel-2027"));
      expect(res.status).to.equal(200);
      expect(res.text).to.include("Tagged Hardware Store");
      expect(res.text).to.not.include("Untagged Coffee Shop");
      expect(res.text).to.include('aria-label="Remove filter: Label remodel-2027"');
    });

    it("shows each row's labels", async () => {
      const tagged = await addTransaction("beta", "Rental Plumber");
      await as("beta", request(app).put(`/api/transactions/${tagged}/labels`).send({ labels: ["rental-oak-st"] }));
      const res = await as("beta", request(app).get("/api/transactions?description=Rental%20Plumber"));
      expect(res.text).to.match(/data-testid="transaction-labels"[^>]*data-transaction-id="\d+"/);
      expect(res.text).to.include('class="label-chip"');
      expect(res.text).to.include("rental-oak-st");
    });
  });
});
