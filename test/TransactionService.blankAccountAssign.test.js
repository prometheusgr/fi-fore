const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { TransactionRepository } = require("../dist/repositories/TransactionRepository");
const {
  createTestServices,
  getTestDatabasePath,
} = require("./helpers/testDatabase");

// #424: rows stored without an account (headerless CSV) are claimed by a later
// import of the same period through a named account, instead of re-imported.
describe("TransactionService assigning blank-account rows at import (#424)", () => {
  let dbManager;
  let transactionService;
  let seq = 0;

  beforeEach(async () => {
    dbManager = DatabaseManager.getTestInstance(
      getTestDatabasePath(`blank-account-assign-${++seq}`),
    );
    await dbManager.waitUntilReady();
    ({ transactionService } = createTestServices(dbManager));
  });

  afterEach(async () => {
    await dbManager.close();
  });

  const headerless = (...rows) => rows.join("\n");
  const named = (account, ...rows) =>
    [
      "Date,Description,Amount,Account,Category",
      ...rows.map((r) => r.replace("{account}", account)),
    ].join("\n");
  const SPOTIFY = "2026-03-01,Spotify,-10.99,{account},Subscriptions";
  const COFFEE = "2026-03-02,Coffee,-4.50,{account},Dining";
  const HEADERLESS_SPOTIFY = "2026-03-01,Spotify,-10.99";
  const HEADERLESS_COFFEE = "2026-03-02,Coffee,-4.50";

  async function stored() {
    const rows = await dbManager.allAsync(
      "SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account, description FROM transactions ORDER BY id",
    );
    return rows.map((r) => `${r.account ?? ""}:${r.description}`);
  }

  async function storeBlank(description = "Spotify", amount = -10.99) {
    await dbManager.runAsync(
      `INSERT INTO transactions (date, account_id, description, amount, category)
       VALUES ('2026-03-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('')) ORDER BY name = '' DESC, id LIMIT 1), ?, ?, 'Subscriptions')`,
      [description, amount],
    );
  }

  it("a headerless import then the same period through a named account adds nothing and assigns the account", async () => {
    await transactionService.importTransactions(
      headerless(HEADERLESS_SPOTIFY, HEADERLESS_COFFEE),
    );
    expect(await stored()).to.deep.equal([":Spotify", ":Coffee"]);

    const result = await transactionService.importTransactions(
      named("Visa", SPOTIFY, COFFEE),
      { assignBlankAccounts: true },
    );

    expect(result.count).to.equal(0);
    expect(result.assignedCount).to.equal(2);
    expect(await stored()).to.deep.equal(["Visa:Spotify", "Visa:Coffee"]);
  });

  it("still imports the same charge on another account after the blank row is claimed (#396)", async () => {
    await storeBlank();

    await transactionService.importTransactions(named("Visa", SPOTIFY), {
      assignBlankAccounts: true,
    });
    await transactionService.importTransactions(named("Amex", SPOTIFY), {
      assignBlankAccounts: true,
    });

    expect(await stored()).to.deep.equal(["Visa:Spotify", "Amex:Spotify"]);
  });

  it("claims one blank row per incoming row", async () => {
    await storeBlank();
    await storeBlank();

    await transactionService.importTransactions(named("Visa", SPOTIFY), {
      assignBlankAccounts: true,
    });

    expect(await stored()).to.deep.equal(["Visa:Spotify", ":Spotify"]);
  });

  it("leaves a blank row alone when the account already holds the incoming row", async () => {
    await transactionService.importTransactions(named("Visa", SPOTIFY));
    await storeBlank();

    await transactionService.importTransactions(named("Visa", SPOTIFY), {
      assignBlankAccounts: true,
    });

    expect(await stored()).to.deep.equal(["Visa:Spotify", ":Spotify"]);
  });

  it("imports the overlap as new when not asked to assign", async () => {
    await storeBlank();

    const result = await transactionService.importTransactions(
      named("Visa", SPOTIFY),
    );

    expect(result.count).to.equal(1);
    expect(await stored()).to.deep.equal([":Spotify", "Visa:Spotify"]);
  });

  it("leaves the account-less row unassigned when the rest of the import fails", async () => {
    await storeBlank();
    await dbManager.runAsync(
      `CREATE TRIGGER fail_import BEFORE INSERT ON transactions
       BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    );

    const result = await transactionService.importTransactions(
      named("Visa", SPOTIFY, COFFEE),
      { assignBlankAccounts: true },
    );

    expect(result.success).to.equal(false);
    expect(await stored()).to.deep.equal([":Spotify"]);
  });

  it("undoes the import when a claimed row has gained an account since it was matched", async () => {
    await storeBlank();
    const [{ id }] = await dbManager.allAsync("SELECT id FROM transactions");
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Amex', 'credit')");
    await dbManager.runAsync("UPDATE transactions SET account_id = (SELECT id FROM accounts WHERE name = 'Amex') WHERE id = ?", [id]);

    let error;
    try {
      await new TransactionRepository(dbManager).insertTransactions(
        [{ date: "2026-03-02", account: "Visa", description: "Coffee", amount: -4.5, category: "Dining" }],
        [{ id, account: "Visa" }],
      );
    } catch (err) {
      error = err;
    }

    expect(error).to.be.an("error");
    expect(await stored()).to.deep.equal(["Amex:Spotify"]);
  });

  it("previews blank-account matches as rows to assign, not new rows", async () => {
    await storeBlank();

    const preview = await transactionService.previewImport(
      named("Visa", SPOTIFY, COFFEE),
    );

    expect(preview.summary).to.include({ newCount: 1, assignCount: 1 });
    const spotify = preview.transactions.find((t) => t.description === "Spotify");
    expect(spotify.issues.map((i) => i.column)).to.include("blank_account_match");
  });
});
