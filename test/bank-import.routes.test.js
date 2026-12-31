const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const {
  appShellForPageLoads,
} = require("../dist/middleware/appShellForPageLoads");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

const bankImportRouteModulePath = path.resolve(
  __dirname,
  "../dist/routes/bankImport.js",
);

// Every step carries the chosen file's cache key in its hx-vals.
const FLOW_SESSION = /&quot;flowSession&quot;:&quot;([^&]*)&quot;/;

function createBankImportApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(appShellForPageLoads());

  delete require.cache[bankImportRouteModulePath];
  const bankImportRoutes = require(bankImportRouteModulePath).default;
  app.use("/api", bankImportRoutes);
  app.use(errorHandler);

  return app;
}

describe("bank-import routes", function () {
  const bankPaths = require("../dist/utils/bankDownloadPath");
  let downloadDir;

  before(function () {
    downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-downloads-test-"));
    bankPaths.setBankDownloadDir(downloadDir);
  });

  after(function () {
    bankPaths.setBankDownloadDir(null);
    fs.rmSync(downloadDir, { recursive: true, force: true });
  });

  let app;
  let dbManager;
  let container;
  let services;
  const originalStandaloneValue = process.env.FEATURE_IMPORTER_STANDALONE_UI;

  before(async function () {
    const testDbPath = getTestDatabasePath("bank-import-routes");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    await dbManager.waitUntilReady();

    services = createTestServices(dbManager);

    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    container.override("accountService", services.accountService);
    container.override("csvMappingService", services.csvMappingService);
    container.override("transactionService", services.transactionService);
    container.override("bankService", {
      getAllBanks: async () => [],
    });

    app = createBankImportApp();

    await services.accountService.createAccount(
      "Importer Test Account",
      "cash",
    );
  });

  after(async function () {
    if (dbManager) {
      await dbManager.close();
    }

    if (container) {
      container.clearAll();
    }
  });

  afterEach(function () {
    if (originalStandaloneValue === undefined) {
      delete process.env.FEATURE_IMPORTER_STANDALONE_UI;
    } else {
      process.env.FEATURE_IMPORTER_STANDALONE_UI = originalStandaloneValue;
    }

    app = createBankImportApp();
  });

  it("returns embedded import fragment for HTMX navigation", async function () {
    const response = await request(app)
      .get("/api/import")
      .set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.not.include("<!DOCTYPE html>");
    expect(response.text).to.include("nav-bar");
  });

  it("boots the app shell into the Import page on direct load (#276)", async function () {
    const response = await request(app)
      .get("/api/import")
      .set("Sec-Fetch-Dest", "document");

    expect(response.status).to.equal(200);
    expect(response.text).to.include("<!doctype html>");
    expect(response.text).to.include('<script src="/htmx.min.js"></script>');
    expect(response.text).to.match(/<main id="main">[\s\S]*nav-bar/);
    expect(response.text).to.not.include("/onboarding/landing");
    expect(response.headers.vary).to.match(/HX-Request/i);
  });

  it("varies the HTMX fragment on HX-Request", async function () {
    const response = await request(app)
      .get("/api/import")
      .set("HX-Request", "true");

    expect(response.headers.vary).to.match(/HX-Request/i);
  });

  it("offers the Download option only where the bank browser can run (#278)", async function () {
    const response = await request(app)
      .get("/api/import")
      .set("HX-Request", "true");

    expect(response.text).to.not.include('data-testid="import-intro"');
    expect(response.text).to.not.include("<webview");
    expect(response.text).to.include('data-testid="import-way-download"');
    expect(response.text).to.include('data-testid="import-way-simplefin"');
  });

  it("returns the standalone window when the standalone query override is true", async function () {
    const response = await request(app).get("/api/import?standalone=true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include("<!DOCTYPE html>");
    expect(response.text).to.include(`data-testid="app-bar"`);
    expect(response.text.match(/<h1/g)).to.have.lengthOf(1);
    expect(response.text).to.include('id="main"');
    expect(response.text).to.not.include('class="nav-bar"');
    expect(response.text).to.not.include('data-parent="days"');
    expect(response.text).to.not.include("<h2>Import</h2>");
    expect(response.text).to.include('data-testid="import-step-file"');
  });

  it("keeps the CSV option's standalone upload form in the window", async function () {
    const response = await request(app).get("/api/import?standalone=true&option=csv");

    expect(response.status).to.equal(200);
    expect(response.text).to.include(
      'hx-post="/api/bank-import/detect-mapping?standalone=true"',
    );
  });

  it("uses query override over standalone feature flag", async function () {
    process.env.FEATURE_IMPORTER_STANDALONE_UI = "true";
    app = createBankImportApp();

    const response = await request(app)
      .get("/api/import?standalone=false")
      .set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.not.include("<!DOCTYPE html>");
    expect(response.text).to.include("nav-bar");
  });
  describe("POST /api/bank-import/process-download", function () {
    let accountId;

    before(async function () {
      const [account] = await services.accountService.getAllAccounts();
      accountId = account.id;
    });

    function writeDownload(name) {
      const filePath = path.join(downloadDir, name);
      fs.writeFileSync(filePath, "Date,Description,Amount\n2026-01-02,Coffee,-3.50\n");
      return filePath;
    }

    function postDownload(filePath) {
      return request(app)
        .post("/api/bank-import/process-download")
        .set("HX-Request", "true")
        .send({ filePath, filename: "export.csv", accountId, accountName: "Test" });
    }

    it("refuses a download file sitting loose in the shared temp folder (#1927)", async function () {
      const loose = path.join(os.tmpdir(), `fi-fore-bank-${Date.now()}-loose.csv`);
      fs.writeFileSync(loose, "Date,Description,Amount\n2026-01-02,Coffee,-3.50\n");
      try {
        const response = await postDownload(loose);
        expect(response.status).to.equal(400);
        expect(fs.existsSync(loose)).to.equal(true);
      } finally {
        fs.rmSync(loose, { force: true });
      }
    });

    it("deletes the download once it has been processed", async function () {
      const filePath = writeDownload(`fi-fore-bank-${Date.now()}-ok.csv`);

      const response = await postDownload(filePath);

      expect(response.status).to.equal(200);
      expect(fs.existsSync(filePath)).to.equal(false);
    });

    it("keeps the download when processing fails so it can be retried", async function () {
      const filePath = writeDownload(`fi-fore-bank-${Date.now()}-fail.csv`);
      container.override("csvMappingService", {
        getMappingForAccount: async () => {
          throw new Error("boom");
        },
      });

      try {
        const response = await postDownload(filePath);
        expect(response.status).to.equal(500);
        expect(fs.existsSync(filePath)).to.equal(true);
      } finally {
        container.override("csvMappingService", services.csvMappingService);
        fs.rmSync(filePath, { force: true });
      }
    });

    it("escapes the filename and error text in failure markup (#825)", async function () {
      const payload = "<img src=x onerror=alert(1)>";
      const missing = path.join(downloadDir, `fi-fore-bank-${Date.now()}-missing.csv`);

      const unreadable = await request(app)
        .post("/api/bank-import/process-download")
        .set("HX-Request", "true")
        .send({ filePath: missing, filename: payload, accountId, accountName: "Test" });
      expect(unreadable.text).to.not.include("<img");
      expect(unreadable.text).to.include("&lt;img");

      const filePath = writeDownload(`fi-fore-bank-${Date.now()}-boom.csv`);
      container.override("csvMappingService", {
        getMappingForAccount: async () => {
          throw new Error(payload);
        },
      });
      try {
        const failed = await postDownload(filePath);
        expect(failed.text).to.not.include("<img");
        expect(failed.text).to.include('class="alert alert-error"');
      } finally {
        container.override("csvMappingService", services.csvMappingService);
        fs.rmSync(filePath, { force: true });
      }
    });

    async function importMapped(csvSessionId, account) {
      const previewed = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          accountId: String(account.id),
          accountName: account.name,
          columnCount: "3",
          role_0: "date",
          role_1: "description",
          role_2: "amount",
          dateFormat: "YYYY-MM-DD",
          csvSessionId,
        });
      const sessionId = previewed.text.match(/name="sessionId" value="([^"]*)"/)[1];
      await request(app).post("/api/bank-import/import").type("form").send({ sessionId, accountId: String(account.id) });
      return dbManager.getAsync("SELECT last_import_route FROM accounts WHERE id = ?", [account.id]);
    }

    it("answers 400 for apply-mapping without a session id instead of mapping the newest cached file (#2405)", async function () {
      const quiet = console.error;
      console.error = () => {};
      try {
        const account = { id: (await services.accountService.createAccount("Ally 2405", "cash")).accountId, name: "Ally 2405" };
        const uploaded = await request(app)
          .post("/api/bank-import/detect-mapping")
          .field("accountId", String(account.id))
          .attach("file", Buffer.from("Date,Description,Amount\n2026-01-09,Tea 2405,-2.25\n"), "ally.csv");
        const uploadSession = uploaded.text.match(FLOW_SESSION)[1];
        const fields = { accountId: String(account.id), accountName: account.name, columnCount: "3", role_0: "date", role_1: "description", role_2: "amount", dateFormat: "YYYY-MM-DD" };
        const mapped = await request(app).post("/api/bank-import/apply-mapping").type("form").send({ ...fields, csvSessionId: uploadSession });
        expect(mapped.status).to.equal(200);

        const missing = await request(app).post("/api/bank-import/apply-mapping").type("form").send(fields);
        expect(missing.status).to.equal(400);
        expect(missing.text).to.include("no longer open");

        const unknown = await request(app).post("/api/bank-import/apply-mapping").type("form").send({ ...fields, csvSessionId: "csv-does-not-exist" });
        expect(unknown.status).to.equal(400);
        expect(unknown.text).to.include("no longer open");
      } finally {
        console.error = quiet;
      }
    });

    it("records an import of a bank-browser download as the bank browser's, and an uploaded file as an upload (#2397)", async function () {
      const account = { id: (await services.accountService.createAccount("Ally 2397", "cash")).accountId, name: "Ally 2397" };
      const filePath = writeDownload(`fi-fore-bank-${Date.now()}-2397.csv`);
      const downloaded = await request(app)
        .post("/api/bank-import/process-download")
        .send({ filePath, filename: "export.csv", accountId: account.id, accountName: account.name });
      const downloadSession = downloaded.text.match(FLOW_SESSION)[1];

      expect(await importMapped(downloadSession, account)).to.deep.equal({ last_import_route: "bank-browser" });

      const uploaded = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(account.id))
        .attach("file", Buffer.from("Date,Description,Amount\n2026-01-09,Tea 2397,-2.25\n"), "ally.csv");
      const uploadSession = uploaded.text.match(FLOW_SESSION)[1];

      expect(await importMapped(uploadSession, account)).to.deep.equal({ last_import_route: "upload" });
    });

    it("keeps the bank browser's route when the cached file expires while the import runs (#2397)", async function () {
      const cache = require("../dist/adapters/csvUploadCache");
      const account = { id: (await services.accountService.createAccount("Ally 2397 slow", "cash")).accountId, name: "Ally 2397 slow" };
      const filePath = writeDownload(`fi-fore-bank-${Date.now()}-2397-slow.csv`);
      const downloaded = await request(app)
        .post("/api/bank-import/process-download")
        .send({ filePath, filename: "export.csv", accountId: account.id, accountName: account.name });
      const downloadSession = downloaded.text.match(FLOW_SESSION)[1];
      const original = services.transactionService.importTransactions;
      services.transactionService.importTransactions = async function (csv, options) {
        cache.deleteCachedCsv({}, downloadSession);
        return original.call(this, csv, options);
      };
      try {
        expect(await importMapped(downloadSession, account)).to.deep.equal({ last_import_route: "bank-browser" });
      } finally {
        services.transactionService.importTransactions = original;
      }
    });

    it("keeps the bank browser's route when the downloaded file expires while its mapping previews (#2397)", async function () {
      const cache = require("../dist/adapters/csvUploadCache");
      const account = { id: (await services.accountService.createAccount("Ally 2397 map", "cash")).accountId, name: "Ally 2397 map" };
      const filePath = writeDownload(`fi-fore-bank-${Date.now()}-2397-map.csv`);
      const downloaded = await request(app)
        .post("/api/bank-import/process-download")
        .send({ filePath, filename: "export.csv", accountId: account.id, accountName: account.name });
      const downloadSession = downloaded.text.match(FLOW_SESSION)[1];
      const original = services.transactionService.previewImport;
      services.transactionService.previewImport = async function (csv) {
        cache.deleteCachedCsv({}, downloadSession);
        return original.call(this, csv);
      };
      try {
        expect(await importMapped(downloadSession, account)).to.deep.equal({ last_import_route: "bank-browser" });
      } finally {
        services.transactionService.previewImport = original;
      }
    });

    it("refuses temp files that are not bank downloads", async function () {
      const filePath = writeDownload(`fi-fore-other-${Date.now()}.csv`);

      try {
        const response = await postDownload(filePath);
        expect(response.status).to.equal(400);
        expect(fs.existsSync(filePath)).to.equal(true);
      } finally {
        fs.rmSync(filePath, { force: true });
      }
    });
  });

  describe("multi-account CSV (#271)", function () {
    const CHECKING_VALUE = "Everyday Checking - Ending in 1111";
    const DINING_VALUE = "Dining Rewards Card - Ending in 3333";
    const MULTI_CSV = [
      "Date,Account,Description,Category,Tags,Amount",
      `2025-10-13,"${CHECKING_VALUE}","Withdrawal To Savings 271","Transfers",,-500`,
      `2025-10-11,"${DINING_VALUE}","Tas 271","Restaurants",,-43.68`,
      `2025-10-10,"${DINING_VALUE}","Temu 271","Shopping",,-12.00`,
    ].join("\n");
    const roleFields = {
      columnCount: "6",
      role_0: "date",
      role_1: "account",
      role_2: "description",
      role_3: "category",
      role_4: "skip",
      role_5: "amount",
      dateFormat: "YYYY-MM-DD",
    };
    let checkingId;
    let sessionId;

    before(async function () {
      const created = await services.accountService.createAccount("Checking 271", "cash");
      checkingId = created.accountId;
    });

    function detect(csv) {
      return request(app)
        .post("/api/bank-import/detect-mapping")
        .attach("file", Buffer.from(csv), "export.csv");
    }

    function hiddenValue(html, name) {
      const m = html.match(new RegExp(`name="${name}" value="([^"]*)"`));
      return m && m[1];
    }

    it("reads the Account column on its own and asks only which account each value is (#2473)", async function () {
      const response = await detect(MULTI_CSV);

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-current-step="accounts"');
      expect(response.text).to.include('data-testid="account-match-form"');
      expect(response.text).to.include('name="role_1" value="account"');
      sessionId = hiddenValue(response.text, "csvSessionId");
      expect(sessionId).to.be.a("string").and.not.empty;
    });

    it("says the mapping was saved after Apply, naming the account (#1053)", async function () {
      const created = await services.accountService.createAccount("Saved <Note> 1053", "cash");
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(created.accountId))
        .attach("file", Buffer.from("Date,Description,Amount\n2025-09-06,Canvas 1053,-20.00"), "note.csv");

      const applied = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          accountId: String(created.accountId),
          accountName: "Saved <Note> 1053",
          columnCount: "3",
          role_0: "date",
          role_1: "description",
          role_2: "amount",
          dateFormat: "YYYY-MM-DD",
          csvSessionId: detected.text.match(FLOW_SESSION)[1],
        });

      expect(applied.text).to.include('data-testid="mapping-summary"');
      expect(applied.text).to.include("saved for Saved &lt;Note&gt; 1053");
    });

    it("asks for the account of a file without an Account column (#2473)", async function () {
      const response = await detect("Date,Description,Amount\n2026-01-02,Coffee,-3.50\n");

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-current-step="accounts"');
      expect(response.text).to.include('data-testid="import-account-form"');
    });

    it("lists unmatched account values instead of offering the import", async function () {
      const response = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({ ...roleFields, csvSessionId: sessionId });

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-testid="account-match-form"');
      expect(response.text).to.include(CHECKING_VALUE);
      expect(response.text).to.include(DINING_VALUE);
      expect(response.text).to.not.include('data-testid="import-btn"');
    });

    it("matches accounts on Next, adds a new one only on Import, and routes rows without the account in the description (#2474)", async function () {
      const response = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          ...roleFields,
          csvSessionId: sessionId,
          accountValueCount: "2",
          accountValue_0: CHECKING_VALUE,
          accountMatch_0: String(checkingId),
          accountValue_1: DINING_VALUE,
          accountMatch_1: "new:credit",
          rememberMatches: "on",
        });

      expect(response.status).to.equal(200);
      expect(response.text).to.not.include('data-testid="account-match-form"');
      expect(response.text).to.include('data-testid="import-btn"');
      expect(response.text).to.match(/data-row-status="new"[\s\S]*Tas 271/);
      const before = await services.accountService.getAllAccounts();
      expect(before.find((a) => a.name === DINING_VALUE)).to.equal(undefined);

      const transformedId = hiddenValue(response.text, "sessionId");
      const accountIds = [...response.text.matchAll(/name="accountId" value="(\d+)"/g)].map((m) => m[1]);
      expect(accountIds).to.deep.equal([String(checkingId)]);

      const imported = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send(`sessionId=${transformedId}&${accountIds.map((id) => `accountId=${id}`).join("&")}`);
      expect(imported.status).to.equal(200);
      expect(imported.text).to.include("3 added across 2 accounts");

      const accounts = await services.accountService.getAllAccounts();
      const dining = accounts.find((a) => a.name === DINING_VALUE);
      expect(dining).to.exist;
      expect(dining.account_type).to.equal("credit");

      const rows = await dbManager.allAsync(
        "SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account, description FROM transactions WHERE description LIKE '%271' ORDER BY date",
      );
      expect(rows).to.deep.equal([
        { account: DINING_VALUE, description: "Temu 271" },
        { account: DINING_VALUE, description: "Tas 271" },
        { account: "Checking 271", description: "Withdrawal To Savings 271" },
      ]);

      const touched = await dbManager.allAsync(
        "SELECT id FROM accounts WHERE last_imported_at IS NOT NULL AND id IN (?, ?)",
        [checkingId, dining.id],
      );
      expect(touched).to.have.length(2);

      const kept = await services.csvMappingService.findMultiAccountMapping(MULTI_CSV);
      expect(kept.account_value_matches).to.include({ [CHECKING_VALUE]: checkingId, [DINING_VALUE]: dining.id });
    });

    it("reuses an account a resubmitted match form already created", async function () {
      const response = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          ...roleFields,
          csvSessionId: sessionId,
          accountValueCount: "1",
          accountValue_0: DINING_VALUE,
          accountMatch_0: "new:credit",
        });

      expect(response.status).to.equal(200);
      expect(response.text).to.not.match(/class=['"]error/);
    });

    it("routes a one-account file with an Account column to the selected account", async function () {
      const csv = 'Date,Account,Description,Amount\n2026-02-03,"Brokerage 1",Fee 271b,-1.00\n';
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(checkingId))
        .attach("file", Buffer.from(csv), "one.csv");
      const response = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          accountId: String(checkingId),
          columnCount: "4",
          role_0: "date",
          role_1: "account",
          role_2: "description",
          role_3: "amount",
          dateFormat: "YYYY-MM-DD",
          csvSessionId: detected.text.match(FLOW_SESSION)[1],
        });

      expect(response.text).to.not.include('data-testid="account-match-form"');
      expect(response.text).to.match(/data-row-status="new"[\s\S]*Checking 271/);
    });

    it("applies the saved value matches on the next import of the same export", async function () {
      const response = await detect(MULTI_CSV);

      expect(response.status).to.equal(200);
      expect(response.text).to.include('data-current-step="rows"');
      expect(response.text).to.include("saved for files with these accounts");
      expect(response.text).to.not.include('data-testid="account-match-form"');
    });

    describe("suggestions on the Accounts step (#2474)", function () {
      const SAME = "Joint Checking 2474";
      const FILE = [
        "Date,Account,Description,Category,Tags,Amount",
        `2025-11-03,"${SAME} - Ending in 4444","Rent 2474","Housing",,-900`,
        `2025-11-04,"Unknown Brokerage 2474","Fee 2474","Fees",,-5`,
      ].join("\n");
      let sameId;

      before(async function () {
        sameId = (await services.accountService.createAccount(SAME, "cash")).accountId;
      });

      function formFields(html) {
        const fields = {};
        for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) fields[m[1]] = m[2].replace(/&quot;/g, '"');
        const vals = html.match(/class="card import-step"[^>]*hx-vals='([^']*)'/);
        if (vals) Object.assign(fields, JSON.parse(vals[1].replace(/&quot;/g, '"')));
        for (const m of html.matchAll(/<select name="(accountMatch_\d+)"[\s\S]*?<\/select>/g)) {
          const picked = m[0].match(/<option value="([^"]*)" selected>/);
          fields[m[1]] = picked ? picked[1] : "";
        }
        return fields;
      }

      it("picks the same name and a new account named from the file", async function () {
        const response = await detect(FILE);

        expect(response.text).to.include('data-current-step="accounts"');
        expect(response.text).to.match(new RegExp(`<option value="${sameId}" selected>${SAME}</option>`));
        expect(response.text).to.include('<option value="new:investment" selected>New investment account “Unknown Brokerage 2474”</option>');
      });

      it("skips the step for a one-account file whose account is known by name", async function () {
        const response = await detect(`Date,Account,Description,Amount\n2025-11-05,"${SAME}","Water 2474",-40\n`);
        expect(response.text).to.include('data-current-step="rows"');
        expect(response.text).to.match(/data-row-status="new"[\s\S]*Joint Checking 2474/);
      });

      it("asks for a one-account file whose account is only suggested", async function () {
        const response = await detect(`Date,Account,Description,Amount\n2025-11-06,"${SAME} - Ending in 4444","Gas 2474",-40\n`);
        expect(response.text).to.include('data-current-step="accounts"');
        expect(response.text).to.include("Same name");
      });

      it("adds nothing and keeps nothing when Remember is unticked", async function () {
        const fields = formFields((await detect(FILE)).text);
        const response = await request(app).post("/api/bank-import/apply-mapping").type("form").send(fields);

        expect(response.text).to.include('data-current-step="rows"');
        const accounts = await services.accountService.getAllAccounts();
        expect(accounts.find((a) => a.name === "Unknown Brokerage 2474")).to.equal(undefined);
        expect(await services.csvMappingService.findMultiAccountMapping(FILE)).to.equal(null);
      });

      it("sends a remembered account's rows to a new account picked for it instead (#2474)", async function () {
        const target = (await services.accountService.createAccount("Pocket 2474b", "cash")).accountId;
        const file = `Date,Account,Description,Amount\n2025-11-08,"Wallet 2474b","Snack 2474b",-4\n2025-11-09,"Purse 2474b","Lunch 2474b",-9\n`;
        const first = await detect(file);
        const fields = { ...formFields(first.text), accountMatch_0: String(target), accountMatch_1: String(target), rememberMatches: "on" };
        await request(app).post("/api/bank-import/apply-mapping").type("form").send(fields);

        const again = await detect(file.replace(/2025-11-0/g, "2025-12-0"));
        const opened = await request(app)
          .post("/api/bank-import/step")
          .type("form")
          .send({ to: "accounts", flowSession: again.text.match(FLOW_SESSION)[1], flowAsked: "file,rows" });
        const repicked = { ...formFields(opened.text), accountMatch_0: "new:cash", rememberMatches: "on" };
        const previewed = await request(app).post("/api/bank-import/apply-mapping").type("form").send(repicked);
        await request(app).post("/api/bank-import/import").type("form").send({ sessionId: hiddenValue(previewed.text, "sessionId") });

        const rows = await dbManager.allAsync(
          "SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account, description FROM transactions WHERE description LIKE '%2474b' ORDER BY description",
        );
        expect(rows).to.deep.equal([
          { account: "Pocket 2474b", description: "Lunch 2474b" },
          { account: "Wallet 2474b", description: "Snack 2474b" },
        ]);
      });

      it("adds on Import only accounts the file names", async function () {
        const fields = { ...formFields((await detect(FILE.replace(/2025-11-0/g, "2025-10-0"))).text), accountValueCount: "3", accountValue_2: "Ghost 2474", accountMatch_2: "new:cash" };
        const previewed = await request(app).post("/api/bank-import/apply-mapping").type("form").send(fields);
        await request(app).post("/api/bank-import/import").type("form").send({ sessionId: hiddenValue(previewed.text, "sessionId") });

        const accounts = await services.accountService.getAllAccounts();
        expect(accounts.find((a) => a.name === "Ghost 2474")).to.equal(undefined);
      });

      it("skips the step once remembered, and Forget brings it back with suggestions", async function () {
        const fields = formFields((await detect(FILE)).text);
        const previewed = await request(app).post("/api/bank-import/apply-mapping").type("form").send({ ...fields, rememberMatches: "on" });
        await request(app).post("/api/bank-import/import").type("form").send({ sessionId: hiddenValue(previewed.text, "sessionId") });

        const again = await detect(FILE);
        expect(again.text).to.include('data-current-step="rows"');

        const kept = await services.csvMappingService.findMultiAccountMapping(FILE);
        const opened = await request(app)
          .post("/api/bank-import/step")
          .type("form")
          .send({ to: "accounts", flowSession: again.text.match(FLOW_SESSION)[1], flowAsked: "file,rows" });
        expect(opened.text).to.include('data-testid="forget-matches"');
        expect(opened.text).to.include("Remembered");

        const forgotten = await request(app)
          .post("/api/bank-import/forget-matches")
          .type("form")
          .send({ mappingId: String(kept.id), flowSession: again.text.match(FLOW_SESSION)[1], flowAsked: "file,accounts" });
        expect(forgotten.text).to.include('data-current-step="accounts"');
        expect(forgotten.text).to.not.include('data-testid="forget-matches"');
        expect(forgotten.text).to.include("Same name");
        expect((await services.csvMappingService.getMappingById(kept.id)).account_value_matches).to.deep.equal({});
      });
    });
  });

  describe("import preview summary (#273)", function () {
    const CSV = [
      "Date,Description,Category,Amount",
      "2025-09-01,Clay 273,Pottery 273,-62.10",
      "2025-09-02,Glaze 273,Pottery 273,-18.00",
      "2025-09-03,Kiln 273,Kilns 273,-400.00",
      "not-a-date,Broken 273,Pottery 273,-1.00",
    ].join("\n");
    let accountId;

    before(async function () {
      const created = await services.accountService.createAccount("Studio 273", "cash");
      accountId = created.accountId;
    });

    async function preview(csv) {
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(accountId))
        .attach("file", Buffer.from(csv), "studio.csv");
      const csvSessionId = detected.text.match(FLOW_SESSION)[1];
      return request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          accountId: String(accountId),
          accountName: "Studio 273",
          columnCount: "4",
          role_0: "date",
          role_1: "description",
          role_2: "category",
          role_3: "amount",
          dateFormat: "YYYY-MM-DD",
          csvSessionId,
        });
    }

    function summaryText(html) {
      const m = html.match(/data-testid="import-preview-summary"[^>]*>([\s\S]*?)<\/p>/);
      return m && m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    }

    it("heads the check with the new rows' account and days, and says what is left out (#2473)", async function () {
      const response = await preview(CSV);

      expect(response.status).to.equal(200);
      expect(response.text).to.match(/data-testid="import-check-heading">3 new for Studio 273, Sep 1–3</);
      expect(summaryText(response.text)).to.equal("1 row can&#39;t be read; it&#39;s left out.");
    });

    it("groups the rows by what importing does with them, new first (#2473)", async function () {
      const response = await preview(CSV);

      expect(response.text).to.not.match(/>OK</);
      const rows = [...response.text.matchAll(/data-row-status="([^"]+)"/g)].map((m) => m[1]);
      expect(rows).to.deep.equal(["new", "new", "new", "invalid"]);
    });

    it("shows a single nothing-new state when every row is already imported", async function () {
      const clean = CSV.split("\n").slice(0, 4).join("\n");
      const first = await preview(clean);
      const sessionId = first.text.match(/name="sessionId" value="([^"]*)"/)[1];
      await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId) });

      const again = await preview(clean);

      expect(again.text).to.include('data-testid="import-nothing-new"');
      expect(again.text).to.include("Nothing new in this file");
      expect(again.text).to.match(/<form id="import-rows-form"[^>]*hidden/);
    });

    it("keeps the file after a failed import so a retry reaches the import (#341)", async function () {
      const first = await preview("Date,Description,Category,Amount\n2025-09-05,Easel 341,Pottery 273,-55.00");
      const sessionId = first.text.match(/name="sessionId" value="([^"]*)"/)[1];
      const original = services.transactionService.importTransactions;
      services.transactionService.importTransactions = async () => ({
        success: false,
        message: "Database busy 341",
      });
      let failed;
      try {
        failed = await request(app)
          .post("/api/bank-import/import")
          .type("form")
          .send({ sessionId, accountId: String(accountId) });
      } finally {
        services.transactionService.importTransactions = original;
      }
      expect(failed.text).to.include("Database busy 341");

      const retry = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId) });

      expect(retry.text).to.not.include("no longer open");
      const rows = await dbManager.allAsync("SELECT id FROM transactions WHERE description = 'Easel 341'");
      expect(rows).to.have.length(1);
    });

    it("still reports success when only the post-import last-imported touch throws (#437)", async function () {
      const first = await preview("Date,Description,Category,Amount\n2025-09-09,Easel 437,Pottery 273,-12.00");
      const sessionId = first.text.match(/name="sessionId" value="([^"]*)"/)[1];
      const original = services.accountService.touchLastImportedAt;
      services.accountService.touchLastImportedAt = async () => {
        throw new Error("Database busy 437");
      };
      const quiet = console.error;
      console.error = () => {};
      let res;
      try {
        res = await request(app)
          .post("/api/bank-import/import")
          .type("form")
          .send({ sessionId, accountId: String(accountId) });
      } finally {
        services.accountService.touchLastImportedAt = original;
        console.error = quiet;
      }

      expect(res.text).to.not.include("Error importing transactions");
      expect(res.text).to.not.include("Database busy 437");
      const rows = await dbManager.allAsync("SELECT id FROM transactions WHERE description = 'Easel 437'");
      expect(rows).to.have.length(1);
      const retry = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId) });
      expect(retry.text).to.include("no longer open");
    });

    it("leaves last imported and the statement balance alone when the import fails (#404)", async function () {
      const created = await services.accountService.createAccount("Easel 404", "cash");
      const failId = created.accountId;
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(failId))
        .attach(
          "file",
          Buffer.from("Date,Description,Amount,Balance\n2025-09-06,Canvas 404,-20.00,980.00"),
          "easel.csv",
        );
      const csvSessionId = detected.text.match(FLOW_SESSION)[1];
      const previewed = await request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          accountId: String(failId),
          accountName: "Easel 404",
          columnCount: "4",
          role_0: "date",
          role_1: "description",
          role_2: "amount",
          role_3: "balance",
          dateFormat: "YYYY-MM-DD",
          csvSessionId,
        });
      const sessionId = previewed.text.match(/name="sessionId" value="([^"]*)"/)[1];
      const original = services.transactionService.importTransactions;
      services.transactionService.importTransactions = async () => ({
        success: false,
        message: "Database busy 404",
      });
      let failed;
      try {
        failed = await request(app)
          .post("/api/bank-import/import")
          .type("form")
          .send({ sessionId, accountId: String(failId) });
      } finally {
        services.transactionService.importTransactions = original;
      }
      expect(failed.text).to.include("Database busy 404");

      const account = await dbManager.getAsync(
        "SELECT last_imported_at FROM accounts WHERE id = ?",
        [failId],
      );
      expect(account.last_imported_at).to.equal(null);
      const balances = await dbManager.allAsync(
        "SELECT id FROM statement_balances WHERE account_id = ?",
        [failId],
      );
      expect(balances).to.have.length(0);
    });

    it("counts duplicates as skipped next to new rows", async function () {
      const response = await preview(
        CSV.split("\n").slice(0, 4).join("\n") + "\n2025-09-04,Brush 273,Pottery 273,-9.00",
      );

      expect(response.text).to.match(/data-testid="import-check-heading">1 new for Studio 273, Sep 4</);
      expect(summaryText(response.text)).to.equal("3 are already here; they&#39;re left out.");
    });
  });

  describe("rows stored without an account (#424)", function () {
    let accountId;

    before(async function () {
      const created = await services.accountService.createAccount("Visa 424", "credit");
      accountId = created.accountId;
    });

    beforeEach(async function () {
      await dbManager.runAsync("DELETE FROM transactions WHERE description LIKE '% 424'");
      await dbManager.runAsync(
        `INSERT INTO transactions (date, account_id, description, amount, category)
         VALUES ('2025-10-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('')) ORDER BY name = '' DESC, id LIMIT 1), 'Spotify 424', -10.99, 'Subscriptions')`,
      );
    });

    const STATEMENT = [
      "Date,Description,Category,Amount",
      "2025-10-01,Spotify 424,Subscriptions,-10.99",
      "2025-10-02,Coffee 424,Dining,-4.50",
    ].join("\n");

    async function preview() {
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(accountId))
        .attach("file", Buffer.from(STATEMENT), "visa.csv");
      const csvSessionId = detected.text.match(FLOW_SESSION)[1];
      return request(app)
        .post("/api/bank-import/apply-mapping")
        .type("form")
        .send({
          accountId: String(accountId),
          accountName: "Visa 424",
          columnCount: "4",
          role_0: "date",
          role_1: "description",
          role_2: "category",
          role_3: "amount",
          dateFormat: "YYYY-MM-DD",
          csvSessionId,
        });
    }

    async function storedAccounts() {
      const rows = await dbManager.allAsync(
        "SELECT (SELECT name FROM accounts WHERE id = transactions.account_id) AS account, description FROM transactions WHERE description LIKE '% 424' ORDER BY id",
      );
      return rows.map((r) => `${r.account ?? ""}:${r.description}`);
    }

    it("says the account-less match will be assigned and offers importing it as new", async function () {
      const response = await preview();

      expect(response.text).to.include('data-testid="blank-account-notice"');
      expect(response.text).to.match(
        /data-testid="import-btn"[^>]*>\s*Import 1\s*</,
      );
      expect(response.text).to.match(
        /data-testid="import-as-new-btn"[^>]*>\s*Import all 2 as new instead\s*</,
      );
      const rows = [...response.text.matchAll(/data-row-status="([^"]+)"/g)].map((m) => m[1]);
      expect(rows).to.deep.equal(["new", "assign"]);
    });

    it("importing assigns the stored row to the account instead of adding it again", async function () {
      const sessionId = (await preview()).text.match(/name="sessionId" value="([^"]*)"/)[1];

      const response = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId), blankAccounts: "assign" });

      expect(response.text).to.include('data-testid="import-result"');
      expect(response.text).to.include("1 existing transaction without an account was given this file's account instead of added again.");
      expect(await storedAccounts()).to.deep.equal([
        "Visa 424:Spotify 424",
        "Visa 424:Coffee 424",
      ]);
    });

    it("result links ask the main window to navigate when imported from the Import window (#509)", async function () {
      const sessionId = (await preview()).text.match(/name="sessionId" value="([^"]*)"/)[1];

      const response = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId), blankAccounts: "assign", standalone: "true" });

      expect(response.text).to.include('data-action="show-in-main-window"');
      expect(response.text).to.not.include('hx-get="/days?tab=review"');
    });

    it("ignores the page URL header: only the explicit standalone value counts (#530)", async function () {
      const sessionId = (await preview()).text.match(/name="sessionId" value="([^"]*)"/)[1];

      const response = await request(app)
        .post("/api/bank-import/import")
        .set("HX-Current-URL", "http://localhost:3000/api/bank-import?standalone=true")
        .type("form")
        .send({ sessionId, accountId: String(accountId), blankAccounts: "assign" });

      expect(response.text).to.not.include("show-in-main-window");
    });

    it("result links stay HTMX links when imported from the main app (#509)", async function () {
      const sessionId = (await preview()).text.match(/name="sessionId" value="([^"]*)"/)[1];

      const response = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId), blankAccounts: "assign", standalone: "false" });

      expect(response.text).to.include('hx-get="/days?tab=review"');
      expect(response.text).to.not.include("show-in-main-window");
    });

    it("only assigns when the form asks to", async function () {
      const sessionId = (await preview()).text.match(/name="sessionId" value="([^"]*)"/)[1];

      await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId) });

      expect(await storedAccounts()).to.include(":Spotify 424");
    });

    it("imports the match as a new row when asked to", async function () {
      const sessionId = (await preview()).text.match(/name="sessionId" value="([^"]*)"/)[1];

      await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId, accountId: String(accountId), blankAccounts: "keep" });

      expect(await storedAccounts()).to.deep.equal([
        ":Spotify 424",
        "Visa 424:Spotify 424",
        "Visa 424:Coffee 424",
      ]);
    });
  });

  describe("POST /api/bank-import/touch-imported (#338)", function () {
    it("confirms the check and offers a next place", async function () {
      const created = await services.accountService.createAccount("Touch 338", "cash");
      const res = await request(app)
        .post("/api/bank-import/touch-imported")
        .type("form")
        .send({ accountId: String(created.accountId) });
      expect(res.text).to.contain("Nothing new, so your accounts are up to date");
      expect(res.text).to.contain('data-testid="import-another"');
      expect(res.text).to.contain('data-testid="import-result-checkin"');
      expect(res.text).not.to.contain("show-in-main-window");

      const standalone = await request(app)
        .post("/api/bank-import/touch-imported")
        .type("form")
        .send({ accountId: String(created.accountId), standalone: "true" });
      expect(standalone.text).to.contain('data-action="show-in-main-window"');
    });
  });

  describe("multi-account mappings outside Upload CSV (#344)", function () {
    const fs = require("fs");
    const CHECKING_VALUE = "CHK 333 - 1111";
    const CARD_VALUE = "CARD 344 - 2222";
    const multiCsv = () =>
      [
        "Date,Account,Description,Amount",
        `2025-08-03,"${CHECKING_VALUE}",Rent 344,-900.00`,
        `2025-08-02,"${CARD_VALUE}",Lunch 344,-12.50`,
      ].join("\n");
    let checkingId;
    let cardId;

    before(async function () {
      checkingId = (await services.accountService.createAccount("Checking 344", "cash")).accountId;
      cardId = (await services.accountService.createAccount("Card 344", "credit")).accountId;
      await services.csvMappingService.saveMapping({
        account_id: null,
        mapping_name: "Multi-account",
        date_column: 0,
        date_format: "YYYY-MM-DD",
        description_columns: [2],
        amount_column: 3,
        debit_column: null,
        credit_column: null,
        type_indicator_column: null,
        invert_sign: false,
        category_column: null,
        balance_column: null,
        account_column: 1,
        account_value_matches: { [CHECKING_VALUE]: checkingId, [CARD_VALUE]: cardId },
        skip_header_rows: 1,
      });
    });

    it("bank-browser download falls back to a matching multi-account mapping", async function () {
      const filePath = path.join(downloadDir, `fi-fore-bank-${Date.now()}-344.csv`);
      fs.writeFileSync(filePath, multiCsv());
      const res = await request(app)
        .post("/api/bank-import/process-download")
        .send({ filePath, filename: "export.csv", accountId: checkingId, accountName: "Checking 344" });

      expect(res.status).to.equal(200);
      expect(res.text).to.include("saved for files with these accounts");
      expect(res.text).to.not.include('data-testid="account-match-form"');
      const accountIds = [...res.text.matchAll(/name="accountId" value="(\d+)"/g)].map((m) => m[1]);
      expect([...new Set(accountIds)].sort()).to.deep.equal([String(checkingId), String(cardId)].sort());
    });
  });

  describe("category rules on every import (#537)", function () {
    const fs = require("fs");
    const os = require("os");
    const MAPPING = {
      date_column: 0,
      date_format: "YYYY-MM-DD",
      description_columns: [1],
      amount_column: 2,
      debit_column: null,
      credit_column: null,
      type_indicator_column: null,
      invert_sign: false,
      category_column: null,
      balance_column: null,
      skip_header_rows: 1,
    };
    let accountCount = 0;

    before(async function () {
      await services.categoryService.createCategory("Groceries 537", null, 0);
      const groceries = (await services.categoryService.getAllCategories()).find(
        (c) => c.name === "Groceries 537",
      );
      await services.categoryRuleService.addRule("VONS 537", groceries.id);
    });

    async function newAccount() {
      accountCount++;
      const name = `Rules 537 ${accountCount}`;
      const { accountId } = await services.accountService.createAccount(name, "cash");
      await services.csvMappingService.saveMapping({ ...MAPPING, account_id: accountId, mapping_name: name });
      return { accountId, name };
    }

    const csv = (day) => `Date,Description,Amount\n2025-11-${day},VONS 537,-41.20\n2025-11-${day},Shell 537,-30.00\n`;

    async function storedCategory(account) {
      return dbManager.getAsync(
        "SELECT category, category_source FROM transactions WHERE account_id = (SELECT id FROM accounts WHERE name = ?) AND description = 'VONS 537'",
        [account],
      );
    }

    function sessionIdOf(html) {
      return html.match(/name="sessionId" value="([^"]*)"/)[1];
    }

    it("a CSV upload files a rule's description under its category and says so", async function () {
      const { accountId, name } = await newAccount();
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(accountId))
        .attach("file", Buffer.from(csv("01")), "rules.csv");

      const res = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId: sessionIdOf(detected.text), accountId: String(accountId) });

      expect(res.text).to.include("1 filed by your category rules.");
      expect(await storedCategory(name)).to.deep.equal({ category: "Groceries 537", category_source: "rule" });
    });

    it("a bank browser download files a rule's description under its category and says so", async function () {
      const { accountId, name } = await newAccount();
      const filePath = path.join(downloadDir, `fi-fore-bank-${Date.now()}-537.csv`);
      fs.writeFileSync(filePath, csv("02"));
      const downloaded = await request(app)
        .post("/api/bank-import/process-download")
        .send({ filePath, filename: "export.csv", accountId, accountName: name });

      const res = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId: sessionIdOf(downloaded.text), accountId: String(accountId) });

      expect(res.text).to.include("1 filed by your category rules.");
      expect(await storedCategory(name)).to.deep.equal({ category: "Groceries 537", category_source: "rule" });
    });

    // A folder's file goes through the same steps (#2476): these accounts share one layout, so it asks which.
    async function folderImport(accountId, filename, content) {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-batch-537-"));
      fs.writeFileSync(path.join(folder, filename), content);
      try {
        const asked = await request(app).post("/api/bank-import/batch-folder").type("form").send({ folderPath: folder });
        const vals = JSON.parse(asked.text.match(/hx-vals='(\{[^']*flowSession[^']*\})'/)[1].replace(/&quot;/g, '"'));
        const check = await request(app)
          .post("/api/bank-import/step")
          .type("form")
          .send({ ...vals, to: "next", accountId: String(accountId) });
        expect(check.text).to.contain('data-testid="import-folder-check"');
        return await request(app).post("/api/bank-import/batch-folder/import").type("form").send({ flowFolder: vals.flowFolder });
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    }

    it("a folder import files a rule's description under its category and says so", async function () {
      const { accountId, name } = await newAccount();

      const res = await folderImport(accountId, "rules.csv", csv("03"));

      expect(res.text).to.include("1 filed by your category rules.");
      expect(res.text).to.match(/data-testid="import-added">2 added to Rules 537 \d+</);
      expect(await storedCategory(name)).to.deep.equal({ category: "Groceries 537", category_source: "rule" });
    });

    // #2686: Shell 537 has no rule and no bank category, so the account's default files it; VONS 537 keeps its rule.
    async function withDefaultCategory(accountId) {
      const groceries = (await services.categoryService.getAllCategories()).find((c) => c.name === "Groceries 537");
      await services.accountService.setImportSettings(accountId, { defaultCategoryId: groceries.id });
    }

    it("a CSV upload files the rest under its account's default category and says so (#2686)", async function () {
      const { accountId } = await newAccount();
      await withDefaultCategory(accountId);
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .field("accountId", String(accountId))
        .attach("file", Buffer.from(csv("05")), "default.csv");

      const res = await request(app)
        .post("/api/bank-import/import")
        .type("form")
        .send({ sessionId: sessionIdOf(detected.text), accountId: String(accountId) });

      expect(res.text).to.include("1 filed by your category rules.");
      expect(res.text).to.include("1 filed under its account's default category.");
      expect(res.text).to.not.include("needs a category");
    });

    it("a folder import files the rest under its account's default category and says so (#2686)", async function () {
      const { accountId } = await newAccount();
      await withDefaultCategory(accountId);

      const res = await folderImport(accountId, "default.csv", csv("06"));

      expect(res.text).to.include("1 filed under its account's default category.");
    });

    it("a folder import says how many rows still have no category (not the one a rule filed under Groceries 537), linking to the list over the imported days (#769)", async function () {
      const { accountId } = await newAccount();

      const res = await folderImport(accountId, "none.csv", csv("04"));

      expect(res.text).to.match(/data-testid="uncategorized-merchants-link">1 needs a category</);
      expect(res.text).to.include("dateFrom=2025-11-04&amp;dateTo=2025-11-04");
    });
  });
});

describe("bank-import column mapping step (#274)", function () {
  let app;
  let dbManager;
  let services;
  let accountId;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("bank-import-mapping-274"));
    await dbManager.waitUntilReady();
    services = createTestServices(dbManager);
    const container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    container.override("accountService", services.accountService);
    container.override("csvMappingService", services.csvMappingService);
    container.override("transactionService", services.transactionService);
    app = createBankImportApp();
    accountId = (await services.accountService.createAccount("Mapping 274", "cash")).accountId;
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    ServiceContainer.getInstance().clearAll();
  });

  function detect(csv) {
    return request(app)
      .post("/api/bank-import/detect-mapping")
      .field("accountId", String(accountId))
      .attach("file", Buffer.from(csv), "bank.csv");
  }

  function step(fields) {
    return request(app).post("/api/bank-import/step").type("form").send(fields);
  }

  it("folds a confident detection to one columns line and goes straight to Rows (#2473)", async function () {
    const response = await detect(
      "Date,Description,Category,Amount\n2025-08-01,Coffee 274,Dining,-4.50\n",
    );

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-current-step="rows"');
    expect(response.text).to.match(/data-step="accounts"[^>]*class|class="import-steps-item is-done" data-step="accounts"/);
    expect(response.text).to.include("Columns: Date (YYYY-MM-DD) · Description · Category · Amount, saved for Mapping 274");
    expect(response.text).to.match(/data-testid="change-mapping"[^>]*hx-post="\/api\/bank-import\/step"/);
    expect(response.text).to.not.include('data-testid="mapping-editor"');
    expect(response.text).to.include('data-testid="import-btn"');
  });

  it("keeps the detected layout for the account, so its next file skips Columns (#2473)", async function () {
    expect(await services.csvMappingService.getMappingForAccount(accountId)).to.not.equal(null);
  });

  it("opens the Columns step when detection is not confident", async function () {
    const response = await detect("2025-08-02,Lunch at the corner place,-12.00\n");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-current-step="columns"');
    expect(response.text).to.not.include('data-testid="mapping-summary"');
    expect(response.text).to.include('data-testid="mapping-editor"');
  });

  it("offers Cancel on Accounts and Columns, so an expired file is never a dead end (#2473)", async function () {
    const columns = await detect("2025-08-02,Lunch at the corner place,-12.00\n");
    expect(columns.text).to.match(/data-action="import-another"[^>]*data-testid="import-cancel"/);
    const accounts = await request(app).post("/api/bank-import/detect-mapping").attach("file", Buffer.from("2025-08-02,Lunch again,-12.00\n"), "bank.csv");
    expect(accounts.text).to.include('data-current-step="accounts"');
    expect(accounts.text).to.match(/data-action="import-another"[^>]*data-testid="import-cancel"/);
  });

  it("asks no save-mapping or bank login URL question", async function () {
    const response = await detect("2025-08-02,Lunch at the corner place,-12.00\n");

    expect(response.text).to.not.include('data-testid="save-mapping"');
    expect(response.text).to.not.include('data-testid="bank-url-input"');
  });

  it("saves the columns chosen for the account without being asked", async function () {
    await services.csvMappingService.deleteMapping((await services.csvMappingService.getMappingForAccount(accountId)).id);
    const detected = await detect("2025-08-02,Tea 274,-3.00\n");
    const csvSessionId = detected.text.match(FLOW_SESSION)[1];

    const applied = await request(app)
      .post("/api/bank-import/apply-mapping")
      .type("form")
      .send({
        accountId: String(accountId),
        columnCount: "3",
        role_0: "date",
        role_1: "description",
        role_2: "amount",
        dateFormat: "YYYY-MM-DD",
        skipHeaderRows: "0",
        csvSessionId,
      });

    expect(applied.text).to.include('data-current-step="rows"');
    expect(await services.csvMappingService.getMappingForAccount(accountId)).to.not.equal(null);
  });

  it("uses a saved layout the same way, naming whose it is", async function () {
    const response = await detect("2025-08-04,Scone 274,-2.75\n");

    expect(response.text).to.include('data-current-step="rows"');
    expect(response.text).to.include("saved for Mapping 274");
  });

  it("Change opens Columns on the saved layout, with one click back to detection and a way to forget it (#505)", async function () {
    const saved = await services.csvMappingService.getMappingForAccount(accountId);
    await services.csvMappingService.updateMapping(saved.id, { invert_sign: true });
    const detected = await detect("2025-08-05,Jam 505,-1.75\n");

    const response = await step({ to: "columns", flowSession: detected.text.match(FLOW_SESSION)[1], flowAccount: String(accountId), flowAsked: "file,rows" });

    expect(response.text).to.include('data-current-step="columns"');
    expect(response.text).to.match(/name="invertSign" checked data-detected="false"/);
    expect(response.text).to.include('data-testid="revert-detection"');
    expect(response.text).to.include('data-testid="forget-mapping"');
  });

  it("forgets a saved layout from the Columns step", async function () {
    const saved = await services.csvMappingService.getMappingForAccount(accountId);
    const detected = await detect("2025-08-06,Bun 2473,-1.25\n");

    const response = await request(app)
      .post("/api/bank-import/forget-mapping")
      .type("form")
      .send({ mappingId: String(saved.id), flowSession: detected.text.match(FLOW_SESSION)[1], flowAccount: String(accountId) });

    expect(response.text).to.include('data-current-step="columns"');
    expect(response.text).to.not.include('data-testid="forget-mapping"');
    expect(await services.csvMappingService.getMappingForAccount(accountId)).to.equal(null);
  });

  it("ignores a saved layout that does not fit the file (#505)", async function () {
    const response = await detect("Date,Amount\n2025-08-06,-1.00\n");

    expect(response.status).to.equal(200);
    expect(response.text).to.not.include("saved for");
  });

  it("ignores a saved layout whose columns hold other kinds in this file (#2473)", async function () {
    await detect("Date,Description,Category,Amount\n2025-08-07,Pie 2473,Dining,-2.00\n");
    expect(await services.csvMappingService.getMappingForAccount(accountId)).to.not.equal(null);

    const response = await detect("Date,Account,Description,Category,Amount\n2025-08-08,Brokerage 2473,Fee 2473,Fees,-5.00\n");

    expect(response.status).to.equal(200);
    expect(response.text).to.not.include("saved for Mapping 274");
    expect(response.text).to.not.include("Account · Description · Category, saved");
  });

  it("keeps a layout the user corrected, reading a Reference column as a second description (#2473)", async function () {
    for (const m of await services.csvMappingService.getAllMappings()) {
      if (m.account_id === accountId) await services.csvMappingService.deleteMapping(m.id);
    }
    const csv = (day, ref) => `Date,Description,Reference,Amount\n2025-08-${day},Tart 2473,${ref},-3.00\n`;
    const detected = await detect(csv("10", "R-10"));
    const applied = await request(app)
      .post("/api/bank-import/apply-mapping")
      .type("form")
      .send({ accountId: String(accountId), columnCount: "4", role_0: "date", role_1: "description", role_2: "description", role_3: "amount", dateFormat: "YYYY-MM-DD", skipHeaderRows: "1", csvSessionId: detected.text.match(FLOW_SESSION)[1] });
    expect(applied.text).to.include('data-current-step="rows"');
    const corrected = await services.csvMappingService.getMappingForAccount(accountId);
    expect(corrected.description_columns).to.deep.equal([1, 2]);

    const response = await detect(csv("11", "R-11"));

    expect(response.text).to.include('data-current-step="rows"');
    expect(response.text).to.include("saved for Mapping 274");
    expect((await services.csvMappingService.getMappingForAccount(accountId)).description_columns).to.deep.equal([1, 2]);
  });

  it("never replaces an account's saved layout with a detection that the file needed instead (#2473)", async function () {
    const before = await services.csvMappingService.getMappingForAccount(accountId);

    const response = await detect("Date,Account,Description,Category,Amount\n2025-08-12,Brokerage 2473,Fee 2473,Fees,-5.00\n");

    expect(response.status).to.equal(200);
    expect(await services.csvMappingService.getMappingForAccount(accountId)).to.deep.include({ id: before.id, description_columns: before.description_columns, amount_column: before.amount_column });
  });

  it("names the account on Rows with a Change that opens the Accounts step on it (#2473)", async function () {
    const detected = await detect("Date,Description,Reference,Amount\n2025-08-13,Scone 2473,R-13,-2.00\n");
    expect(detected.text).to.match(/data-testid="change-account"[^>]*hx-vals='\{"to":"accounts"\}'/);

    const response = await step({ to: "accounts", flowSession: detected.text.match(FLOW_SESSION)[1], flowAccount: String(accountId), flowAsked: "file,rows" });

    expect(response.text).to.include('data-current-step="accounts"');
    expect(response.text).to.match(new RegExp(`<option value="${accountId}" selected`));
  });

  it("on Add older history, says a multi-account file has no rows for that account (#1148)", async function () {
    const other = (await services.accountService.createAccount("Other 1148", "cash")).accountId;
    const detected = await request(app)
      .post("/api/bank-import/detect-mapping")
      .field("accountId", String(accountId))
      .field("historyAccountId", String(accountId))
      .attach("file", Buffer.from("Date,Account,Description,Amount\n2025-01-04,Brokerage 1148,Fee 1148,-5.00\n2025-01-05,Savings 1148,Interest 1148,2.00\n"), "bank.csv");
    expect(detected.text).to.include('data-testid="account-match-form"');
    const fields = {};
    for (const m of detected.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) fields[m[1]] = m[2].replace(/&quot;/g, '"');
    const vals = detected.text.match(/class="card import-step"[^>]*hx-vals='([^']*)'/);
    if (vals) Object.assign(fields, JSON.parse(vals[1].replace(/&quot;/g, '"')));

    const response = await request(app)
      .post("/api/bank-import/apply-mapping")
      .type("form")
      .send({ ...fields, accountMatch_0: String(other), accountMatch_1: String(other) });

    expect(response.text).to.include('data-current-step="rows"');
    expect(response.text).to.include('data-testid="import-history-no-rows"');
    expect(response.text).to.include("That file has no rows for Mapping 274.");
  });

  describe("a new account named on the Accounts step (#275)", function () {
    const SINGLE_CSV = "Date,Description,Amount\n2026-01-02,Coffee,-3.50\n";

    async function nameNewAccount(name, type) {
      const detected = await request(app)
        .post("/api/bank-import/detect-mapping")
        .attach("file", Buffer.from(SINGLE_CSV), "export.csv");
      return step({
        to: "next",
        accountId: "new",
        newAccountName: name,
        newAccountType: type,
        flowSession: detected.text.match(FLOW_SESSION)[1],
        flowAsked: "file,accounts",
      });
    }

    async function accountsNamed(name) {
      return (await services.accountService.getAllAccounts()).filter(
        (a) => a.name === name,
      );
    }

    it("creates the named account and goes on to the next step", async function () {
      const response = await nameNewAccount("First Run Checking", "credit");

      expect(response.status).to.equal(200);
      const [created] = await accountsNamed("First Run Checking");
      expect(created, "created account").to.exist;
      expect(created.account_type).to.equal("credit");
      expect(response.text).to.include('data-current-step="rows"');
      expect(response.text).to.include(`name="accountId" value="${created.id}"`);
    });

    it("reuses the account when the same name is submitted again", async function () {
      await nameNewAccount("First Run Again", "cash");
      const response = await nameNewAccount("First Run Again", "cash");

      expect(response.status).to.equal(200);
      expect(await accountsNamed("First Run Again")).to.have.length(1);
    });

    it("asks again on an unknown account type without creating an account", async function () {
      const response = await nameNewAccount("First Run Bogus", "bogus");

      expect(response.text).to.include('data-current-step="accounts"');
      expect(response.text).to.include('data-testid="import-account-error"');
      expect(await accountsNamed("First Run Bogus")).to.have.length(0);
    });
  });
});
