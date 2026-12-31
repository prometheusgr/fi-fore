const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("Past matched charges for unmatched plan items (#1554)", () => {
  let dbManager;
  let services;

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("past-charges"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM reconciliation_matches");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM forecasts WHERE id > 0");
    await dbManager.runAsync(`
      INSERT INTO forecasts (id, category, amount, frequency, target_month, notes) VALUES
      (1, 'Rent', -1500, 'monthly', '2026-01', 'Rent'),
      (2, 'Phone', -80, 'monthly', '2026-01', 'Phone')
    `);
    const rentDates = ["2026-06-01", "2026-07-02", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"];
    for (const [i, date] of rentDates.entries()) {
      await dbManager.runAsync(
        "INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (?, ?, (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), ?, -1500, 'Rent')",
        [i + 1, date, `Oakwood ${date}`],
      );
      await services.reconciliationRepo.createMatch(1, i + 1, "manual", 100, null, date.slice(0, 7));
    }
    await dbManager.runAsync(
      "INSERT INTO transactions (id, date, account_id, description, amount, category) VALUES (20, '2026-09-30', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'VERIZON', -80, 'Phone')",
    );
    await services.reconciliationRepo.createMatch(2, 20, "manual", 100, null, "2026-09");
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  it("returns each plan item's matched charges before the month, newest first, capped", async () => {
    const charges = await services.reconciliationRepo.getPastMatchedCharges([1, 2], "2026-11", 3);

    expect(charges.get(1)).to.deep.equal([
      { date: "2026-10-01", description: "Oakwood 2026-10-01", amount: -1500 },
      { date: "2026-09-01", description: "Oakwood 2026-09-01", amount: -1500 },
      { date: "2026-08-01", description: "Oakwood 2026-08-01", amount: -1500 },
    ]);
    expect(charges.get(2)).to.deep.equal([{ date: "2026-09-30", description: "VERIZON", amount: -80 }]);
  });

  it("asks for nothing when no plan item is unmatched", async () => {
    expect((await services.reconciliationRepo.getPastMatchedCharges([], "2026-11", 3)).size).to.equal(0);
  });

  it("gives Needs Review up to three past charges per unmatched plan item", async () => {
    const charges = await services.matchingService.getPastCharges({
      month: "2026-11",
      unmatched_forecasts: [{ forecast_id: 1 }, { forecast_id: 2 }],
    });

    expect(charges.get(1)).to.have.lengthOf(3);
    expect(charges.get(2)).to.have.lengthOf(1);
  });
});
