const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const { Features } = require("../dist/config/features");
const bankImportRoutes = require("../dist/routes/bankImport").default;

// #1630: folder import reads and moves files at a server path, so server mode refuses it.
describe("folder import is desktop-only (#1630)", () => {
  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `folder-import-server-${process.pid}-${Date.now()}`,
  );
  const folder = path.join(sandbox, "csvs");
  let previousServerMode;

  function serverModeApp() {
    const app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use("/api", bankImportRoutes);
    return app;
  }

  beforeEach(() => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bank.csv"), "Date,Description,Amount\n2026-01-02,Coffee,-3.50\n");
    previousServerMode = Features.SERVER_MODE;
    Features.SERVER_MODE = true;
  });

  afterEach(() => {
    Features.SERVER_MODE = previousServerMode;
    fs.rmSync(sandbox, { recursive: true, force: true });
  });

  function expectFolderUntouched() {
    expect(fs.readdirSync(folder)).to.deep.equal(["bank.csv"]);
  }

  it("refuses the folder scan and lists nothing", async () => {
    const res = await request(serverModeApp())
      .post("/api/bank-import/batch-folder")
      .type("form")
      .send({ folderPath: folder });

    expect(res.status).to.equal(404);
    expect(res.text).not.to.include("bank.csv");
    expect(res.text).to.include('class="alert alert-error"');
    expectFolderUntouched();
  });

  it("refuses the folder import and moves no file", async () => {
    const res = await request(serverModeApp())
      .post("/api/bank-import/batch-folder/import")
      .type("form")
      .send({ flowFolder: "folder-x" });

    expect(res.status).to.equal(404);
    expectFolderUntouched();
  });

  it("refuses skipping a folder's file (#2476)", async () => {
    const res = await request(serverModeApp())
      .post("/api/bank-import/batch-folder/skip")
      .type("form")
      .send({ flowFolder: "folder-x", flowFolderIndex: "0", flowFolderCount: "1" });

    expect(res.status).to.equal(404);
    expectFolderUntouched();
  });

  it("refuses a request carrying a household even with the flag off", async () => {
    Features.SERVER_MODE = false;
    const app = express();
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.householdId = "alpha";
      next();
    });
    app.use("/api", bankImportRoutes);

    const res = await request(app).post("/api/bank-import/batch-folder").type("form").send({ folderPath: folder });

    expect(res.status).to.equal(404);
    expectFolderUntouched();
  });
});
