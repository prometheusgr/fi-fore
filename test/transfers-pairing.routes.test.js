const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Transfer pairing routes (#979)", function () {
  this.timeout(30000);

  let app, db, container, outId, inId;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("transfer-pairing-routes"));
    await db.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(db);
    app = express();
    app.use(express.json());
    app.use("/api/transfers", require("../dist/routes/transfers").default);
  });

  after(async () => {
    await db.close();
    container.clearAll();
  });

  beforeEach(async () => {
    await db.runAsync("DELETE FROM transfer_pair_dismissals");
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM transfers");
    await db.runAsync("DELETE FROM accounts");
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash'),(2,'PayPal','cash')");
    const insert =
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?,(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1),?,?, 'Uncategorized') RETURNING id";
    outId = Number((await db.allAsync(insert, ["2026-01-09", "Checking", "To PayPal", -50]))[0].id);
    inId = Number((await db.allAsync(insert, ["2026-01-09", "PayPal", "From bank", 50]))[0].id);
  });

  const transferOf = async (id) =>
    (await db.allAsync("SELECT transfer_id FROM transactions WHERE id = ?", [id]))[0].transfer_id;
  const body = () => ({ first_transaction_id: outId, second_transaction_id: inId });

  it("pairs two transactions in one call", async () => {
    const res = await request(app).post("/api/transfers/pair").send(body());
    expect(res.status).to.equal(200);
    expect(await transferOf(outId)).to.equal(await transferOf(inId));
    expect(await transferOf(outId)).to.not.equal(null);
  });

  it("answers 400 for bad ids and 409 for a leg already paired", async () => {
    const bad = { first_transaction_id: "x", second_transaction_id: inId };
    expect((await request(app).post("/api/transfers/pair").send(bad)).status).to.equal(400);
    await request(app).post("/api/transfers/pair").send(body());
    expect((await request(app).post("/api/transfers/pair").send(body())).status).to.equal(409);
  });

  it("dismisses a pair so it is not suggested again", async () => {
    const res = await request(app).post("/api/transfers/dismiss").send(body());
    expect(res.status).to.equal(200);
    expect(await container.get("transferService").getSuggestions()).to.deep.equal([]);
  });

  it("answers 404 when dismissing an unknown transaction", async () => {
    const res = await request(app)
      .post("/api/transfers/dismiss")
      .send({ first_transaction_id: outId, second_transaction_id: 999999 });
    expect(res.status).to.equal(404);
  });

  it("pairs every unambiguous suggestion with Pair all", async () => {
    const res = await request(app).post("/api/transfers/pair-all").send({});
    expect(res.status).to.equal(200);
    expect(res.body.data.paired).to.equal(1);
    expect(await transferOf(outId)).to.not.equal(null);
  });
});
