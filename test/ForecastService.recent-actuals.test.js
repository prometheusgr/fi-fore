// #1023: the last few matched actuals beside a forecast amount, so the amount can be dialed in without opening Transactions.
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { RECENT_ACTUALS_WINDOW } = require("../dist/services/ForecastService");

describe("ForecastService.getRecentActuals (#1023)", () => {
  let dbManager;
  let forecastService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-recent-actuals"));
    ({ forecastService } = createTestServices(dbManager));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    for (const f of await forecastService.getAllForecastItems()) {
      await forecastService.deleteForecastItem(f.id);
    }
  });

  const plan = (category) =>
    forecastService.createForecastItem({ category, amount: -600, frequency: "monthly", target_month: "2026-01", forecast_type: "transaction", account_type: "cash" });

  const matchActual = async (forecastId, date, amount, matchType = "manual") => {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Bill', ?, 'Utilities')",
      [date, amount],
    );
    const [{ id: transactionId }] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, ?)",
      [forecastId, transactionId, matchType],
    );
  };

  it("window is 3 occurrences", () => {
    expect(RECENT_ACTUALS_WINDOW).to.equal(3);
  });

  it("omits a forecast with nothing matched", async () => {
    const item = await plan("Utilities");
    const result = await forecastService.getRecentActuals([item.id]);
    expect(result.has(item.id)).to.equal(false);
  });

  it("averages and returns the latest when fewer than the window are matched", async () => {
    const item = await plan("Utilities");
    await matchActual(item.id, "2026-09-05", -600);
    await matchActual(item.id, "2026-10-05", -650);

    const actual = (await forecastService.getRecentActuals([item.id])).get(item.id);

    expect(actual).to.deep.equal({ count: 2, average: -625, last: -650 });
  });

  it("uses only the most recent window and ignores older and suggested matches", async () => {
    const item = await plan("Utilities");
    await matchActual(item.id, "2026-05-05", -1000);
    await matchActual(item.id, "2026-08-05", -600);
    await matchActual(item.id, "2026-09-05", -612);
    await matchActual(item.id, "2026-10-05", -624);
    await matchActual(item.id, "2026-11-05", -9999, "suggested");

    const actual = (await forecastService.getRecentActuals([item.id])).get(item.id);

    expect(actual).to.deep.equal({ count: 3, average: -612, last: -624 });
  });

  it("averages signed amounts when a refund is mixed in", async () => {
    const item = await plan("Utilities");
    await matchActual(item.id, "2026-08-05", -600);
    await matchActual(item.id, "2026-09-05", 120);
    await matchActual(item.id, "2026-10-05", -600);

    const actual = (await forecastService.getRecentActuals([item.id])).get(item.id);

    expect(actual).to.deep.equal({ count: 3, average: -360, last: -600 });
  });

  it("keeps forecasts apart", async () => {
    const a = await plan("Utilities");
    const b = await plan("Internet");
    await matchActual(a.id, "2026-10-05", -100);
    await matchActual(b.id, "2026-10-05", -50);

    const result = await forecastService.getRecentActuals([a.id, b.id]);

    expect(result.get(a.id).last).to.equal(-100);
    expect(result.get(b.id).last).to.equal(-50);
  });

  it("returns nothing for no ids", async () => {
    expect((await forecastService.getRecentActuals([])).size).to.equal(0);
  });
});

describe("ForecastService.getChargeHistory (#1564)", () => {
  let dbManager;
  let forecastService;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-charge-history"));
    ({ forecastService } = createTestServices(dbManager));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
  });

  const matchActual = async (forecastId, date, amount, matchType = "manual") => {
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES (?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Power co', ?, 'Utilities')",
      [date, amount],
    );
    const [{ id: transactionId }] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    await dbManager.runAsync(
      "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type) VALUES (?, ?, ?)",
      [forecastId, transactionId, matchType],
    );
  };

  const plan = () =>
    forecastService.createForecastItem({ category: "Utilities", amount: -600, frequency: "monthly", notes: "Power bill", target_month: "2026-01", forecast_type: "transaction", account_type: "cash" });

  it("gives first seen, the last charge and the average of the last three", async () => {
    const item = await plan();
    await matchActual(item.id, "2026-05-05", -1000);
    await matchActual(item.id, "2026-08-05", -600);
    await matchActual(item.id, "2026-09-05", -612);
    await matchActual(item.id, "2026-10-05", -624);
    await matchActual(item.id, "2026-11-05", -9999, "suggested");

    const history = await forecastService.getChargeHistory(item.id);

    expect(history).to.deep.equal({
      firstSeen: "2026-05-05",
      lastCharge: { date: "2026-10-05", amount: -624 },
      average: -612,
      averageCount: 3,
    });
  });

  it("dates first seen from an older past charge that matches but was never linked", async () => {
    const item = await plan();
    await matchActual(item.id, "2026-10-05", -600);

    const history = await forecastService.getChargeHistory(item.id, [{ date: "2026-08-05" }, { date: "2026-09-05" }]);

    expect(history.firstSeen).to.equal("2026-08-05");
    expect(history.lastCharge).to.deep.equal({ date: "2026-10-05", amount: -600 });
  });

  it("leaves out a look-alike past charge matched to a different forecast (#1578)", async () => {
    const item = await plan();
    const other = await plan();
    await matchActual(other.id, "2026-06-05", -600);
    const [{ id: otherCharge }] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");
    await matchActual(item.id, "2026-09-05", -600);
    await dbManager.runAsync(
      "INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-08-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Power co', -600, 'Utilities')",
    );
    const [{ id: unlinked }] = await dbManager.allAsync("SELECT MAX(id) AS id FROM transactions");

    const history = await forecastService.getChargeHistory(item.id, [
      { id: unlinked, date: "2026-08-05" },
      { id: otherCharge, date: "2026-06-05" },
    ]);

    expect(history.firstSeen).to.equal("2026-08-05");
  });

  it("is empty when nothing matched and no past charge is known", async () => {
    const item = await plan();
    expect(await forecastService.getChargeHistory(item.id)).to.deep.equal({
      firstSeen: null,
      lastCharge: null,
      average: null,
      averageCount: 0,
    });
  });
});
