const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { addMonths, getCurrentMonth } = require("../dist/utils/dateUtils");

// #1469: the reading's fragment for Days, and the transactions list behind each part.

describe("Unplanned recurring routes (#1469)", function () {
  let app;
  let db;
  let container;

  const insertRow = (date, description, amount, category) =>
    db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, 1, ?, ?, ?)", [date, description, amount, category]);

  async function seedSubscriptions() {
    for (let back = 1; back <= 4; back++) {
      const month = addMonths(getCurrentMonth(), -back);
      await insertRow(`${month}-09`, "CLOUDSTORE 991", -9.99, "Storage");
      await insertRow(`${month}-12`, "CODEHOST INC", -21, "Software");
      await insertRow(`${month}-15`, `Corner cafe ${back}`, -4.5 * back, "Software");
    }
  }

  before(async function () {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("unplanned-recurring-routes"));
    await db.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(db);

    app = express();
    app.use(express.json());
    app.use("/api", require("../dist/routes/recurringProposals").default);
    app.use("/api", require("../dist/routes/transactions").default);
    app.use(errorHandler);
  });

  beforeEach(async function () {
    for (const table of ["reconciliation_matches", "transactions", "forecasts", "recurring_proposal_dismissals", "accounts"]) {
      await db.runAsync(`DELETE FROM ${table}`);
    }
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
  });

  after(async function () {
    await db.close();
    container.clearAll();
  });

  it("renders the reading with each category linked to its charges", async function () {
    await seedSubscriptions();
    const res = await request(app).get("/api/forecasts/recurring/unplanned").expect(200);
    expect(res.text).to.include('data-testid="unplanned-recurring-reading"');
    expect(res.text.replace(/<[^>]+>/g, "")).to.include("2 recurring charges are unplanned, $31/month: Software 1, Storage 1.");
    expect(res.text).to.include('href="/api/transactions?recurring=Software"');
  });

  it("renders nothing when every recurring charge is in the plan", async function () {
    const res = await request(app).get("/api/forecasts/recurring/unplanned").expect(200);
    expect(res.text).to.equal("");
  });

  it("lists only the recurring charges behind a part, with a chip to drop the filter", async function () {
    await seedSubscriptions();
    const res = await request(app).get("/api/transactions?recurring=Software").expect(200);
    expect(res.text).to.include("CODEHOST INC");
    expect(res.text).not.to.include("Corner cafe");
    expect(res.text).not.to.include("CLOUDSTORE");
    expect(res.text).to.include("Remove filter: Recurring, unplanned");
    expect(res.text).to.include('<input type="hidden" name="recurring" value="Software" data-hidden-filter="recurring"');
  });

  it("narrows within the Unplanned filter when both are set, never past it", async function () {
    await seedSubscriptions();
    const [kept] = await db.allAsync("SELECT id FROM transactions WHERE description = 'CODEHOST INC' ORDER BY date DESC LIMIT 1");
    const real = container.get("typicalUnplannedService");
    container.override("typicalUnplannedService", { getUnplannedTransactionIds: async () => [kept.id] });
    try {
      const res = await request(app).get("/api/transactions?unplanned=1&recurring=Software").expect(200);
      expect(res.text.match(/CODEHOST INC/g)).to.have.length.greaterThan(0);
      const rowIds = [...res.text.matchAll(/data-transaction-id="(\d+)"/g)].map((m) => Number(m[1]));
      expect([...new Set(rowIds)]).to.deep.equal([kept.id]);
    } finally {
      container.override("typicalUnplannedService", real);
    }
  });
});
