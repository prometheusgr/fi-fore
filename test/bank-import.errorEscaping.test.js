const fs = require("fs");
const os = require("os");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const sinon = require("sinon");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const bankImportRoutes = require("../dist/routes/bankImport").default;
const { errorHandler } = require("../dist/middleware/errorHandler");

// #1631: a server message lands in innerHTML through htmx, so markup in it must come back as text.
describe("HTML error responses escape server messages (#1631)", function () {
  const MARKUP = '<img src=x onerror="alert(1)">';
  let dbManager;
  let container;
  let folder;

  function buildApp() {
    const app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use("/api", bankImportRoutes);
    return app;
  }

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("error-escaping"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
  });

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "fifore-1631-"));
  });

  afterEach(() => {
    sinon.restore();
    fs.rmSync(folder, { recursive: true, force: true });
    container.clearAll();
    container.initialize(dbManager);
  });

  after(async function () {
    if (dbManager) await dbManager.close();
    if (container) container.clearAll();
  });

  function expectEscaped(text) {
    expect(text).not.to.include(MARKUP);
    expect(text).to.include("&lt;img");
    expect(text).to.include('class="alert alert-error"');
  }

  // Folder routes throw to errorHandler (#2476), which shows fixed copy for a 500, never the message.
  function withErrorHandler() {
    const app = buildApp();
    app.use(errorHandler);
    return app;
  }

  it("folder scan", async () => {
    sinon.stub(fs, "readdirSync").throws(new Error(MARKUP));
    const res = await request(withErrorHandler()).post("/api/bank-import/batch-folder").type("form").send({ folderPath: folder }).set("HX-Request", "true");
    expect(res.status).to.equal(500);
    expect(res.text).not.to.include(MARKUP);
    expect(res.text).to.include('class="alert alert-error"');
  });

  it("folder import", async () => {
    fs.writeFileSync(path.join(folder, "empty.csv"), "");
    const app = withErrorHandler();
    const scan = await request(app).post("/api/bank-import/batch-folder").type("form").send({ folderPath: folder });
    const flowFolder = scan.text.match(/flowFolder&quot;:&quot;([^&]*)&quot;/)[1];
    container.override("folderImportService", {
      importChecked: async () => {
        throw new Error(MARKUP);
      },
    });
    const res = await request(app).post("/api/bank-import/batch-folder/import").type("form").send({ flowFolder }).set("HX-Request", "true");
    expect(res.status).to.equal(500);
    expect(res.text).not.to.include(MARKUP);
    expect(res.text).to.include('class="alert alert-error"');
  });

  it("create account refusal", async () => {
    container.override("accountService", {
      createAccount: async (name) => ({ success: false, message: `Cannot create ${name}` }),
    });
    const res = await request(withErrorHandler()).post("/api/bank-setup/create-account").type("form").send({ name: MARKUP }).set("HX-Request", "true");
    expect(res.status).to.equal(400);
    expectEscaped(res.text);
  });

  // #2634: bank setup routes throw to errorHandler, so an unexpected error shows fixed copy, not its text.
  function expectFixedCopy(res) {
    expect(res.status).to.equal(500);
    expect(res.text).not.to.include(MARKUP);
    expect(res.text).not.to.include("&lt;img");
    expect(res.text).to.include('class="alert alert-error"');
  }

  it("create account error", async () => {
    container.override("accountService", {
      createAccount: async () => {
        throw new Error(MARKUP);
      },
    });
    const res = await request(withErrorHandler()).post("/api/bank-setup/create-account").type("form").send({ name: "Checking" }).set("HX-Request", "true");
    expectFixedCopy(res);
  });

  it("create bank error", async () => {
    container.override("bankService", {
      createBank: async () => {
        throw new Error(MARKUP);
      },
    });
    const res = await request(withErrorHandler()).post("/api/bank-setup/create-bank").type("form").send({ name: "Bank", url: "https://bank.example" }).set("HX-Request", "true");
    expectFixedCopy(res);
  });

  it("bank setup resource error", async () => {
    container.override("bankService", {
      getAllBanks: async () => {
        throw new Error(MARKUP);
      },
    });
    const res = await request(withErrorHandler()).get("/api/bank-setup/banks").set("HX-Request", "true");
    expectFixedCopy(res);
  });
});
