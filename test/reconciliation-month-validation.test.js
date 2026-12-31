/**
 * #398: reconciliation routes reject a month that isn't YYYY-MM with 400,
 * so a crafted month never reaches a view and reflects markup.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");

const MALICIOUS = encodeURIComponent('2026-01"><img src=x onerror=alert(1)>');

describe("Reconciliation month validation (#398)", function () {
  this.timeout(15000);

  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `recon-month-validation-${process.pid}-${Date.now()}`,
  );
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, previousTestDbPath;

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");

    // Parallel mocha workers reuse processes; drop any server.ts graph bound to another file's DB.
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    let dbManager;
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();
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

  const badMonthRoutes = [
    `/api/reconciliation/${MALICIOUS}`,
    `/api/reconciliation/${MALICIOUS}/summary`,
    "/api/reconciliation/2026-13",
    "/api/reconciliation/2026-1/summary",
    `/api/category-view/${MALICIOUS}`,
    `/api/reconciliation/data/${MALICIOUS}`,
    "/api/reconciliation/data/2026-00/suggestions",
    "/api/reconciliation/data/nope/available-matches?type=forecast&itemId=1",
    "/api/reconciliation/data/nope/category-notes",
    "/api/reconciliation/data/accuracy/2026-01/2026-1x",
  ];

  for (const url of badMonthRoutes) {
    it(`returns 400 without reflecting the month for ${url}`, async function () {
      const res = await request(app).get(url);

      expect(res.status).to.equal(400);
      expect(res.text).to.not.include("<img");
    });
  }

  it("rejects a malformed forecastMonth when moving a forecast on match", async function () {
    const res = await request(app)
      .post("/api/reconciliation/data/match")
      .send({
        forecastItemId: 1,
        transactionId: 1,
        updateForecastMonth: true,
        forecastMonth: '2026-1x"><img src=x>',
      });

    expect(res.status).to.equal(400);
    expect(res.text).to.not.include("<img");
  });

  it("still renders the reconciliation page for a valid month", async function () {
    const res = await request(app).get("/api/reconciliation/2026-01");

    expect(res.status).to.equal(200);
    expect(res.text).to.include('data-recon-month="2026-01"');
  });

  it("sends a valid month's old summary address to Month (#2432)", async function () {
    await request(app).get("/api/reconciliation/2026-01/summary").expect(302).expect("Location", "/api/month");
  });

  it("still returns reconciliation data for a valid month", async function () {
    await request(app).get("/api/reconciliation/data/2026-01").expect(200);
  });
});
