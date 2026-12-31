/**
 * #506: Accept all links the shown, bulk-safe suggestions in one atomic
 * request; Undo removes exactly the matches that request created.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");

const BASE = "/api/reconciliation/data";
const MAR = "2026-03";

const NETFLIX_FORECAST = 1;
const SPOTIFY_FORECAST = 2;
const GYM_FORECAST = 3;
const NETFLIX_TXN = 1;
const SPOTIFY_TXN = 2;
const GYM_TXN = 3;

const pair = (forecastId, transactionId) => ({
  forecast_id: forecastId,
  occurrence_month: MAR,
  transaction_id: transactionId,
});

describe("Accept all suggested matches (#506)", function () {
  this.timeout(15000);

  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `accept-suggestions-${process.pid}-${Date.now()}`,
  );
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, dbManager, previousTestDbPath;

  const accept = (suggestions) =>
    request(app).post(`${BASE}/${MAR}/accept-suggestions`).send({ suggestions });
  const undo = (matchIds) =>
    request(app).post(`${BASE}/undo-accept-suggestions`).send({ match_ids: matchIds });
  const unmatchedForecastIds = async () =>
    (await request(app).get(`${BASE}/${MAR}`).expect(200)).body.data.unmatched_forecasts.map(
      (f) => f.forecast_id,
    );
  const matchRows = () => dbManager.allAsync("SELECT * FROM reconciliation_matches ORDER BY id");

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");

    // Parallel mocha workers reuse processes; drop any server.ts graph bound to another file's DB.
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();

    await dbManager.runAsync(
      `INSERT OR IGNORE INTO categories (name, parent_id)
       SELECT name, (SELECT id FROM categories WHERE name = 'Expense')
       FROM (SELECT 'Streaming' AS name UNION ALL SELECT 'Music' UNION ALL SELECT 'Gym')`,
    );
    await dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, forecast_type, target_month, notes) VALUES
         (${NETFLIX_FORECAST}, 'Streaming', -15.99, 'monthly', 'transaction', '${MAR}', 'Netflix'),
         (${SPOTIFY_FORECAST}, 'Music', -9.99, 'monthly', 'transaction', '${MAR}', 'Spotify'),
         (${GYM_FORECAST}, 'Gym', -50, 'monthly', 'transaction', '${MAR}', 'Gym')`,
    );
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES
         (${NETFLIX_TXN}, '${MAR}-03', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Netflix', -15.99, 'Streaming'),
         (${SPOTIFY_TXN}, '${MAR}-04', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Spotify', -9.99, 'Music'),
         (${GYM_TXN}, '${MAR}-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Fitness club', -50, 'Gym')`,
    );
  });

  afterEach(async function () {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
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

  it("links the bulk-safe pairs it was sent and skips the rest", async function () {
    const response = await accept([
      pair(NETFLIX_FORECAST, NETFLIX_TXN),
      pair(SPOTIFY_FORECAST, SPOTIFY_TXN),
      pair(GYM_FORECAST, GYM_TXN),
      pair(NETFLIX_FORECAST, SPOTIFY_TXN),
    ]).expect(200);

    expect(response.body.data.accepted).to.equal(2);
    expect(response.body.data.match_ids).to.have.length(2);
    expect(response.body.data.message).to.equal("Linked 2 suggested matches");
    expect(await unmatchedForecastIds()).to.deep.equal([GYM_FORECAST]);

    const rows = await matchRows();
    expect(rows.map((r) => [r.forecast_item_id, r.transaction_id, r.match_type])).to.have.deep.members([
      [NETFLIX_FORECAST, NETFLIX_TXN, "suggested"],
      [SPOTIFY_FORECAST, SPOTIFY_TXN, "suggested"],
    ]);
    expect(rows.every((r) => r.occurrence_month === MAR && r.forecast_month === MAR)).to.equal(true);
  });

  it("links only the pairs the page sent, not every safe suggestion", async function () {
    const response = await accept([pair(NETFLIX_FORECAST, NETFLIX_TXN)]).expect(200);

    expect(response.body.data.accepted).to.equal(1);
    expect(await unmatchedForecastIds()).to.have.members([SPOTIFY_FORECAST, GYM_FORECAST]);
  });

  it("links nothing for ids that match no suggestion, and writes no row (#2339)", async function () {
    const response = await accept([pair(99991, 99992), pair(NETFLIX_FORECAST, 99993)]).expect(200);

    expect(response.body.data.accepted).to.equal(0);
    expect(await matchRows()).to.deep.equal([]);
  });

  it("Undo removes exactly the matches Accept all created", async function () {
    const { match_ids } = (
      await accept([pair(NETFLIX_FORECAST, NETFLIX_TXN), pair(SPOTIFY_FORECAST, SPOTIFY_TXN)]).expect(200)
    ).body.data;
    const manual = await request(app)
      .post(`${BASE}/match`)
      .send({ forecastItemId: GYM_FORECAST, transactionId: GYM_TXN, forecastMonth: MAR })
      .expect(200);
    expect(manual.body.success).to.equal(true);

    const response = await undo(match_ids).expect(200);

    expect(response.body.data.removed).to.equal(2);
    expect(response.body.data.message).to.equal("Unlinked 2 matches");
    expect(await unmatchedForecastIds()).to.have.members([NETFLIX_FORECAST, SPOTIFY_FORECAST]);
    expect((await matchRows()).map((r) => r.forecast_item_id)).to.deep.equal([GYM_FORECAST]);
  });

  it("Undo leaves a match the user re-confirmed by hand", async function () {
    const { match_ids } = (await accept([pair(NETFLIX_FORECAST, NETFLIX_TXN)]).expect(200)).body.data;
    await request(app)
      .post(`${BASE}/match`)
      .send({ forecastItemId: NETFLIX_FORECAST, transactionId: NETFLIX_TXN, forecastMonth: MAR })
      .expect(200);

    const response = await undo(match_ids).expect(200);

    expect(response.body.data.removed).to.equal(0);
    expect(await unmatchedForecastIds()).to.not.include(NETFLIX_FORECAST);
  });

  it("links nothing from a stale page whose pair is already matched", async function () {
    await request(app)
      .post(`${BASE}/match`)
      .send({ forecastItemId: NETFLIX_FORECAST, transactionId: NETFLIX_TXN, forecastMonth: MAR })
      .expect(200);

    const response = await accept([pair(NETFLIX_FORECAST, NETFLIX_TXN)]).expect(200);

    expect(response.body.data.accepted).to.equal(0);
    expect(response.body.data.match_ids).to.deep.equal([]);
    expect(await matchRows()).to.have.length(1);
  });

  it("flags the bulk-safe suggestions in the suggestions API", async function () {
    const suggestions = (await request(app).get(`${BASE}/${MAR}/suggestions`).expect(200)).body.data;
    const flagged = suggestions
      .filter((s) => s.bulk_acceptable)
      .map((s) => [s.forecast_item_id, s.transaction_id]);

    expect(flagged).to.have.deep.members([
      [NETFLIX_FORECAST, NETFLIX_TXN],
      [SPOTIFY_FORECAST, SPOTIFY_TXN],
    ]);
  });

  it("rejects more ids than a page can show", async function () {
    const many = Array.from({ length: 1001 }, (_, i) => i + 1);
    await undo(many).expect(400);
    await accept(many.map((id) => pair(id, id))).expect(400);
  });

  it("rejects a malformed body", async function () {
    await accept("all").expect(400);
    await accept([{ forecast_id: "1", transaction_id: 1, occurrence_month: MAR }]).expect(400);
    await undo(["1"]).expect(400);
    await undo([]).expect(400);
  });

  it("writes all of a batch or none of it", async function () {
    const { ReconciliationRepository } = require("../dist/repositories/ReconciliationRepository");
    const repo = new ReconciliationRepository(dbManager);
    const link = (forecastItemId, transactionId) => ({
      forecastItemId,
      transactionId,
      confidence: 100,
      forecastMonth: MAR,
      occurrenceMonth: MAR,
    });

    let failure;
    try {
      await repo.createSuggestedMatches([link(NETFLIX_FORECAST, NETFLIX_TXN), link(9999, SPOTIFY_TXN)]);
    } catch (err) {
      failure = err;
    }

    expect(failure, "a missing forecast must fail the batch").to.exist;
    expect(failure.message).to.match(/FOREIGN KEY/i);
    expect(await matchRows()).to.deep.equal([]);
  });
});
