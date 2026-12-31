const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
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

function createBankImportApp({ householdId } = {}) {
  const app = express();
  if (householdId) {
    app.use((req, _res, next) => {
      req.householdId = householdId;
      next();
    });
  }
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(appShellForPageLoads());

  delete require.cache[bankImportRouteModulePath];
  const bankImportRoutes = require(bankImportRouteModulePath).default;
  app.use("/api", bankImportRoutes);
  return app;
}

describe("Import hub entry page (#734)", function () {
  let app;
  let dbManager;
  let container;

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("import-hub"));
    await dbManager.waitUntilReady();
    const services = createTestServices(dbManager);
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    container.override("accountService", services.accountService);
    container.override("csvMappingService", services.csvMappingService);
    container.override("transactionService", services.transactionService);
    container.override("bankService", { getAllBanks: async () => [] });
    container.override("userPreferenceService", {
      getPreference: async () => null,
    });
    await services.accountService.createAccount("Hub Test Account", "cash");
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  beforeEach(function () {
    app = createBankImportApp();
  });

  it("serves step 1, the file, with the other ways in under it at /api/import (#2473)", async function () {
    const response = await request(app).get("/api/import").set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="import-step-file"');
    expect(response.text).to.include('data-testid="csv-file-input"');
    expect(response.text).to.include('data-testid="import-way-simplefin"');
    expect(response.text).to.include('data-testid="import-way-download"');
    expect(response.text).to.include('data-testid="import-more-ways"');
    expect(response.text).to.not.include('class="import-tabs"');
  });

  it("redirects the old /api/bank-import entry to the hub", async function () {
    const response = await request(app).get("/api/bank-import");

    expect(response.status).to.equal(302);
    expect(response.headers.location).to.equal("/api/import");
  });

  it("keeps the query string when redirecting a window or CSV request", async function () {
    const window = await request(app).get("/api/bank-import?standalone=true");
    expect(window.headers.location).to.equal("/api/import?standalone=true");

    const csv = await request(app).get("/api/bank-import?option=csv");
    expect(csv.headers.location).to.equal("/api/import?option=csv");
  });

  it("renders the standalone window shell at /api/import?standalone=true", async function () {
    const response = await request(app).get("/api/import?standalone=true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include("<!DOCTYPE html>");
    expect(response.text).to.include("<title>Import - fi-fore</title>");
    expect(response.text).to.not.include("fi-fore : ");
    expect(response.text).to.include('id="main"');
    expect(response.text).to.include('data-testid="import-step-file"');
  });

  it("serves the Download option with the bank browser and the way back", async function () {
    const response = await request(app).get("/api/import?option=download").set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="import-download-option"');
    expect(response.text).to.include('data-testid="browser-empty-state"');
    expect(response.text).to.include('data-testid="import-back"');
    expect(response.text).to.not.include('data-testid="import-step-file"');
  });

  it("serves the same step 1 at ?option=csv, for links that still name it", async function () {
    const response = await request(app).get("/api/import?option=csv").set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="import-step-file"');
    expect(response.text).to.include('data-testid="csv-file-input"');
  });

  it("preselects the account Home's Import names with ?select=, without the older-history hint (#1292)", async function () {
    const accountService = container.get("accountService");
    await accountService.createAccount("Hub Second Account", "cash");
    const account = (await accountService.getAllAccounts()).find((a) => a.name === "Hub Second Account");

    const response = await request(app).get(`/api/import?option=csv&select=${account.id}`).set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include(`<input type="hidden" name="accountId" value="${account.id}" />`);
    expect(response.text).to.not.include('data-testid="import-history-hint"');
  });

  it("serves the CSV sub-flows at their existing /api/bank-import/* URLs", async function () {
    const response = await request(app)
      .post("/api/bank-import/detect-mapping")
      .attach("file", Buffer.from("Date,Description,Amount\n2026-01-01,Coffee,-3.50\n"), "x.csv");

    // No account picked: a validation answer, not a 404 from a moved route.
    expect(response.status).to.be.oneOf([200, 400]);
    expect(response.text).to.not.include("Cannot POST");
  });

  it("names each in-app Import page once, in the page title (#2255)", async function () {
    for (const option of ["", "download", "csv"]) {
      const response = await request(app).get(`/api/import${option ? `?option=${option}` : ""}`).set("HX-Request", "true");

      expect(response.status, option).to.equal(200);
      expect(response.text, option).to.include('<h1 class="app-bar-page" data-testid="page-name">Import</h1>');
      expect(response.text, option).to.not.include("<h2>Import</h2>");
    }
  });

  it("swaps Import window pages in without a second shell, though htmx repeats the window's flag (#874)", async function () {
    for (const option of ["download", "csv", "sync"]) {
      const response = await request(app)
        .get(`/api/import?standalone=true&option=${option}&standalone=true`)
        .set("HX-Request", "true");

      expect(response.status).to.equal(200);
      expect(response.text).to.include('/api/import?standalone=true"');
      expect(response.text).to.not.include("fi-fore : ");
      expect(response.text).to.not.include('data-testid="page-container"');
    }
  });

  it("loads an Import window page with its window shell (#874)", async function () {
    const response = await request(app).get("/api/import?standalone=true&option=download");

    expect(response.text).to.match(/^<!DOCTYPE html>/);
    expect(response.text).to.include("<title>Import - fi-fore</title>");
  });

  it("states the Download option is desktop-only in server mode, with no bank-browser button (#736)", async function () {
    const response = await request(createBankImportApp({ householdId: "household-a" }))
      .get("/api/import")
      .set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="import-download-desktop-only"');
    expect(response.text).to.include("Available in the desktop app.");
    expect(response.text).to.not.include('data-testid="import-option-download-action"');
  });

  it("links the Download option to bank setup when no bank has a login URL (#736)", async function () {
    const response = await request(app).get("/api/import").set("HX-Request", "true");

    expect(response.text).to.include('data-testid="import-download-setup-bank"');
    expect(response.text).to.not.include('data-testid="import-option-download-action"');
  });

  it("shows the SimpleFIN token form at ?option=sync while no bank is connected (#735)", async function () {
    const response = await request(app).get("/api/import?option=sync").set("HX-Request", "true");

    expect(response.status).to.equal(200);
    expect(response.text).to.include('data-testid="simplefin-token-input"');
    expect(response.text).to.include('data-testid="simplefin-connect"');
    expect(response.text).to.include('data-testid="import-back"');
    expect(response.text).to.include(`hx-vals='{"surface": "import"}'`);
    expect(response.text).to.not.include('data-testid="import-hub"');
  });

  it("links the chooser's Connect SimpleFIN to the Sync option (#735)", async function () {
    const response = await request(app).get("/api/import").set("HX-Request", "true");

    expect(response.text).to.match(/href="\/api\/import\?option=sync"[^>]*data-testid="import-option-sync-action"/);
    expect(response.text).to.not.include('data-testid="import-hub-connected"');
  });

  describe("Add account (#1294)", function () {
    it("offers manual add under the SimpleFIN token form, for a bank SimpleFIN doesn't reach", async function () {
      const response = await request(app).get("/api/import?option=sync").set("HX-Request", "true");

      expect(response.text).to.match(/href="\/api\/accounts\?from=import&add=manual"[^>]*data-testid="simplefin-manual-add"/);
    });
  });
});

describe("Download option opens the account's bank (#2395)", function () {
  let dbManager;
  let container;
  const banks = [
    { id: 11, name: "Ally Bank", url: "https://ally.example/login" },
    { id: 12, name: "Vanguard", url: "https://vanguard.example/login" },
  ];
  const accounts = [
    { id: 1, name: "Savings", account_type: "cash", bank_id: 11 },
    { id: 2, name: "Brokerage", account_type: "investment", bank_id: 12 },
    { id: 3, name: "Wallet", account_type: "cash", bank_id: null },
  ];

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("import-hub-download-deep-link"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    container.override("accountService", { getAllAccounts: async () => accounts });
    container.override("bankService", { getAllBanks: async () => banks });
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  const activeTab = (html) => (html.match(/class="browser-tab active"\s+data-tab-id="(\d+)"/) || [])[1];

  it("opens the bank browser on the tab of the account's bank", async function () {
    const response = await request(createBankImportApp()).get("/api/import?option=download&account=2").set("HX-Request", "true");

    expect(activeTab(response.text)).to.equal("12");
  });

  it("lets an explicit bank override the account's bank", async function () {
    const response = await request(createBankImportApp()).get("/api/import?option=download&account=2&bank=11").set("HX-Request", "true");

    expect(activeTab(response.text)).to.equal("11");
  });

  it("falls back to the first bank for an unknown account or one without a bank", async function () {
    for (const account of ["99", "3", "abc"]) {
      const response = await request(createBankImportApp()).get(`/api/import?option=download&account=${account}`).set("HX-Request", "true");
      expect(activeTab(response.text), account).to.equal("11");
    }
  });
});
