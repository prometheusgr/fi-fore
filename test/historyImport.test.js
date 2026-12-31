const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { CheckInRepository } = require("../dist/repositories/CheckInRepository");
const { CheckInService } = require("../dist/services/CheckInService");
const {
  createTestServices,
  getTestDatabasePath,
} = require("./helpers/testDatabase");

// #1113: rows older than an account's earliest stored row import as history.
describe("History import (#1113)", () => {
  let dbManager;
  let services;
  let checking;
  let seq = 0;

  const HEADER = "Date,Description,Amount,Account,Category";
  const csv = (...rows) => [HEADER, ...rows].join("\n");

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath(`history-import-${++seq}`),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    checking = (await services.accountService.createAccount("Checking", "cash")).accountId;
    await services.accountService.createAccount("Empty Card", "credit");
  });

  afterEach(async () => {
    await dbManager.close();
  });

  async function storedHistory() {
    return dbManager.allAsync(
      "SELECT date, is_history FROM transactions ORDER BY date",
    );
  }

  function checkInService() {
    return new CheckInService(
      new CheckInRepository(dbManager),
      services.getMonthlyReconciliationUseCase,
    );
  }

  it("flags rows older than the account's earliest stored row as history, and counts them", async () => {
    await services.transactionService.importTransactions(
      csv("2026-03-05,Rent,-1200,Checking,Housing"),
    );

    const result = await services.transactionService.importTransactions(
      csv(
        "2026-01-10,Old coffee,-4,Checking,Dining",
        "2026-02-28,Old groceries,-50,Checking,Groceries",
        "2026-03-20,New coffee,-5,Checking,Dining",
      ),
    );

    expect(result.count).to.equal(3);
    expect(result.historyCount).to.equal(2);
    expect(await storedHistory()).to.deep.equal([
      { date: "2026-01-10", is_history: 1 },
      { date: "2026-02-28", is_history: 1 },
      { date: "2026-03-05", is_history: 0 },
      { date: "2026-03-20", is_history: 0 },
    ]);
  });

  it("imports nothing as history into an account with no stored rows", async () => {
    const result = await services.transactionService.importTransactions(
      csv("2025-01-10,First,-4,Checking,Dining"),
    );

    expect(result.historyCount).to.equal(0);
    expect(await storedHistory()).to.deep.equal([{ date: "2025-01-10", is_history: 0 }]);
  });

  it("flags older rows a live source pulls as history too", async () => {
    await services.transactionService.importTransactions(
      csv("2026-03-05,Rent,-1200,Checking,Housing"),
    );

    const result = await services.transactionService.importNormalizedTransactions("Checking", [
      { externalId: "sf-1", bookedAt: "2026-02-01", description: "Old", amount: -3, category: "Dining" },
    ]);

    expect(result.historyCount).to.equal(1);
    expect((await storedHistory())[0]).to.deep.equal({ date: "2026-02-01", is_history: 1 });
  });

  it("keeps history rows out of Needs Review but in the month's transactions", async () => {
    await services.transactionService.importTransactions(
      csv("2026-03-05,Rent,-1200,Checking,Housing"),
    );
    await services.transactionService.importTransactions(
      csv("2026-03-01,Old coffee,-4,Checking,Dining"),
    );

    const month = await services.getMonthlyReconciliationUseCase.execute("2026-03");

    expect(month.transactions.map((t) => t.description)).to.have.members(["Rent", "Old coffee"]);
    expect(month.unmatched_transactions.map((t) => t.description)).to.deep.equal(["Rent"]);
    expect(month.reviewed_transactions).to.deep.equal([]);
  });

  it("adds nothing to the check-in's counts and leaves last reconciled alone", async () => {
    await dbManager.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category, created_at, reviewed, reviewed_date)
       VALUES ('2026-03-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -1200, 'Housing', '2026-03-06 10:00:00', 1, '2026-03-07 10:00:00')`,
    );
    const before = await checkInService().getCheckIn();

    await services.transactionService.importTransactions(
      csv("2026-01-10,Old coffee,-4,Checking,Dining", "2026-02-11,Old lunch,-9,Checking,Dining"),
    );
    const after = await checkInService().getCheckIn();

    expect(after.lastReconciledAt).to.equal(before.lastReconciledAt);
    expect(after.attentionCount).to.equal(0);
    expect(after.newCount).to.equal(before.newCount);
  });

  it("previews rows older than the account's earliest stored row as history", async () => {
    await services.transactionService.importTransactions(
      csv("2026-03-05,Rent,-1200,Checking,Housing"),
    );

    const preview = await services.transactionService.previewImport(
      csv("2026-03-05,Rent,-1200,Checking,Housing", "2026-02-01,Old,-3,Checking,Dining"),
    );

    expect(preview.transactions.map((t) => Boolean(t.history))).to.deep.equal([false, true]);
    expect(preview.summary.historyCount).to.equal(1);
    expect(preview.summary.duplicateCount).to.equal(1);
  });

  it("adds no duplicate when a CSV overlaps synced rows with the same description", async () => {
    await services.transactionService.importNormalizedTransactions("Checking", [
      { externalId: "sf-1", bookedAt: "2026-03-05", description: "Rent", amount: -1200, category: "Housing" },
    ]);

    const result = await services.transactionService.importTransactions(
      csv("2026-03-05,Rent,-1200,Checking,Housing", "2026-02-01,Old,-3,Checking,Dining"),
    );

    expect(result.count).to.equal(1);
    expect(result.duplicatesFound).to.equal(1);
    expect(result.historyCount).to.equal(1);
  });

  describe("getHistoryRanges", () => {
    it("returns each account's earliest and latest stored date, and none for an empty account", async () => {
      await services.transactionService.importTransactions(
        csv("2026-03-05,Rent,-1200,Checking,Housing", "2025-11-02,Coffee,-4,checking ,Dining"),
      );

      const ranges = await services.transactionService.getHistoryRanges();

      expect(ranges).to.deep.equal({ [checking]: { earliest: "2025-11-02", latest: "2026-03-05" } });
    });
  });
});
