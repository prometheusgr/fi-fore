/**
 * #1715: Days defers the Reviewed list; GET /api/needs-review/:month/reviewed serves its rows on expand.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");

describe("Reviewed rows route (#1715)", function () {
  this.timeout(15000);

  const MONTH = "2026-01";
  const sandbox = path.join(process.cwd(), "test", "data", `reviewed-route-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, previousTestDbPath, reviewedId, openId;

  async function addTransaction(description) {
    const res = await request(app)
      .post("/api/transactions")
      .send({ date: `${MONTH}-06`, account: "Checking", description, amount: -18, category: "Dining" })
      .expect(201);
    return res.body.data.transaction.id;
  }

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    let dbManager;
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();
    reviewedId = await addTransaction("Corner <Shop>");
    openId = await addTransaction("Still open");
    await request(app)
      .post("/api/reconciliation/data/bulk-mark-reviewed")
      .send({ forecast_occurrences: [], transaction_ids: [reviewedId], month: MONTH })
      .expect(200);
  });

  after(async function () {
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  it("lists only the month's reviewed rows, escaped, each with its undo action", async function () {
    const res = await request(app).get(`/api/needs-review/${MONTH}/reviewed`).expect(200);

    expect(res.text.match(/data-testid="txn-row"/g)).to.have.lengthOf(1);
    expect(res.text).to.include("Corner &lt;Shop&gt;");
    expect(res.text).to.include(`data-transaction-id="${reviewedId}"`);
    expect(res.text).to.not.include(`data-transaction-id="${openId}"`);
  });

  it("the full Days page no longer carries the reviewed rows", async function () {
    const res = await request(app).get(`/days?month=${MONTH}`).expect(200);

    expect(res.text).to.include("Show reviewed (1)");
    expect(res.text).to.not.include('data-surface="reviewed"');
  });

  it("rejects a malformed month", async function () {
    await request(app).get("/api/needs-review/2026-13x/reviewed").expect(400);
  });
});
