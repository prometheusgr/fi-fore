const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const bankImportRouteModulePath = path.resolve(__dirname, "../dist/routes/bankImport.js");

const REWARDS_LAYOUT = {
  date_column: 0,
  date_format: "MM/DD/YYYY",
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

// Columns in another order, so neither saved layout fits the other bank's file.
const CHECKING_LAYOUT = { ...REWARDS_LAYOUT, date_column: 1, description_columns: [0], date_format: "YYYY-MM-DD", balance_column: 3 };

function decodeAttr(value) {
  return value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

// The flow values a step or a file's check rides on, as htmx would post them.
function flowValsIn(html, marker) {
  const from = marker ? html.indexOf(marker) : 0;
  const match = html.slice(from).match(/hx-vals='(\{[^']*flowSession[^']*\})'/);
  return JSON.parse(decodeAttr(match[1]));
}

function folderValsIn(html) {
  const match = html.match(/hx-vals='(\{[^']*flowFolder[^']*\})'/);
  return { flowFolder: JSON.parse(decodeAttr(match[1])).flowFolder };
}

function countOf(html, needle) {
  return html.split(needle).length - 1;
}

// #2476: a folder of files goes through the single file's steps and check, then one Undo.
describe("Import a folder of files through the same steps (#2476)", function () {
  this.timeout(30000);

  let dbManager;
  let container;
  let app;
  let folder;
  let rewardsId;
  let checkingId;
  let tag = 0;

  function createApp() {
    const server = express();
    server.use(express.json());
    server.use(express.urlencoded({ extended: true }));
    delete require.cache[bankImportRouteModulePath];
    server.use("/api", require(bankImportRouteModulePath).default);
    server.use(errorHandler);
    return server;
  }

  before(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("import-folder-routes"));
    await dbManager.waitUntilReady();
    container = ServiceContainer.getInstance();
    container.clearAll();
    container.initialize(dbManager);
    container.override("bankService", { getAllBanks: async () => [] });
    rewardsId = (await container.get("accountService").createAccount("Folder Rewards Card", "credit")).accountId;
    checkingId = (await container.get("accountService").createAccount("Folder Checking", "cash")).accountId;
    const mappings = container.get("csvMappingService");
    await mappings.saveMapping({ account_id: rewardsId, mapping_name: "Default", ...REWARDS_LAYOUT });
    await mappings.saveMapping({ account_id: checkingId, mapping_name: "Default", ...CHECKING_LAYOUT });
    app = createApp();
  });

  after(async function () {
    await dbManager.close();
    container.clearAll();
  });

  beforeEach(function () {
    tag++;
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "fi-fore-folder-2476-"));
  });

  afterEach(function () {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  function writeRewards(filename = "rewards-card.csv") {
    fs.writeFileSync(
      path.join(folder, filename),
      `Transaction Date,Description,Amount\n12/12/2026,FOLDER GROCER ${tag},-97.42\n12/13/2026,FOLDER FUEL ${tag},-39.85\n`,
    );
  }

  function writeChecking(filename = "checking.csv") {
    fs.writeFileSync(
      path.join(folder, filename),
      `Description,Date,Amount,Balance\nFOLDER RENT ${tag},2026-12-10,-900.00,1100.00\nFOLDER PAY ${tag},2026-12-11,2000.00,3100.00\n`,
    );
  }

  function writeUnknown() {
    fs.writeFileSync(path.join(folder, "unknown-bank.csv"), `Posted,Memo,Debit,Credit\n2026-12-09,FOLDER CAFE ${tag},4.50,\n`);
  }

  const scan = () => request(app).post("/api/bank-import/batch-folder").type("form").send({ folderPath: folder });

  it("checks each file a saved layout fits and lists one Rows check per file", async function () {
    writeRewards();
    writeChecking();

    const res = await scan();

    expect(res.status).to.equal(200);
    expect(res.headers["hx-retarget"]).to.equal("closest .import-flow");
    expect(res.text).to.contain('data-testid="import-folder-check"');
    expect(countOf(res.text, 'data-testid="import-folder-file"')).to.equal(2);
    expect(res.text).to.match(/data-testid="import-check-heading">4 new across 2 files</);
    expect(res.text).to.contain("rewards-card.csv");
    expect(res.text).to.contain("checking.csv");
    expect(res.text).to.contain("for Folder Rewards Card");
    expect(res.text).to.contain("for Folder Checking");
    expect(res.text).to.match(/data-testid="import-folder-import"[^>]*>Import 4</);
  });

  it("asks for the account of a file no saved layout fits instead of marking it Matched (#2453)", async function () {
    writeRewards();
    writeUnknown();

    const res = await scan();

    expect(res.text).to.contain('data-testid="import-step-accounts"');
    expect(res.text).to.contain("unknown-bank.csv");
    expect(res.text).to.match(/data-testid="import-folder-position">File 2 of 2</);
    expect(res.text).not.to.contain('data-testid="import-folder-check"');
    expect(res.text).not.to.contain("Matched");
  });

  it("goes on to the folder's check once the asked-for file is answered", async function () {
    writeRewards();
    writeChecking("zz-checking.csv");
    fs.writeFileSync(path.join(folder, "plain-checking.csv"), `Description,Date,Amount\nFOLDER COFFEE ${tag},2026-12-09,-4.50\n`);

    const asked = await scan();
    expect(asked.text).to.contain('data-testid="import-step-accounts"');
    expect(asked.text).to.contain("plain-checking.csv");

    const answered = await request(app)
      .post("/api/bank-import/step")
      .type("form")
      .send({ ...flowValsIn(asked.text, 'data-testid="import-step-accounts"'), to: "next", accountId: String(checkingId) });

    expect(answered.text).to.contain('data-testid="import-folder-check"');
    expect(countOf(answered.text, 'data-testid="import-folder-file"')).to.equal(3);
    expect(answered.text).to.match(/data-testid="import-check-heading">5 new across 3 files</);
  });

  it("leaves a skipped file out of the check and names it", async function () {
    writeRewards();
    writeUnknown();

    const asked = await scan();
    const skipped = await request(app)
      .post("/api/bank-import/batch-folder/skip")
      .type("form")
      .send(flowValsIn(asked.text, 'data-testid="import-step-accounts"'));

    expect(skipped.text).to.contain('data-testid="import-folder-check"');
    expect(countOf(skipped.text, 'data-testid="import-folder-file"')).to.equal(1);
    expect(skipped.text).to.match(/data-testid="import-folder-skipped"[\s\S]*unknown-bank\.csv/);
  });

  it("Change on a file's check goes back through its steps, then back to the folder's check", async function () {
    writeRewards();
    writeChecking();

    const check = await scan();
    const vals = flowValsIn(check.text, 'data-testid="import-folder-file"');
    const accounts = await request(app).post("/api/bank-import/step").type("form").send({ ...vals, to: "accounts" });
    expect(accounts.text).to.contain('data-testid="import-step-accounts"');
    expect(accounts.text).to.match(/data-testid="import-folder-position">File 1 of 2</);

    const again = await request(app)
      .post("/api/bank-import/step")
      .type("form")
      .send({ ...flowValsIn(accounts.text), to: "next", accountId: String(checkingId) });

    expect(again.text).to.contain('data-testid="import-folder-check"');
    expect(countOf(again.text, 'data-testid="import-folder-file"')).to.equal(2);
  });

  it("imports every checked file as one batch: one Undo removes exactly the folder's rows", async function () {
    writeRewards();
    writeChecking();
    const before = await dbManager.getAsync("SELECT COUNT(*) AS n FROM transactions");

    const check = await scan();
    const res = await request(app).post("/api/bank-import/batch-folder/import").type("form").send(folderValsIn(check.text));

    expect(res.status).to.equal(200);
    expect(res.text).to.match(/data-testid="import-added">4 added across 2 accounts</);
    expect(countOf(res.text, 'data-action="import-undo"')).to.equal(1);
    expect(fs.readdirSync(path.join(folder, "archive")).sort()).to.deep.equal(["checking.csv", "rewards-card.csv"]);

    const batchId = Number(res.text.match(/data-import-batch-id="(\d+)"/)[1]);
    expect(await container.get("importBatchService").undo(batchId)).to.deep.equal({ removed: 4, kept: 0 });
    const after = await dbManager.getAsync("SELECT COUNT(*) AS n FROM transactions");
    expect(after.n).to.equal(before.n);
  });

  it("imports a folder once when Import is sent twice at the same time", async function () {
    writeChecking();
    const vals = folderValsIn((await scan()).text);
    const real = container.get("folderImportService");
    let imports = 0;
    container.override("folderImportService", {
      importChecked: async (...args) => {
        imports++;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return real.importChecked(...args);
      },
    });
    try {
      const [first, second] = await Promise.all([
        request(app).post("/api/bank-import/batch-folder/import").type("form").send(vals),
        request(app).post("/api/bank-import/batch-folder/import").type("form").send(vals),
      ]);

      expect([first.status, second.status].sort()).to.deep.equal([200, 400]);
      expect(imports).to.equal(1);
    } finally {
      container.override("folderImportService", real);
    }
  });

  it("imports a row marked Import anyway in its own file", async function () {
    writeRewards();
    await request(app).post("/api/bank-import/batch-folder/import").type("form").send(folderValsIn((await scan()).text));
    writeRewards();

    const check = await scan();
    expect(check.text).to.match(/data-testid="import-check-heading">Nothing new in this file</);
    const box = check.text.match(/name="(importAnyway_\d+)" value="(\d+)"/);
    const res = await request(app)
      .post("/api/bank-import/batch-folder/import")
      .type("form")
      .send({ ...folderValsIn(check.text), [box[1]]: box[2] });

    expect(res.text).to.match(/data-testid="import-added">1 added to Folder Rewards Card</);
  });

  it("links the repeating charges the plan lacks after a folder import (#2158)", async function () {
    writeChecking();
    container.override("recurringProposalService", { proposals: async () => [{}, {}] });
    try {
      const check = await scan();
      const res = await request(app).post("/api/bank-import/batch-folder/import").type("form").send(folderValsIn(check.text));
      expect(res.text).to.contain('data-testid="import-recurring-link"');
      expect(res.text).to.contain("2 repeating charges aren't in your plan");
    } finally {
      container.clearAll();
      container.initialize(dbManager);
      container.override("bankService", { getAllBanks: async () => [] });
    }
  });

  it("asks for the folder again once its scan is no longer open", async function () {
    const res = await request(app).post("/api/bank-import/batch-folder/import").type("form").send({ flowFolder: "folder-gone" });

    expect(res.status).to.equal(400);
    expect(res.text).to.contain("This folder is no longer open. Scan it again.");
  });

  it("says so when the folder holds no CSV file", async function () {
    fs.writeFileSync(path.join(folder, "notes.txt"), "x");

    const res = await scan();

    expect(res.status).to.equal(400);
    expect(res.text).to.contain("No CSV files found in that folder.");
  });
});
