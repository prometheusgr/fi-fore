/**
 * #2683: Home's Needs you reads each imported month's reconciliation through the shared cache.
 */
const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

describe("check-in reconciliation cache (#2683)", function () {
  this.timeout(15000);
  let db;
  let container;

  before(async () => {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("check-in-reconciliation-cache"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
    await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (11, 'Checking', 'cash')");
    await db.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES
      ('2026-01-03', 11, 'Pay', 1000, 'Income'), ('2026-02-05', 11, 'Dinner', -60, 'Food')`);
  });

  after(async () => {
    if (db) await db.close();
  });

  it("reconciles each imported month once while the data holds still, and again after a write", async () => {
    const useCase = container.get("getMonthlyReconciliationUseCase");
    const original = useCase.execute.bind(useCase);
    let calls = 0;
    useCase.execute = (...args) => (calls++, original(...args));
    const checkIn = container.get("checkInService");

    const first = await checkIn.getCheckIn();
    const afterFirst = calls;
    const second = await checkIn.getCheckIn();

    expect(calls).to.equal(afterFirst);
    expect(second).to.deep.equal(first);

    await db.runAsync("INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('2026-02-06', 11, 'Lunch', -9, 'Food')");
    const third = await checkIn.getCheckIn();
    expect(calls).to.be.greaterThan(afterFirst);
    expect(third.newCount).to.equal(first.newCount + 1);
  });
});
