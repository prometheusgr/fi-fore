const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const {
  getTestDatabasePath,
  createTestServices,
} = require("./helpers/testDatabase");

describe("Importer API routes", function () {
  let app;
  let appWithToken;
  let dbManager;
  let container;
  let services;
  let accountId;
  const originalToken = process.env.IMPORTER_API_TOKEN;

  before(async function () {
    const testDbPath = getTestDatabasePath("importer-api-routes");
    dbManager = DatabaseManager.getTestInstance(testDbPath);
    await dbManager.waitUntilReady();

    services = createTestServices(dbManager);

    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    container.override("accountService", services.accountService);
    container.override("csvMappingService", services.csvMappingService);
    container.override("transactionService", services.transactionService);

    app = express();
    app.use(express.json());

    const importerApiRoutes = require("../dist/routes/importerApi").default;
    app.use("/api/importer", importerApiRoutes);
    app.use(require("../dist/middleware/errorHandler").errorHandler);

    const accountResult = await services.accountService.createAccount(
      "Importer Test Account",
      "cash",
    );
    accountId = accountResult.accountId;
  });

  after(async function () {
    if (dbManager) {
      await dbManager.close();
    }

    if (container) {
      container.clearAll();
    }
  });

  beforeEach(async function () {
    await dbManager.runAsync("DELETE FROM csv_column_mappings");
    await dbManager.runAsync("DELETE FROM transactions");
    await dbManager.runAsync(
      "UPDATE accounts SET last_imported_at = NULL WHERE id = ?",
      [accountId],
    );
    await dbManager.runAsync(
      "UPDATE transactions SET created_at = NULL WHERE account_id = (SELECT id FROM accounts WHERE name = ?)",
      ["Importer Test Account"],
    );
  });

  afterEach(function () {
    if (originalToken === undefined) {
      delete process.env.IMPORTER_API_TOKEN;
    } else {
      process.env.IMPORTER_API_TOKEN = originalToken;
    }
  });

  it("returns account context list", async function () {
    const response = await request(app).get("/api/importer/accounts");

    expect(response.status).to.equal(200);
    expect(response.body.success).to.equal(true);
    expect(response.body.data).to.be.an("array");
    expect(response.body.data.some((a) => a.id === accountId)).to.equal(true);
  });

  it("returns importer host health for startup handshake", async function () {
    const response = await request(app).get("/api/importer/health");

    expect(response.status).to.equal(200);
    expect(response.body.success).to.equal(true);
    expect(response.body.data.ok).to.equal(true);
    expect(response.body.data.service).to.equal("fi-fore-importer-host-api");
  });

  it("saves and reads a mapping for an account", async function () {
    const mappingPayload = {
      accountId,
      mappingName: "Default",
      mapping: {
        dateFormat: "YYYY-MM-DD",
        dateColumn: 0,
        descriptionColumns: [1],
        amountColumn: 2,
        debitColumn: null,
        creditColumn: null,
        typeIndicatorColumn: null,
        categoryColumn: 4,
        balanceColumn: null,
        invertSign: false,
        skipHeaderRows: 1,
      },
    };

    const saveResponse = await request(app)
      .post("/api/importer/mappings")
      .send(mappingPayload)
      .set("Content-Type", "application/json");

    expect(saveResponse.status).to.equal(201);
    expect(saveResponse.body.success).to.equal(true);
    expect(saveResponse.body.data.accountId).to.equal(accountId);
    expect(saveResponse.body.data.mappingName).to.equal("Default");

    const readResponse = await request(app).get(
      `/api/importer/mappings/${accountId}`,
    );

    expect(readResponse.status).to.equal(200);
    expect(readResponse.body.success).to.equal(true);
    expect(readResponse.body.data.mapping.dateColumn).to.equal(0);
    expect(readResponse.body.data.mapping.descriptionColumns).to.deep.equal([
      1,
    ]);
  });

  it("returns null mapping when the account exists but has no saved mapping", async function () {
    const response = await request(app).get(
      `/api/importer/mappings/${accountId}`,
    );

    expect(response.status).to.equal(200);
    expect(response.body.success).to.equal(true);
    expect(response.body.data).to.equal(null);
  });

  it("preserves multiple mappings per account and deletes by id", async function () {
    const defaultPayload = {
      accountId,
      mappingName: "Default",
      mapping: {
        dateFormat: "YYYY-MM-DD",
        dateColumn: 0,
        descriptionColumns: [1],
        amountColumn: 2,
        debitColumn: null,
        creditColumn: null,
        typeIndicatorColumn: null,
        categoryColumn: null,
        balanceColumn: null,
        invertSign: false,
        skipHeaderRows: 1,
      },
    };

    const createResponse = await request(app)
      .post("/api/importer/mappings")
      .send(defaultPayload)
      .set("Content-Type", "application/json");

    expect(createResponse.status).to.equal(201);
    const createdId = createResponse.body.data.id;

    const secondResponse = await request(app)
      .post("/api/importer/mappings")
      .send({
        accountId,
        mappingName: "Secondary",
        mapping: {
          ...defaultPayload.mapping,
          dateColumn: 3,
          skipHeaderRows: 2,
        },
      })
      .set("Content-Type", "application/json");

    expect(secondResponse.status).to.equal(201);
    expect(secondResponse.body.success).to.equal(true);
    expect(secondResponse.body.data.id).to.not.equal(createdId);
    expect(secondResponse.body.data.mappingName).to.equal("Secondary");
    expect(secondResponse.body.data.mapping.dateColumn).to.equal(3);
    expect(secondResponse.body.data.mapping.skipHeaderRows).to.equal(2);

    const getByAccountResponse = await request(app).get(
      `/api/importer/mappings/${accountId}`,
    );
    expect(getByAccountResponse.status).to.equal(200);
    expect(getByAccountResponse.body.data.id).to.equal(
      secondResponse.body.data.id,
    );
    expect(getByAccountResponse.body.data.mappingName).to.equal("Secondary");
    expect(getByAccountResponse.body.data.mapping.dateColumn).to.equal(3);

    const listResponse = await request(app).get("/api/importer/mappings");
    expect(listResponse.status).to.equal(200);

    const accountMappings = listResponse.body.data.filter(
      (mapping) => mapping.accountId === accountId,
    );
    expect(accountMappings).to.have.length(2);
    expect(
      accountMappings.map((mapping) => mapping.mappingName),
    ).to.have.members(["Default", "Secondary"]);

    const deleteResponse = await request(app).delete(
      `/api/importer/mappings/${createdId}`,
    );
    expect(deleteResponse.status).to.equal(204);

    const afterDeleteResponse = await request(app).get(
      "/api/importer/mappings",
    );
    const remainingMappings = afterDeleteResponse.body.data.filter(
      (mapping) => mapping.accountId === accountId,
    );

    expect(remainingMappings).to.have.length(1);
    expect(remainingMappings[0].id).to.equal(secondResponse.body.data.id);
  });

  it("records a duplicates-only import as checked against the bank's file (#2406)", async function () {
    const csv = [
      "date,description,amount,account,category",
      "2026-05-10,Coffee,-5.25,Importer Test Account,Food",
    ].join("\n");

    await request(app)
      .post("/api/importer/import")
      .send({ accountId, standardizedCsv: csv })
      .set("Content-Type", "application/json");

    await dbManager.runAsync(
      "UPDATE accounts SET last_imported_at = NULL, last_import_route = NULL WHERE id = ?",
      [accountId],
    );

    const duplicateOnlyResponse = await request(app)
      .post("/api/importer/import")
      .send({ accountId, standardizedCsv: csv })
      .set("Content-Type", "application/json");

    expect(duplicateOnlyResponse.status).to.equal(200);
    expect(duplicateOnlyResponse.body.success).to.equal(true);
    expect(duplicateOnlyResponse.body.data.importedCount).to.equal(0);

    const account = await dbManager.getAsync(
      "SELECT last_imported_at, last_import_route FROM accounts WHERE id = ?",
      [accountId],
    );
    expect(account.last_imported_at).to.not.equal(null);
    expect(account.last_import_route).to.equal("upload");
  });

  it("supports explicit freshness touch", async function () {
    const csv = [
      "date,description,amount,account,category",
      "2026-05-10,Coffee,-5.25,Importer Test Account,Food",
    ].join("\n");

    await request(app)
      .post("/api/importer/import")
      .send({ accountId, standardizedCsv: csv })
      .set("Content-Type", "application/json");

    await dbManager.runAsync(
      "UPDATE accounts SET last_imported_at = NULL WHERE id = ?",
      [accountId],
    );
    await dbManager.runAsync(
      "UPDATE transactions SET created_at = NULL WHERE account_id = (SELECT id FROM accounts WHERE name = ?)",
      ["Importer Test Account"],
    );

    const beforeTouchStatus = await request(app).get(
      "/api/importer/accounts/import-status",
    );
    const beforeTouch = beforeTouchStatus.body.data.find(
      (s) => s.accountId === accountId,
    );
    expect(beforeTouch.lastImportedAt).to.equal(null);
    expect(beforeTouch.freshnessLabel).to.equal("Never");
    expect(beforeTouch.freshnessClass).to.equal("freshness-never");

    const touchResponse = await request(app)
      .post("/api/importer/touch-imported")
      .send({ accountId })
      .set("Content-Type", "application/json");

    expect(touchResponse.status).to.equal(204);

    const statusResponse = await request(app).get(
      "/api/importer/accounts/import-status",
    );
    const status = statusResponse.body.data.find(
      (s) => s.accountId === accountId,
    );

    expect(status).to.exist;
    expect(status.lastImportedAt).to.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(status.freshnessLabel).to.be.a("string").and.not.equal("Never");
    expect(status.freshnessClass).to.match(/^freshness-/);
    expect(status.freshnessClass).to.not.equal("freshness-never");
  });

  it("previews and imports standardized csv", async function () {
    const csv = [
      "date,description,amount,account,category",
      "2026-05-10,Coffee,-5.25,Importer Test Account,Food",
    ].join("\n");

    const previewResponse = await request(app)
      .post("/api/importer/preview")
      .send({ accountId, standardizedCsv: csv })
      .set("Content-Type", "application/json");

    expect(previewResponse.status).to.equal(200);
    expect(previewResponse.body.success).to.equal(true);
    expect(previewResponse.body.data.totalRows).to.be.greaterThan(0);

    const importResponse = await request(app)
      .post("/api/importer/import")
      .send({ accountId, standardizedCsv: csv })
      .set("Content-Type", "application/json");

    expect(importResponse.status).to.equal(200);
    expect(importResponse.body.success).to.equal(true);
    expect(importResponse.body.data.importedCount).to.equal(1);

    const statusResponse = await request(app).get(
      "/api/importer/accounts/import-status",
    );
    const status = statusResponse.body.data.find(
      (s) => s.accountId === accountId,
    );

    expect(status).to.exist;
    expect(status.lastImportedAt).to.not.equal(null);
  });

  it("rejects preview requests for unknown accounts", async function () {
    const csv = [
      "date,description,amount,account,category",
      "2026-05-10,Coffee,-5.25,Importer Test Account,Food",
    ].join("\n");

    const response = await request(app)
      .post("/api/importer/preview")
      .send({ accountId: accountId + 9999, standardizedCsv: csv })
      .set("Content-Type", "application/json");

    expect(response.status).to.equal(404);
    expect(response.body.success).to.equal(false);
    expect(response.body.error.code).to.equal("NOT_FOUND");
    expect(response.body.error.message).to.equal(
      `Account not found: ${accountId + 9999}`,
    );
  });

  it("rejects requests when token is configured but missing", async function () {
    process.env.IMPORTER_API_TOKEN = "test-token";
    delete require.cache[require.resolve("../dist/routes/importerApi")];

    appWithToken = express();
    appWithToken.use(express.json());
    appWithToken.use(
      "/api/importer",
      require("../dist/routes/importerApi").default,
    );

    const response = await request(appWithToken).get("/api/importer/accounts");

    expect(response.status).to.equal(400);
    expect(response.body.success).to.equal(false);
    expect(response.body.error.code).to.equal("VALIDATION_ERROR");
  });

  it("accepts requests when valid bearer token is provided", async function () {
    process.env.IMPORTER_API_TOKEN = "test-token";
    delete require.cache[require.resolve("../dist/routes/importerApi")];

    appWithToken = express();
    appWithToken.use(express.json());
    appWithToken.use(
      "/api/importer",
      require("../dist/routes/importerApi").default,
    );

    const response = await request(appWithToken)
      .get("/api/importer/accounts")
      .set("Authorization", "Bearer test-token");

    expect(response.status).to.equal(200);
    expect(response.body.success).to.equal(true);
  });
});
