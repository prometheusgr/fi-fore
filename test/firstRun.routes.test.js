const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

/**
 * First run: drop a CSV, see the ratio (#508).
 *
 * The route tests own the guarantees that are hard to see in the browser: a file
 * that does not parse writes nothing, and re-importing the same file creates no
 * duplicates.
 */

const goodCsv = fs.readFileSync(
  path.join(__dirname, "fixtures", "first-run-ratio.csv"),
  "utf8",
);
const badRowsCsv = fs.readFileSync(
  path.join(__dirname, "fixtures", "first-run-bad-rows.csv"),
  "utf8",
);
const unreadableCsv = [
  "Reference,Note,Total",
  "abc,coffee,12.00",
  "def,lunch,9.50",
].join("\n");

const sessionIdFrom = (html) => {
  const match = /name="sessionId" value="([^"]+)"/.exec(html);
  return match ? match[1] : null;
};

describe("First-run routes (#508)", () => {
  let app;
  let services;
  let dbManager;

  const countRows = async (table) => {
    const row = await dbManager.getAsync(`SELECT COUNT(*) as count FROM ${table}`);
    return row.count;
  };

  const upload = async (csv, fields = {}) =>
    request(app)
      .post("/first-run/upload")
      .field("accountName", "Checking")
      .field("accountType", "cash")
      .field(fields)
      .attach("file", Buffer.from(csv), "statement.csv");

  const importFrom = async (csv, extraFields = {}) => {
    const uploaded = await upload(csv);
    const sessionId = sessionIdFrom(uploaded.text);
    expect(sessionId, "upload should hand back a session id").to.be.a("string");
    const body = {
      sessionId,
      accountName: "Checking",
      accountType: "cash",
      columnCount: 5,
      skipHeaderRows: 1,
      role_0: "date",
      role_1: "description",
      role_2: "amount",
      role_3: "account",
      role_4: "category",
      dateFormat: "YYYY-MM-DD",
      ...extraFields,
    };
    return request(app).post("/first-run/import").type("form").send(body);
  };

  before(async () => {
    const testDbPath = getTestDatabasePath("first-run-routes");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();

    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    const { createFirstRunRouter } = require("../dist/routes/firstRun");
    app.use("/first-run", createFirstRunRouter(services));
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    // Categories and their bucket mappings are seeded by migration and re-synced on
    // import; only the household's own rows are reset between tests.
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync("DELETE FROM accounts");
    await dbManager.runAsync("DELETE FROM csv_column_mappings");
  });

  describe("GET /first-run/csv", () => {
    it("offers the CSV upload with no forecast step in the way", async () => {
      const response = await request(app).get("/first-run/csv");

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-testid="first-run-upload"');
      expect(response.text).to.include('enctype="multipart/form-data"');
      expect(response.text).to.include("50/30/20");
      // Nothing on the page asks for a forecast first — it promises the opposite.
      expect(response.text).to.include("no plan to set up first");
      expect(response.text).to.include('action="/first-run/upload"');
    });
  });

  describe("POST /first-run/upload", () => {
    it("shows the detected columns before anything is written", async () => {
      const response = await upload(goodCsv);

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-testid="first-run-mapping"');
      expect(sessionIdFrom(response.text)).to.be.a("string");
      expect(response.text).to.include('value="date"');
      expect(response.text).to.include('value="amount"');
      // An account only comes into being once a file has parsed.
      expect(await countRows("accounts")).to.equal(0);
    });

    it("explains itself instead of throwing when no column can be mapped", async () => {
      const response = await upload(unreadableCsv);

      expect(response.status).to.equal(400);
      expect(response.text).to.include('data-testid="first-run-error"');
      expect(response.text).to.include("date column");
      expect(await countRows("accounts")).to.equal(0);
      expect(await countRows("transactions")).to.equal(0);
    });
  });

  describe("POST /first-run/upload when reading the file throws (#2634)", () => {
    let saved;
    beforeEach(() => { saved = services.csvMappingService.detectMapping; });
    afterEach(() => { services.csvMappingService.detectMapping = saved; });

    it("says it could not read the file without the internal error text", async () => {
      services.csvMappingService.detectMapping = () => { throw new Error("SQLITE_IOERR at C:/data/fi-fore.db"); };
      const response = await upload(goodCsv);

      expect(response.status).to.equal(400);
      expect(response.text).to.include("We could not read that file.");
      expect(response.text).to.not.include("SQLITE_IOERR");
    });
  });

  describe("POST /first-run/import", () => {
    it("imports the file and lands on the ratio with one next step", async () => {
      const response = await importFrom(goodCsv);

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-testid="first-run-ratio"');
      expect(await countRows("transactions")).to.equal(12);
      expect(await countRows("accounts")).to.equal(1);

      // 1200 needs / 1200 wants / 600 savings of 3000 spent, averaged over 3 months.
      expect(response.text).to.include('data-testid="first-run-bucket-needs"');
      expect(response.text).to.include("<strong>40.0%</strong>");
      expect(response.text).to.include('data-testid="first-run-bucket-wants"');
      expect(response.text).to.include('data-testid="first-run-bucket-savings"');
      expect(response.text).to.include("<strong>20.0%</strong>");
      expect(response.text).to.include('data-testid="first-run-next-step"');
      expect(response.text).to.match(/href="\/days\?month=\d{4}-\d{2}&amp;tab=review" data-testid="first-run-next-step">Plan from your charges</);
    });

    it("records the account as imported by upload, so its freshness and source are known", async () => {
      await importFrom(goodCsv);

      const account = await dbManager.getAsync(
        "SELECT last_imported_at, last_import_route FROM accounts WHERE name = 'Checking'",
      );
      expect(account.last_imported_at).to.not.equal(null);
      expect(account.last_import_route).to.equal("upload");
    });

    it("keeps Plan from your charges the only primary, with a quiet line to connect the bank", async () => {
      const response = await importFrom(goodCsv);

      expect(response.text.match(/btn btn-primary/g)).to.have.length(1);
      expect(response.text).to.match(/data-testid="first-run-sync-hint"[^>]*>\s*Get this every week without files\? <a href="\/first-run\/connect">Connect your bank<\/a>/);
      expect(response.text).to.not.include("/onboarding");
    });

    it("imports nothing at all from a file with an unreadable row", async () => {
      const response = await importFrom(badRowsCsv);

      expect(response.status).to.equal(400);
      expect(response.text).to.include('data-testid="first-run-error"');
      expect(response.text).to.include("Row 3");
      expect(await countRows("transactions")).to.equal(0);
      expect(await countRows("accounts")).to.equal(0);
      expect(await countRows("csv_column_mappings")).to.equal(0);
    });

    describe("when the import itself fails (#663)", () => {
      const original = () => services.transactionService.importTransactions;
      let saved;
      beforeEach(() => { saved = original(); });
      afterEach(() => { services.transactionService.importTransactions = saved; });

      const expectNothingLeftBehind = async () => {
        expect(await countRows("transactions")).to.equal(0);
        expect(await countRows("accounts")).to.equal(0);
        expect(await countRows("csv_column_mappings")).to.equal(0);
      };

      it("removes the new account and mapping when the import reports failure", async () => {
        services.transactionService.importTransactions = async () => ({ success: false, message: "disk full" });
        const response = await importFrom(goodCsv);

        expect(response.status).to.equal(400);
        expect(response.text).to.include("Nothing was imported.");
        await expectNothingLeftBehind();
      });

      it("removes the new account and mapping when the import throws", async () => {
        services.transactionService.importTransactions = async () => { throw new Error("SQLITE_IOERR at C:/data/fi-fore.db"); };
        const response = await importFrom(goodCsv);

        expect(response.status).to.equal(400);
        expect(response.text).to.include("Nothing was written.");
        expect(response.text, "internal error text stays in the log (#2634)").to.not.include("SQLITE_IOERR");
        await expectNothingLeftBehind();
      });

      it("keeps an account that existed before the failed import", async () => {
        await services.accountService.createAccount("Checking", "cash");
        services.transactionService.importTransactions = async () => ({ success: false, message: "disk full" });
        await importFrom(goodCsv);

        expect(await countRows("accounts")).to.equal(1);
      });
    });

    describe("when a step after the rows are written fails (#2636)", () => {
      let saved;
      beforeEach(() => { saved = services.budgetRuleService.getRatioForMonths; });
      afterEach(() => { services.budgetRuleService.getRatioForMonths = saved; });

      it("says the rows were imported and answers 500 instead of claiming nothing was written", async () => {
        services.budgetRuleService.getRatioForMonths = async () => { throw new Error("ratio boom"); };
        const response = await importFrom(goodCsv);

        expect(response.status).to.equal(500);
        expect(response.text).to.not.include("Nothing was written");
        expect(response.text).to.include("12 transactions imported");
        expect(response.text).to.not.include("ratio boom");
        expect(await countRows("transactions")).to.equal(12);
      });
    });

    it("skips duplicates when the same file is dropped in twice", async () => {
      const first = await importFrom(goodCsv);
      expect(first.status).to.equal(200);
      expect(await countRows("transactions")).to.equal(12);
      expect(await countRows("accounts")).to.equal(1);

      const second = await importFrom(goodCsv);
      expect(second.status).to.equal(200);
      expect(await countRows("transactions")).to.equal(12);
      expect(await countRows("accounts")).to.equal(1);
      expect(second.text).to.include('data-testid="first-run-import-summary"');
      expect(second.text).to.include("already here, skipped");
    });

    it("asks for a fresh upload when the cached file is gone", async () => {
      const response = await request(app).post("/first-run/import").type("form").send({
        sessionId: "csv-does-not-exist",
        accountName: "Checking",
        accountType: "cash",
        columnCount: 5,
        role_0: "date",
        role_1: "description",
        role_2: "amount",
      });

      expect(response.status).to.equal(400);
      expect(response.text).to.include("upload expired");
      expect(await countRows("transactions")).to.equal(0);
    });
  });
});
