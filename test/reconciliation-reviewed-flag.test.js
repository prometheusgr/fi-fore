/**
 * Reviewed items leave Needs Review, match candidates and auto-matching, but
 * still count in actuals and category forecast totals (#366).
 *
 * Forecast reviews are per month: a recurring forecast reviewed in one month
 * still needs review in the next.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");

const BASE = "/api/reconciliation/data";
const JAN = "2026-01";
const FEB = "2026-02";

const RENT_FORECAST = 1;
const GROCERIES_CATEGORY_FORECAST = 2;
const GYM_FORECAST = 3;
const RENT_TXN = 1;
const GROCER_TXN = 2;
const COFFEE_TXN = 3;

describe("Reconciliation reviewed flag (#366)", function () {
  this.timeout(15000);

  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `reviewed-flag-${process.pid}-${Date.now()}`,
  );
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, previousTestDbPath;

  const getMonth = async (month) =>
    (await request(app).get(`${BASE}/${month}`).expect(200)).body.data;
  const candidates = async (month, type, itemId) =>
    (
      await request(app)
        .get(`${BASE}/${month}/available-matches`)
        .query({ type, itemId })
        .expect(200)
    ).body.data.items;
  const markReviewed = (body) =>
    request(app).post(`${BASE}/bulk-mark-reviewed`).send(body);
  const unmarkReviewed = (body) =>
    request(app).post(`${BASE}/bulk-unmark-reviewed`).send(body);

  const unmatchedTxnIds = (data) =>
    data.unmatched_transactions.map((t) => t.transaction_id);
  const unmatchedForecastIds = (data) =>
    data.unmatched_forecasts.map((f) => f.forecast_id);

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

    // OR IGNORE: a new household already has Rent and Groceries from the starter set (#757).
    await dbManager.runAsync(
      `INSERT OR IGNORE INTO categories (name, parent_id)
       SELECT name, (SELECT id FROM categories WHERE name = 'Expense')
       FROM (SELECT 'Rent' AS name UNION ALL SELECT 'Groceries'
             UNION ALL SELECT 'Gym' UNION ALL SELECT 'Dining')`,
    );
    await dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, forecast_type, target_month) VALUES
         (${RENT_FORECAST}, 'Rent', -1000, 'monthly', 'transaction', '${JAN}'),
         (${GROCERIES_CATEGORY_FORECAST}, 'Groceries', -400, 'monthly', 'category', '${JAN}'),
         (${GYM_FORECAST}, 'Gym', -50, 'monthly', 'transaction', '${JAN}')`,
    );
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
         (${RENT_TXN}, '${JAN}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent payment', -1000, 'Rent'),
         (${GROCER_TXN}, '${JAN}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocer', -95, 'Groceries'),
         (${COFFEE_TXN}, '${JAN}-07', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Coffee', -12, 'Dining')`,
    );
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

  describe("a reviewed transaction", function () {
    before(async function () {
      await markReviewed({
        transaction_ids: [RENT_TXN, GROCER_TXN],
      }).expect(200);
    });

    it("leaves unmatched_transactions but stays in transactions and actuals", async function () {
      const data = await getMonth(JAN);

      expect(unmatchedTxnIds(data)).to.not.include(RENT_TXN);
      expect(unmatchedTxnIds(data)).to.include(COFFEE_TXN);
      const rent = data.transactions.find((t) => t.transaction_id === RENT_TXN);
      expect(rent).to.include({ reviewed: true, is_matched: false });
      expect(data.summary.total_actual_expenses).to.equal(-1000 - 95 - 12);
    });

    it("is listed in reviewed_transactions so the review can be undone (#378)", async function () {
      const data = await getMonth(JAN);
      const reviewedIds = data.reviewed_transactions.map((t) => t.transaction_id);

      expect(reviewedIds).to.include(RENT_TXN);
      expect(reviewedIds).to.not.include(COFFEE_TXN);
    });

    it("stays in its category forecast aggregation", async function () {
      const data = await getMonth(JAN);
      const groceries = data.category_forecast_aggregations.find(
        (a) => a.forecast.forecast_id === GROCERIES_CATEGORY_FORECAST,
      );

      expect(groceries.transactions.map((t) => t.transaction_id)).to.include(
        GROCER_TXN,
      );
      expect(groceries.actualTotal).to.equal(-95);
    });

    it("is not offered as a match candidate for a forecast", async function () {
      const items = await candidates(JAN, "forecast", RENT_FORECAST);
      const ids = items.map((t) => t.transaction_id);

      expect(ids).to.not.include(RENT_TXN);
      expect(ids).to.include(COFFEE_TXN);
    });

    it("is skipped by auto-matching suggestions", async function () {
      const res = await request(app).get(`${BASE}/${JAN}/suggestions`).expect(200);
      const suggestedTxnIds = res.body.data.map((s) => s.transaction_id);

      expect(suggestedTxnIds).to.not.include(RENT_TXN);
    });

    it("returns to Needs Review after undoing the review", async function () {
      await unmarkReviewed({ transaction_ids: [RENT_TXN] }).expect(200);
      const data = await getMonth(JAN);

      expect(unmatchedTxnIds(data)).to.include(RENT_TXN);
      const rent = data.transactions.find((t) => t.transaction_id === RENT_TXN);
      expect(rent.reviewed).to.equal(false);
    });
  });

  describe("review request validation", function () {
    it("rejects non-integer ids", async function () {
      await markReviewed({ transaction_ids: ["abc"] }).expect(400);
      await markReviewed({ forecast_ids: [{}], month: JAN }).expect(400);
    });

    it("rejects an impossible month", async function () {
      await markReviewed({ forecast_ids: [GYM_FORECAST], month: "2026-13" }).expect(400);
    });

    it("ignores a forecast deleted since the page loaded", async function () {
      await markReviewed({ forecast_ids: [999], month: JAN }).expect(200);
    });
  });

  describe("a reviewed forecast", function () {
    it("requires the month it is reviewed for", async function () {
      await markReviewed({ forecast_ids: [GYM_FORECAST] }).expect(400);
      await unmarkReviewed({ forecast_ids: [GYM_FORECAST] }).expect(400);
    });

    it("leaves unmatched_forecasts for that month only", async function () {
      await markReviewed({ forecast_ids: [GYM_FORECAST], month: JAN }).expect(
        200,
      );

      const jan = await getMonth(JAN);
      expect(unmatchedForecastIds(jan)).to.not.include(GYM_FORECAST);
      const gym = jan.forecast_items.find((f) => f.forecast_id === GYM_FORECAST);
      expect(gym).to.include({ reviewed: true, forecasted_amount: -50 });
      expect(jan.summary.total_forecasted_expenses).to.equal(-1000 - 400 - 50);

      const feb = await getMonth(FEB);
      expect(unmatchedForecastIds(feb)).to.include(GYM_FORECAST);
    });

    it("is listed in reviewed_forecasts for that month only (#378)", async function () {
      const reviewedIds = (data) => data.reviewed_forecasts.map((f) => f.forecast_id);

      expect(reviewedIds(await getMonth(JAN))).to.deep.equal([GYM_FORECAST]);
      expect(reviewedIds(await getMonth(FEB))).to.deep.equal([]);
    });

    it("is not offered as a match candidate for a transaction", async function () {
      const items = await candidates(JAN, "transaction", COFFEE_TXN);
      const ids = items.map((f) => f.forecast_id);

      expect(ids).to.not.include(GYM_FORECAST);
      expect(ids).to.include(RENT_FORECAST);
    });

    it("returns to Needs Review after undoing the review", async function () {
      await unmarkReviewed({ forecast_ids: [GYM_FORECAST], month: JAN }).expect(
        200,
      );

      const jan = await getMonth(JAN);
      expect(unmatchedForecastIds(jan)).to.include(GYM_FORECAST);
    });
  });

  describe("review counts (#352)", function () {
    const ALL_FORECASTS = [RENT_FORECAST, GROCERIES_CATEGORY_FORECAST, GYM_FORECAST];
    const ALL_TXNS = [RENT_TXN, GROCER_TXN, COFFEE_TXN];

    before(async function () {
      await unmarkReviewed({ forecast_ids: ALL_FORECASTS, transaction_ids: ALL_TXNS, month: FEB }).expect(200);
      await markReviewed({ forecast_ids: [GYM_FORECAST], transaction_ids: [COFFEE_TXN], month: FEB }).expect(200);
    });

    after(async function () {
      await unmarkReviewed({ forecast_ids: ALL_FORECASTS, transaction_ids: ALL_TXNS, month: FEB }).expect(200);
    });

    it("count only rows that changed, not already-reviewed or missing ids", async function () {
      const res = await markReviewed({
        forecast_ids: [GYM_FORECAST, RENT_FORECAST, 999],
        transaction_ids: [COFFEE_TXN, RENT_TXN, 999],
        month: FEB,
      }).expect(200);

      expect(res.body.data).to.include({
        forecasts_updated: 1,
        transactions_updated: 1,
        message: "Marked 2 items as reviewed",
      });
    });
  });

  describe("review changed rows (#416)", function () {
    const ALL_FORECASTS = [RENT_FORECAST, GROCERIES_CATEGORY_FORECAST, GYM_FORECAST];
    const ALL_TXNS = [RENT_TXN, GROCER_TXN, COFFEE_TXN];
    const MAR = "2026-03";

    beforeEach(async function () {
      await unmarkReviewed({ forecast_ids: ALL_FORECASTS, transaction_ids: ALL_TXNS, month: MAR }).expect(200);
      await markReviewed({ forecast_ids: [GYM_FORECAST], transaction_ids: [COFFEE_TXN], month: MAR }).expect(200);
    });

    after(async function () {
      await unmarkReviewed({ forecast_ids: ALL_FORECASTS, transaction_ids: ALL_TXNS, month: MAR }).expect(200);
    });

    it("mark returns only the ids it changed, for Undo", async function () {
      const res = await markReviewed({
        forecast_ids: [GYM_FORECAST, RENT_FORECAST],
        transaction_ids: [COFFEE_TXN, RENT_TXN],
        month: MAR,
      }).expect(200);

      expect(res.body.data.changed_forecast_occurrences).to.deep.equal([
        { forecast_id: RENT_FORECAST, occurrence_month: MAR },
      ]);
      expect(res.body.data.changed_transaction_ids).to.deep.equal([RENT_TXN]);
    });

    it("unmark counts the rows it returned", async function () {
      const res = await unmarkReviewed({
        forecast_ids: [GYM_FORECAST, RENT_FORECAST],
        transaction_ids: [COFFEE_TXN, RENT_TXN],
        month: MAR,
      }).expect(200);

      expect(res.body.data.message).to.equal("Returned 2 items to Needs Review");
    });

    it("unmark of one changed row reads singular", async function () {
      const res = await unmarkReviewed({ transaction_ids: [COFFEE_TXN, RENT_TXN] }).expect(200);

      expect(res.body.data.message).to.equal("Returned 1 item to Needs Review");
    });
  });
});
