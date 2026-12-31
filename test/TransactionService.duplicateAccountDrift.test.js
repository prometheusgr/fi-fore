const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  createTestServices,
  getTestDatabasePath,
} = require("./helpers/testDatabase");

// #403: drift between a stored row's account text and the incoming one must
// not turn an overlapping import into a re-import.
describe("TransactionService duplicate matching across account drift (#403)", () => {
  let dbManager;
  let services;
  let seq = 0;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath(`duplicate-account-drift-${++seq}`),
    );
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
  });

  afterEach(async () => {
    await dbManager.close();
  });

  const HEADER = "Date,Description,Amount,Account,Category";
  const csv = (...rows) => [HEADER, ...rows].join("\n");
  const statement = (account) =>
    csv(
      `2026-03-01,Spotify,-10.99,${account},Subscriptions`,
      `2026-03-02,Coffee,-4.50,${account},Dining`,
    );

  async function storedAccounts() {
    const rows = await dbManager.allAsync(
      "SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account FROM transactions ORDER BY id",
    );
    return rows.map((r) => r.account);
  }

  async function storeRaw(account) {
    await dbManager.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category)
       VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) ORDER BY id LIMIT 1), 'Spotify', -10.99, 'Subscriptions')`,
      [account],
    );
  }

  const spotifyOn = (account) => ({
    account,
    date: "2026-03-01",
    description: "Spotify",
    amount: -10.99,
  });

  describe("account rename", () => {
    it("re-importing an overlapping statement after a rename adds nothing", async () => {
      const { accountService, transactionService } = services;
      const created = await accountService.createAccount("Visa", "credit");
      await transactionService.importTransactions(statement("Visa"));

      const renamed = await accountService.updateAccount(
        created.accountId,
        "Visa Rewards",
        "credit",
      );
      const result = await transactionService.importTransactions(
        statement("Visa Rewards"),
      );

      expect(renamed.success).to.equal(true);
      expect(result.count).to.equal(0);
      expect(result.duplicatesFound).to.equal(2);
      expect(await storedAccounts()).to.deep.equal(["Visa Rewards", "Visa Rewards"]);
    });

    it("carries rows stored with case or whitespace drift over to the new name", async () => {
      const { accountService } = services;
      const created = await accountService.createAccount("Visa", "credit");
      await storeRaw("VISA ");

      await accountService.updateAccount(created.accountId, "Visa Rewards", "credit");

      expect(await storedAccounts()).to.deep.equal(["Visa Rewards"]);
    });

    it("leaves other accounts' rows alone", async () => {
      const { accountService, transactionService } = services;
      const visa = await accountService.createAccount("Visa", "credit");
      await accountService.createAccount("Joint Card", "credit");
      await transactionService.importTransactions(
        csv("2026-03-01,Spotify,-10.99,Joint Card,Subscriptions"),
      );

      await accountService.updateAccount(visa.accountId, "Visa Rewards", "credit");

      expect(await storedAccounts()).to.deep.equal(["Joint Card"]);
    });

    it("rolls the rename back when the account update fails", async () => {
      const { accountService, transactionService } = services;
      const visa = await accountService.createAccount("Visa", "credit");
      await transactionService.importTransactions(statement("Visa"));
      await dbManager.runAsync(
        `CREATE TRIGGER fail_account_rename BEFORE UPDATE ON accounts
         BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
      );

      const result = await accountService.updateAccount(
        visa.accountId,
        "Visa Rewards",
        "credit",
      );

      expect(result.success).to.equal(false);
      expect(await storedAccounts()).to.deep.equal(["Visa", "Visa"]);
    });
  });

  describe("case and whitespace drift", () => {
    it("treats a stored row as a duplicate regardless of account case", async () => {
      await services.transactionService.importTransactions(statement("VISA"));

      const result = await services.transactionService.importTransactions(
        statement("Visa"),
      );

      expect(result.count).to.equal(0);
      expect(result.duplicatesFound).to.equal(2);
    });

    it("treats a stored row with padded account text as a duplicate", async () => {
      await services.accountService.createAccount("Visa", "credit");
      await storeRaw("Visa  ");

      const flags = await services.transactionService.flagStoredDuplicates([
        spotifyOn("Visa"),
      ]);

      expect(flags).to.deep.equal([true]);
    });

    it("marks the drifted row as already existing in the preview", async () => {
      await services.transactionService.importTransactions(statement("VISA"));

      const preview = await services.transactionService.previewImport(
        statement("Visa"),
      );

      expect(preview.existingDuplicates).to.equal(2);
    });
  });

  describe("blank and NULL accounts", () => {
    it("matches a legacy NULL-account row against an incoming blank-account row", async () => {
      await storeRaw(null);

      const flags = await services.transactionService.flagStoredDuplicates([
        spotifyOn(""),
      ]);

      expect(flags).to.deep.equal([true]);
    });

    it("matches a blank-account row against an incoming NULL-account row", async () => {
      await storeRaw("");

      const flags = await services.transactionService.flagStoredDuplicates([
        spotifyOn(null),
      ]);

      expect(flags).to.deep.equal([true]);
    });

    it("still does not match a blank-account row against a named account (#396)", async () => {
      await storeRaw("");

      const flags = await services.transactionService.flagStoredDuplicates([
        spotifyOn("Visa"),
      ]);

      expect(flags).to.deep.equal([false]);
    });
  });
});
