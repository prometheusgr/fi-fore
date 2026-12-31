const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

// #1114: every file import is one batch; Undo takes back the rows it added that nobody has touched since.
describe("Undo a file import (#1114)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let counter = 0;

  const newAccount = async () => {
    counter++;
    const name = `Undo Checking ${counter}`;
    const id = await container.get("accountRepository").createAccount(name, "cash");
    return { id, name };
  };

  const importRows = (account, rows) =>
    container.get("transactionService").importTransactions(
      ["date,account,description,amount,category", ...rows.map(([date, description, amount]) => `${date},${account},${description},${amount},Misc`)].join("\n"),
    );

  const undo = (batchId) => container.get("importBatchService").undo(batchId);

  const rowsOf = (accountId) =>
    dbManager.allAsync("SELECT id, description, transfer_id FROM transactions WHERE account_id = ? ORDER BY date, id", [accountId]);

  const idOf = async (accountId, description) =>
    (await dbManager.getAsync("SELECT id FROM transactions WHERE account_id = ? AND description = ?", [accountId, description])).id;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("import-undo"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
  });

  after(async function () {
    await dbManager.close();
  });

  it("records each import's added rows as one batch and removes exactly them", async function () {
    const { id, name } = await newAccount();
    await importRows(name, [["2026-01-05", "Kept from before", -10]]);

    const result = await importRows(name, [
      ["2026-02-01", "Rent", -900],
      ["2026-02-03", "Coffee", -4],
    ]);
    expect(result.importBatchId).to.be.a("number");

    expect(await undo(result.importBatchId)).to.deep.equal({ removed: 2, kept: 0 });
    expect((await rowsOf(id)).map((r) => r.description)).to.deep.equal(["Kept from before"]);
  });

  it("leaves rows skipped as duplicates out of the batch, so Undo keeps the stored ones", async function () {
    const { id, name } = await newAccount();
    await importRows(name, [["2026-02-01", "Rent", -900]]);

    const again = await importRows(name, [
      ["2026-02-01", "RENT", -900],
      ["2026-02-09", "Gym", -30],
    ]);
    expect(again.duplicatesFound).to.equal(1);

    expect(await undo(again.importBatchId)).to.deep.equal({ removed: 1, kept: 0 });
    expect((await rowsOf(id)).map((r) => r.description)).to.deep.equal(["Rent"]);
  });

  it("covers Add older history: history rows go back out too", async function () {
    const { id, name } = await newAccount();
    await importRows(name, [["2026-03-14", "Recent", -20]]);

    const history = await importRows(name, [
      ["2025-01-04", "Old", -5],
      ["2026-03-14", "Recent", -20],
    ]);
    expect(history.historyCount).to.equal(1);

    expect(await undo(history.importBatchId)).to.deep.equal({ removed: 1, kept: 0 });
    expect((await rowsOf(id)).map((r) => r.description)).to.deep.equal(["Recent"]);
  });

  describe("rows changed since the import stay", function () {
    let account;
    let batchId;

    beforeEach(async function () {
      account = await newAccount();
      const result = await importRows(account.name, [
        ["2026-04-01", "Untouched", -1],
        ["2026-04-02", "Touched", -2],
      ]);
      batchId = result.importBatchId;
    });

    const keepsTouched = async () => {
      expect(await undo(batchId)).to.deep.equal({ removed: 1, kept: 1 });
      expect((await rowsOf(account.id)).map((r) => r.description)).to.deep.equal(["Touched"]);
    };

    it("keeps a row whose category the user changed", async function () {
      await container.get("transactionService").updateTransactionCategory(await idOf(account.id, "Touched"), "Groceries");
      await keepsTouched();
    });

    it("keeps a row whose category the user confirmed as it was", async function () {
      await container.get("transactionService").updateTransactionCategory(await idOf(account.id, "Touched"), "Misc");
      await keepsTouched();
    });

    it("keeps a row whose description, amount or date the user edited", async function () {
      await dbManager.runAsync("UPDATE transactions SET amount = -2.5 WHERE id = ?", [await idOf(account.id, "Touched")]);
      await keepsTouched();
    });

    it("keeps a row the user marked reviewed", async function () {
      await container.get("transactionRepository").markAsReviewed([await idOf(account.id, "Touched")]);
      await keepsTouched();
    });

    it("keeps a row the user labeled", async function () {
      await dbManager.runAsync("INSERT INTO transaction_label_sets (transaction_id) VALUES (?)", [await idOf(account.id, "Touched")]);
      await keepsTouched();
    });

    it("keeps a row the user matched to a plan item", async function () {
      const plan = await container.get("forecastService").createForecastItem({
        category: "Misc",
        amount: -2,
        frequency: "monthly",
        target_month: "2026-04",
      });
      await dbManager.runAsync(
        "INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month) VALUES (?, ?, 'manual', '2026-04')",
        [plan.id, await idOf(account.id, "Touched")],
      );
      await keepsTouched();
    });

    it("keeps a row the user paired as a transfer", async function () {
      const other = await newAccount();
      await container.get("transferService").markAsTransfer(await idOf(account.id, "Touched"), other.id);
      await keepsTouched();
    });
  });

  it("unpairs a transfer the import paired by itself, freeing the older leg", async function () {
    const savings = await newAccount();
    const checking = await newAccount();
    await importRows(savings.name, [["2026-05-01", "From checking", 250]]);

    const result = await importRows(checking.name, [["2026-05-01", "To savings", -250]]);
    const [incoming] = await rowsOf(savings.id);
    expect(incoming.transfer_id).to.not.equal(null);

    expect(await undo(result.importBatchId)).to.deep.equal({ removed: 1, kept: 0 });
    expect(await rowsOf(checking.id)).to.deep.equal([]);
    expect((await rowsOf(savings.id))[0].transfer_id).to.equal(null);
    expect((await dbManager.getAsync("SELECT COUNT(*) AS n FROM transfers WHERE id = ?", [incoming.transfer_id])).n).to.equal(0);
  });

  it("puts a bank-anchored account's opening back, so its balance stays the bank's", async function () {
    const { id, name } = await newAccount();
    await container.get("bankLiveConnectionService").createConnection(id, "simplefin", `EXT-UNDO-${counter}`);
    await container.get("bankBalanceService").recordSnapshot(id, 4000, "2026-10-19");
    const openingOf = async () => (await dbManager.getAsync("SELECT opening_balance FROM bank_balance_snapshots WHERE account_id = ?", [id])).opening_balance;
    const before = await openingOf();

    const result = await importRows(name, [["2025-11-01", "Old rent", -700]]);
    expect(await openingOf()).to.equal(before + 700);

    await undo(result.importBatchId);
    expect(await openingOf()).to.equal(before);
  });

  it("refuses a second Undo of the same import", async function () {
    const { name } = await newAccount();
    const result = await importRows(name, [["2026-06-01", "Once", -1]]);
    await undo(result.importBatchId);

    let error;
    try {
      await undo(result.importBatchId);
    } catch (err) {
      error = err;
    }
    expect(error).to.have.property("statusCode", 409);
  });

  it("takes a folder's file imports back as one batch: one Undo removes exactly their rows (#2476)", async function () {
    const first = await newAccount();
    const second = await newAccount();
    await importRows(first.name, [["2026-07-01", "Stays", -2]]);
    const a = await importRows(first.name, [["2026-07-02", "Folder A", -3]]);
    const b = await importRows(second.name, [["2026-07-03", "Folder B1", -4], ["2026-07-04", "Folder B2", -5]]);

    const merged = await container.get("importBatchService").merge([a.importBatchId, b.importBatchId]);
    expect(merged).to.equal(a.importBatchId);

    expect(await undo(merged)).to.deep.equal({ removed: 3, kept: 0 });
    expect((await rowsOf(first.id)).map((r) => r.description)).to.deep.equal(["Stays"]);
    expect(await rowsOf(second.id)).to.deep.equal([]);
    let error;
    try {
      await undo(b.importBatchId);
    } catch (err) {
      error = err;
    }
    expect(error).to.have.property("statusCode", 404);
  });

  it("merges no batches into nothing, and one batch into itself (#2476)", async function () {
    const { name } = await newAccount();
    const only = await importRows(name, [["2026-08-01", "Alone", -1]]);
    const batches = container.get("importBatchService");
    expect(await batches.merge([])).to.equal(undefined);
    expect(await batches.merge([only.importBatchId])).to.equal(only.importBatchId);
  });

  it("refuses an import that doesn't exist", async function () {
    let error;
    try {
      await undo(999999);
    } catch (err) {
      error = err;
    }
    expect(error).to.have.property("statusCode", 404);
  });
});
