const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  createTestServices,
  getTestDatabasePath,
} = require("./helpers/testDatabase");

// #396: a stored row only counts as a duplicate of an incoming row on the same
// account, and each stored row absorbs at most one incoming row.
describe("TransactionService duplicate matching (#396)", () => {
  let dbManager;
  let service;
  let seq = 0;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath(`duplicate-matching-${++seq}`),
    );
    await dbManager.waitUntilReady();
    service = createTestServices(dbManager).transactionService;
  });

  afterEach(async () => {
    await dbManager.close();
  });

  const HEADER = "Date,Description,Amount,Account,Category";
  const csv = (...rows) => [HEADER, ...rows].join("\n");
  const SPOTIFY_VISA = "2026-03-01,Spotify,-10.99,Visa,Subscriptions";
  const SPOTIFY_JOINT = "2026-03-01,Spotify,-10.99,Joint Card,Subscriptions";
  const COFFEE = "2026-03-02,Coffee,-4.50,Visa,Dining";

  async function stored(description) {
    return dbManager.allAsync(
      "SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account FROM transactions WHERE description = ? ORDER BY account",
      [description],
    );
  }

  describe("importing a row marked already here anyway (#2487)", () => {
    const CHECK_1 = "2026-03-05,CHECK 1234,-50.00,Visa,Bills";
    const CHECK_2 = "2026-03-05,CHECK 1235,-50.00,Visa,Bills";

    it("stores the chosen row as a new one and skips the others", async () => {
      await service.importTransactions(csv(COFFEE, CHECK_1));

      const result = await service.importTransactions(csv(COFFEE, CHECK_2, CHECK_1), { importAnywayRows: [3] });

      expect(result.success).to.equal(true);
      expect(result.count).to.equal(2);
      expect(result.duplicatesFound).to.equal(1);
      expect(await stored("Coffee")).to.have.length(1);
      expect(await stored("CHECK 1235")).to.have.length(1);
      expect(await stored("CHECK 1234")).to.have.length(2);
    });

    it("ignores a row number that is not already here", async () => {
      const result = await service.importTransactions(csv(COFFEE), { importAnywayRows: [2] });
      expect(result.count).to.equal(1);
      expect(await stored("Coffee")).to.have.length(1);
    });
  });

  describe("importTransactions", () => {
    it("imports the same charge on a second account", async () => {
      await service.importTransactions(csv(SPOTIFY_VISA));

      const result = await service.importTransactions(csv(SPOTIFY_JOINT));

      expect(result.success).to.equal(true);
      expect(result.count).to.equal(1);
      expect(await stored("Spotify")).to.deep.equal([
        { account: "Joint Card" },
        { account: "Visa" },
      ]);
    });

    it("imports identical rows in one file as separate charges", async () => {
      const result = await service.importTransactions(csv(COFFEE, COFFEE));

      expect(result.count).to.equal(2);
      expect(result.duplicatesFound).to.equal(0);
    });

    it("skips identical rows already imported from an earlier file", async () => {
      await service.importTransactions(csv(COFFEE, COFFEE));

      const result = await service.importTransactions(csv(COFFEE, COFFEE));

      expect(result.count).to.equal(0);
      expect(result.duplicatesFound).to.equal(2);
      expect(await stored("Coffee")).to.have.length(2);
    });

    it("imports n - m of n identical rows when m are stored", async () => {
      await service.importTransactions(csv(COFFEE));

      const result = await service.importTransactions(csv(COFFEE, COFFEE));

      expect(result.count).to.equal(1);
      expect(result.duplicatesFound).to.equal(1);
      expect(await stored("Coffee")).to.have.length(2);
    });

    it("imports nothing when more identical rows are stored than arrive", async () => {
      await service.importTransactions(csv(COFFEE, COFFEE, COFFEE));

      const result = await service.importTransactions(csv(COFFEE, COFFEE));

      expect(result.success).to.equal(false);
      expect(result.count).to.equal(0);
      expect(result.duplicatesFound).to.equal(2);
      expect(await stored("Coffee")).to.have.length(3);
    });
  });

  it("checks a file larger than SQLite's bound-variable limit", async () => {
    await service.importTransactions(csv(COFFEE));
    const rows = Array.from({ length: 9000 }, (_, i) => ({
      account: "Visa",
      date: "2026-03-03",
      description: `Row ${i}`,
      amount: -1,
    }));

    const flags = await service.flagStoredDuplicates([
      ...rows,
      { account: "Visa", date: "2026-03-02", description: "Coffee", amount: -4.5 },
    ]);

    expect(flags.filter(Boolean)).to.have.length(1);
  });

  describe("previewImport", () => {
    const duplicateRows = (preview) =>
      preview.transactions
        .filter((t) => t.issues.some((i) => i.column === "database_duplicate"))
        .map((t) => t.row);

    it("does not mark a charge stored on another account as already existing", async () => {
      await service.importTransactions(csv(SPOTIFY_VISA));

      const preview = await service.previewImport(csv(SPOTIFY_JOINT));

      expect(preview.existingDuplicates).to.equal(0);
      expect(preview.summary.newCount).to.equal(1);
    });

    it("marks only as many identical rows as are stored", async () => {
      await service.importTransactions(csv(COFFEE));

      const preview = await service.previewImport(csv(COFFEE, COFFEE));

      expect(preview.existingDuplicates).to.equal(1);
      expect(duplicateRows(preview)).to.deep.equal([2]);
      expect(preview.summary.newCount).to.equal(1);
      expect(preview.summary.duplicateCount).to.equal(1);
    });

    it("does not let an invalid row absorb a stored match", async () => {
      await service.importTransactions(csv(COFFEE));

      const preview = await service.previewImport(
        csv("not-a-date,Coffee,-4.50,Visa,Dining", COFFEE),
      );

      expect(preview.summary).to.include({ newCount: 0, duplicateCount: 1, invalidCount: 1 });
    });
  });

  // #2451: a bank's file spells a stored merchant differently.
  describe("description spelled differently (#2451)", () => {
    const GROCER = "2026-12-09,Neighborhood Grocer,-111.96,Rewards Card,Groceries";
    const TACO = "2026-12-11,Taco Window,-28.87,Rewards Card,Dining";

    it("skips a stored row whose description differs in case, punctuation, spacing or store number", async () => {
      await service.importTransactions(csv(GROCER, TACO));

      const result = await service.importTransactions(
        csv(
          "2026-12-09,NEIGHBORHOOD GROCER #12,-111.96,Rewards Card,Groceries",
          "2026-12-11,  taco-window. ,-28.87,Rewards Card,Dining",
        ),
      );

      expect(result.count).to.equal(0);
      expect(result.duplicatesFound).to.equal(2);
    });

    it("keeps two different merchants on the same day and amount", async () => {
      await service.importTransactions(csv(GROCER));

      const result = await service.importTransactions(
        csv("2026-12-09,Corner Pharmacy,-111.96,Rewards Card,Health"),
      );

      expect(result.count).to.equal(1);
      expect(result.duplicatesFound).to.equal(0);
    });

    it("names the stored row a skipped preview row matches", async () => {
      await service.importTransactions(csv(GROCER));

      const preview = await service.previewImport(
        csv("2026-12-09,NEIGHBORHOOD GROCER #12,-111.96,Rewards Card,Groceries"),
      );

      const issue = preview.transactions[0].issues.find((i) => i.column === "database_duplicate");
      expect(issue).to.include({ value: "Neighborhood Grocer" });
      expect(preview.summary.duplicateCount).to.equal(1);
    });
  });

  describe("importTransactionsSkipDuplicates", () => {
    it("matches on account and count", async () => {
      await service.importTransactions(csv(SPOTIFY_VISA, COFFEE));

      const result = await service.importTransactionsSkipDuplicates(
        csv(SPOTIFY_JOINT, COFFEE, COFFEE),
      );

      expect(result.count).to.equal(2);
      expect(result.duplicatesFound).to.equal(1);
      expect(await stored("Coffee")).to.have.length(2);
      expect(await stored("Spotify")).to.have.length(2);
    });
  });

  describe("importNormalizedTransactions", () => {
    // No external id: rows that carry one dedup by id alone (#233), so the fuzzy match applies only here.
    const normalized = (description, amount) => ({
      bookedAt: "2026-03-01",
      description,
      amount,
      category: "Subscriptions",
    });

    it("imports a charge already stored on another account", async () => {
      await service.importTransactions(csv(SPOTIFY_VISA));

      const result = await service.importNormalizedTransactions("Joint Card", [
        normalized("Spotify", -10.99),
      ]);

      expect(result.count).to.equal(1);
      expect(await stored("Spotify")).to.have.length(2);
    });

    it("imports n - m of n identical rows when m are stored", async () => {
      await service.importNormalizedTransactions("Joint Card", [
        normalized("Bus", -2.5),
      ]);

      const result = await service.importNormalizedTransactions("Joint Card", [
        normalized("Bus", -2.5),
        normalized("Bus", -2.5),
      ]);

      expect(result.count).to.equal(1);
      expect(result.duplicatesFound).to.equal(1);
    });
  });
});
