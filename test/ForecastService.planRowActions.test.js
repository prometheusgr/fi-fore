// Plan items' row actions (#2463): Change from keeps the months before it, End after sets the end month, each with its Undo.
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("ForecastService: plan row actions (#2463)", () => {
  let dbManager;
  let service;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("forecast-plan-row-actions"));
    service = createTestServices(dbManager).forecastService;
    await dbManager.waitUntilReady();
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  afterEach(async () => {
    await dbManager.runAsync("DELETE FROM savings_goals");
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts");
  });

  const groceries = (fields = {}) =>
    service.createForecastItem({ category: "Groceries", amount: -620, frequency: "monthly", target_month: "2026-01", notes: "GROCER", ...fields });

  const planAmounts = async (month) => (await service.getEffectiveMonthlyForecast(month)).expenses.items.map((item) => item.amount);

  async function matchIn(forecastId, month, transactionId) {
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed)
       VALUES (?, ?, (SELECT id FROM accounts ORDER BY id LIMIT 1), 'GROCER', -600, 'Groceries', 0)`,
      [transactionId, `${month}-05`],
    );
    await dbManager.runAsync(
      `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month) VALUES (?, ?, 'manual', ?, ?)`,
      [forecastId, transactionId, month, month],
    );
  }

  const matchOwner = async (transactionId) =>
    (await dbManager.getAsync("SELECT forecast_item_id FROM reconciliation_matches WHERE transaction_id = ?", [transactionId])).forecast_item_id;

  const skipOwner = async (month) => (await dbManager.getAsync("SELECT forecast_id FROM forecast_cancellations WHERE cancelled_month = ?", [month])).forecast_id;

  describe("changeAmountFrom", () => {
    it("plans the new amount from the month on, while months before it keep the old one", async () => {
      const line = await groceries();

      const result = await service.changeAmountFrom(line.id, "2026-12", -707);

      expect(result.item.id).to.equal(line.id);
      expect(result.item.amount).to.equal(-707);
      expect(result.item.target_month).to.equal("2026-12");
      expect(result.previousAmount).to.equal(-620);
      const history = await service.getForecastItem(result.historyId);
      expect(history).to.include({ amount: -620, target_month: "2026-01", end_month: "2026-11", notes: "GROCER", category: "Groceries" });
      expect(await planAmounts("2026-11")).to.deep.equal([-620]);
      expect(await planAmounts("2026-12")).to.deep.equal([-707]);
      expect(await planAmounts("2027-03")).to.deep.equal([-707]);
    });

    it("leaves earlier months' matches and skips with the old amount, and later ones on the line", async () => {
      const line = await groceries();
      await matchIn(line.id, "2026-10", 9001);
      await matchIn(line.id, "2026-12", 9002);
      await service.cancelForecast(line.id, "2026-03", false);
      await service.cancelForecast(line.id, "2027-02", false);

      const { historyId } = await service.changeAmountFrom(line.id, "2026-12", -707);

      expect(await matchOwner(9001)).to.equal(historyId);
      expect(await matchOwner(9002)).to.equal(line.id);
      expect(await skipOwner("2026-03")).to.equal(historyId);
      expect(await skipOwner("2027-02")).to.equal(line.id);
      expect(await planAmounts("2026-03")).to.deep.equal([]);
    });

    it("Undo puts the line back as it was, with its months", async () => {
      const line = await groceries();
      await matchIn(line.id, "2026-10", 9003);
      await service.cancelForecast(line.id, "2026-03", false);
      const change = await service.changeAmountFrom(line.id, "2026-12", -707);

      const item = await service.undoChangeAmountFrom(line.id, change);

      expect(item).to.include({ id: line.id, amount: -620, target_month: "2026-01" });
      expect(await service.getForecastItem(change.historyId)).to.equal(null);
      expect(await matchOwner(9003)).to.equal(line.id);
      expect(await skipOwner("2026-03")).to.equal(line.id);
      expect(await planAmounts("2026-11")).to.deep.equal([-620]);
    });

    it("changes the amount in place when the line has no month before it, and Undo sets it back", async () => {
      const line = await groceries({ target_month: "2027-01" });

      const change = await service.changeAmountFrom(line.id, "2026-12", -707);

      expect(change.historyId).to.equal(null);
      expect(change.item).to.include({ id: line.id, amount: -707, target_month: "2027-01" });
      expect(await service.undoChangeAmountFrom(line.id, change)).to.include({ amount: -620 });
    });

    it("keeps a yearly line on its month: the new amount starts at its next occurrence", async () => {
      const line = await service.createForecastItem({ category: "Insurance", amount: -1200, frequency: "yearly", target_month: "2025-04" });

      const { item, historyId } = await service.changeAmountFrom(line.id, "2026-12", -1300);

      expect(item.target_month).to.equal("2027-04");
      expect(await service.getForecastItem(historyId)).to.include({ amount: -1200, target_month: "2025-04", end_month: "2026-11" });
    });

    it("refuses a one-time line and a line that ended before the month", async () => {
      const once = await service.createForecastItem({ category: "Repair", amount: -300, frequency: "once", target_month: "2026-12" });
      const ended = await groceries({ end_month: "2026-06" });

      await expectRejection(service.changeAmountFrom(once.id, "2026-12", -350), /one-time/);
      await expectRejection(service.changeAmountFrom(ended.id, "2026-12", -700), /ended/);
    });
  });

  describe("changeAmountFrom, refused", () => {
    it("refuses a line a savings goal counts its progress on, whose matches must stay on it", async () => {
      const line = await groceries({ category: "Savings", notes: "To Rainy Day" });
      await dbManager.runAsync(`INSERT INTO savings_goals (name, amount, target_month, forecast_id) VALUES ('Rainy day', 5000, '2028-01', ?)`, [line.id]);

      await expectRejection(service.changeAmountFrom(line.id, "2026-12", -500), /savings goal/);
      expect((await service.getForecastItem(line.id)).amount).to.equal(-620);
    });

    it("refuses a what-if line, which changes on What-if", async () => {
      const scenario = await dbManager.getAsync(`INSERT INTO scenarios (name, start_month, is_active) VALUES ('Move', '2026-06', 0) RETURNING id`);
      const line = await groceries({ scenario_id: scenario.id, target_month: undefined });

      await expectRejection(service.changeAmountFrom(line.id, "2026-12", -700), /What-if/);
    });

    it("Undo refuses a line that wasn't split from this one", async () => {
      const line = await groceries();
      const other = await service.createForecastItem({ category: "Fuel", amount: -140, frequency: "monthly", target_month: "2025-01", end_month: "2026-06" });
      await service.changeAmountFrom(line.id, "2026-12", -707);

      await expectRejection(service.undoChangeAmountFrom(line.id, { historyId: other.id, previousAmount: -620 }), /can no longer be undone/);
      expect(await service.getForecastItem(other.id)).to.include({ amount: -140 });
    });
  });

  describe("setEndMonth", () => {
    it("ends the line after the month, and Undo puts back the end it had", async () => {
      const line = await groceries();

      const result = await service.setEndMonth(line.id, "2026-12");

      expect(result.item.end_month).to.equal("2026-12");
      expect(result.previous).to.equal(null);
      expect(await planAmounts("2026-12")).to.deep.equal([-620]);
      expect(await planAmounts("2027-01")).to.deep.equal([]);
      const undone = await service.setEndMonth(line.id, result.previous);
      expect(undone.item.end_month).to.equal(null);
      expect(await planAmounts("2027-01")).to.deep.equal([-620]);
    });

    it("refuses an end before the line starts, and a one-time line", async () => {
      const line = await groceries({ target_month: "2027-01" });
      const once = await service.createForecastItem({ category: "Repair", amount: -300, frequency: "once", target_month: "2026-12" });

      await expectRejection(service.setEndMonth(line.id, "2026-12"), /before it starts/);
      await expectRejection(service.setEndMonth(once.id, "2026-12"), /one-time/);
    });
  });

  async function expectRejection(promise, pattern) {
    try {
      await promise;
    } catch (err) {
      expect(err.message).to.match(pattern);
      return;
    }
    expect.fail("expected a rejection");
  }
});
