const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("Transfer routes (#806)", function () {
  this.timeout(30000);

  let app, db, container, txId, cardId;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("transfer-routes"));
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
    await db.runAsync("DELETE FROM transactions");
    await db.runAsync("DELETE FROM transfers");
    await db.runAsync("DELETE FROM accounts");
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1,'Checking','cash'),(2,'Card','credit')");
    cardId = 2;
    const rows = await db.allAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-01-09',(SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1),'CARD PAYMENT',-400,'Uncategorized') RETURNING id",
    );
    txId = Number(rows[0].id);
  });

  const transferId = async () => (await db.allAsync("SELECT transfer_id FROM transactions WHERE id = ?", [txId]))[0].transfer_id;

  it("lists the accounts to choose from", async () => {
    const res = await request(app).get("/api/transfers/accounts");
    expect(res.status).to.equal(200);
    expect(res.body.data.accounts).to.deep.equal([
      { id: 2, name: "Card" },
      { id: 1, name: "Checking" },
    ]);
  });

  it("marks a transaction as a transfer to the chosen account", async () => {
    const res = await request(app).post("/api/transfers/mark").send({ transaction_id: txId, other_account_id: cardId });
    expect(res.status).to.equal(200);
    expect(await transferId()).to.not.equal(null);
  });

  it("unmarks it in one call", async () => {
    await request(app).post("/api/transfers/mark").send({ transaction_id: txId, other_account_id: cardId });
    const res = await request(app).post("/api/transfers/unmark").send({ transaction_id: txId });
    expect(res.status).to.equal(200);
    expect(await transferId()).to.equal(null);
  });

  it("answers 400 for bad ids and for the transaction's own account", async () => {
    expect((await request(app).post("/api/transfers/mark").send({ transaction_id: "x", other_account_id: 2 })).status).to.equal(400);
    expect((await request(app).post("/api/transfers/mark").send({ transaction_id: txId, other_account_id: 1 })).status).to.equal(400);
  });

  it("answers 404 for an unknown transaction and 409 for one already marked", async () => {
    expect((await request(app).post("/api/transfers/mark").send({ transaction_id: 99999, other_account_id: cardId })).status).to.equal(404);
    await request(app).post("/api/transfers/mark").send({ transaction_id: txId, other_account_id: cardId });
    expect((await request(app).post("/api/transfers/mark").send({ transaction_id: txId, other_account_id: cardId })).status).to.equal(409);
  });
});
