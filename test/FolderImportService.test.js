const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const STANDARD_HEADER = "date,description,amount,account,category,balance";

describe("FolderImportService (#1720, #2476)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let folderService;
  let folder;
  let counter = 0;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("folder-import-service"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.forDatabase(dbManager);
    folderService = container.get("folderImportService");
  });

  after(async function () {
    await dbManager.close();
  });

  beforeEach(function () {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-folder-2476-"));
  });

  afterEach(function () {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  async function newAccount() {
    counter++;
    const name = `Folder Service ${counter}`;
    const { accountId } = await container.get("accountService").createAccount(name, "cash");
    return { id: accountId, name };
  }

  // A file as its Rows check left it: the mapped copy Import imports.
  function checked(filename, account, rows, extra = {}) {
    fs.writeFileSync(path.join(folder, filename), "the bank's own file");
    const standardCsv = [STANDARD_HEADER, ...rows.map(([date, description, amount, balance]) => `${date},${description},${amount},${account.name},,${balance}`)].join("\n");
    return { filename, standardCsv, route: "upload", accountIds: [account.id], importAnywayRows: [], ...extra };
  }

  describe("isFolder", function () {
    it("is true only for an existing directory", function () {
      fs.writeFileSync(path.join(folder, "plain.txt"), "x");
      expect(folderService.isFolder(folder)).to.equal(true);
      expect(folderService.isFolder(path.join(folder, "missing"))).to.equal(false);
      expect(folderService.isFolder(path.join(folder, "plain.txt"))).to.equal(false);
    });
  });

  describe("read", function () {
    it("lists the folder's CSV files by name, sorted, with their text", function () {
      fs.writeFileSync(path.join(folder, "b.csv"), "B");
      fs.writeFileSync(path.join(folder, "A.CSV"), "A");
      fs.writeFileSync(path.join(folder, "notes.txt"), "x");

      expect(folderService.read(folder)).to.deep.equal([
        { filename: "A.CSV", content: "A" },
        { filename: "b.csv", content: "B" },
      ]);
    });

    it("gives no text for a CSV it can't open", function () {
      fs.mkdirSync(path.join(folder, "odd.csv"));
      expect(folderService.read(folder)).to.deep.equal([{ filename: "odd.csv", content: null }]);
    });
  });

  describe("importChecked", function () {
    it("imports every file as one batch, moves each into archive/ and records its account", async function () {
      const first = await newAccount();
      const second = await newAccount();

      const outcome = await folderService.importChecked(folder, [
        checked("a.csv", first, [["2026-11-01", "Folder svc A", "-10.00", "990.00"]]),
        checked("b.csv", second, [["2026-11-02", "Folder svc B1", "-20.00", "480.00"], ["2026-11-03", "Folder svc B2", "-5.00", "475.00"]]),
      ]);

      expect(outcome).to.include({ added: 3, duplicates: 0, importedFrom: "2026-11-01", importedTo: "2026-11-03" });
      expect(outcome.accountIds).to.have.members([first.id, second.id]);
      expect(outcome.archived).to.deep.equal(["a.csv", "b.csv"]);
      expect(fs.readdirSync(path.join(folder, "archive")).sort()).to.deep.equal(["a.csv", "b.csv"]);
      const balance = await dbManager.getAsync("SELECT balance FROM statement_balances WHERE account_id = ?", [second.id]);
      expect(balance.balance).to.equal(475);
      const touched = await dbManager.getAsync("SELECT last_imported_at FROM accounts WHERE id = ?", [first.id]);
      expect(touched.last_imported_at).to.be.a("string");

      expect(await container.get("importBatchService").undo(outcome.importBatchId)).to.deep.equal({ removed: 3, kept: 0 });
    });

    it("leaves a file that reads no rows in the folder and names it", async function () {
      const account = await newAccount();

      const outcome = await folderService.importChecked(folder, [checked("bad.csv", account, [["not-a-date", "Folder svc bad", "abc", "0"]])]);

      expect(outcome.failed).to.deep.equal(["bad.csv"]);
      expect(outcome.archived).to.deep.equal([]);
      expect(fs.existsSync(path.join(folder, "bad.csv"))).to.equal(true);
      expect(outcome.importBatchId).to.equal(undefined);
    });

    it("names a file that throws as failed and keeps one Undo for the files before it", async function () {
      const account = await newAccount();
      const transactions = folderService.transactionService;
      const realImport = transactions.importTransactions;
      transactions.importTransactions = async function (csv, options) {
        if (csv.includes("Folder svc boom")) throw new Error("disk full");
        return realImport.call(this, csv, options);
      };
      try {
        const outcome = await folderService.importChecked(folder, [
          checked("a.csv", account, [["2026-11-06", "Folder svc kept", "-2.00", "8.00"]]),
          checked("b.csv", account, [["2026-11-07", "Folder svc boom", "-1.00", "7.00"]]),
        ]);

        expect(outcome.failed).to.deep.equal(["b.csv"]);
        expect(outcome.archived).to.deep.equal(["a.csv"]);
        expect(fs.existsSync(path.join(folder, "b.csv"))).to.equal(true);
        expect(await container.get("importBatchService").undo(outcome.importBatchId)).to.deep.equal({ removed: 1, kept: 0 });
      } finally {
        transactions.importTransactions = realImport;
      }
    });

    it("keeps a file's imported rows in the folder's Undo when recording its account fails", async function () {
      const account = await newAccount();
      const importService = folderService.importService;
      const realRecord = importService.recordImportedAccounts;
      importService.recordImportedAccounts = async () => {
        throw new Error("locked");
      };
      try {
        const outcome = await folderService.importChecked(folder, [checked("c.csv", account, [["2026-11-08", "Folder svc record", "-3.00", "5.00"]])]);

        expect(outcome.failed).to.deep.equal([]);
        expect(outcome.archived).to.deep.equal(["c.csv"]);
        expect(await container.get("importBatchService").undo(outcome.importBatchId)).to.deep.equal({ removed: 1, kept: 0 });
      } finally {
        importService.recordImportedAccounts = realRecord;
      }
    });

    it("moves only a CSV the folder lists, never a name outside it (#1765)", async function () {
      const account = await newAccount();
      const outside = path.join(path.dirname(folder), `outside-${counter}.csv`);
      fs.writeFileSync(outside, "keep me");
      try {
        const file = checked("x.csv", account, [["2026-11-04", "Folder svc traversal", "-1.00", "1.00"]]);
        const outcome = await folderService.importChecked(folder, [{ ...file, filename: `../${path.basename(outside)}` }]);
        expect(outcome.archived).to.deep.equal([]);
        expect(fs.existsSync(outside)).to.equal(true);
      } finally {
        fs.rmSync(outside, { force: true });
      }
    });

    it("adds the accounts a file's Accounts step asked for", async function () {
      const name = `Folder Service New ${++counter}`;
      const file = checked("new.csv", { id: 0, name }, [["2026-11-05", "Folder svc new", "-3.00", "97.00"]], {
        accountIds: [],
        pending: { accounts: [{ value: name, type: "cash" }] },
      });

      const outcome = await folderService.importChecked(folder, [file]);

      const created = await dbManager.getAsync("SELECT id FROM accounts WHERE name = ?", [name]);
      expect(outcome.accountIds).to.deep.equal([created.id]);
      expect(outcome.added).to.equal(1);
    });
  });
});
