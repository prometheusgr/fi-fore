const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { readWorkbook } = require("./helpers/readXlsx");

const SAMPLE_ACCOUNT = "Everyday Checking";

describe("sample household on the desktop server", () => {
  const sandbox = path.join(process.cwd(), "test", "data", `sample-server-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let previous;
  let server;
  let base;

  function reloadServer() {
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    return require("../dist/server");
  }

  before(async () => {
    fs.mkdirSync(sandbox, { recursive: true });
    previous = { NODE_ENV: process.env.NODE_ENV, TEST_DB_PATH: process.env.TEST_DB_PATH };
    process.env.NODE_ENV = "test";
    process.env.TEST_DB_PATH = path.join(sandbox, "desktop.sqlite");
    const { app } = reloadServer();
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server.close();
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.closeAll();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  const get = async (urlPath) => (await fetch(`${base}${urlPath}`, { headers: { "HX-Request": "true" } })).text();
  const post = (urlPath) => fetch(`${base}${urlPath}`, { method: "POST", redirect: "manual" });

  it("offers the sample on first run, as its one primary button (#2298)", async () => {
    const html = await get("/first-run");
    expect(html).to.include('data-testid="first-run-sample"');
    expect(html.match(/btn btn-primary"[^>]*>\s*[^<]*/g).map((b) => b.split(">")[1].trim())).to.deep.equal(["Explore the sample"]);
  });

  it("offers Open sample household on Setup", async () => {
    const html = await get("/api/setup");
    expect(html).to.include('data-testid="sample-open"');
    expect(html).to.not.include('data-testid="sample-close"');
  });

  it("opens How fi-fore works at any time, without finishing first run (#2298)", async () => {
    const html = await get("/api/how-it-works");
    expect(html).to.include('data-testid="how-it-works"');
    expect(html).to.include('data-testid="first-run-connect-link"');
    expect(html).to.not.include('data-testid="simplefin-mapping"');
    expect(await get("/first-run")).to.include('data-testid="start-page"');
  });

  it("serves every page from the sample while it is open, and the real data after", async () => {
    const opened = await post("/api/sample/open");
    expect(opened.status).to.equal(303);

    expect(await get("/api/accounts")).to.include(SAMPLE_ACCOUNT);
    expect(await get("/api/how-it-works")).to.not.include('data-testid="first-run-sample"');
    const days = await get("/days");
    expect(days).to.include('data-testid="days-tab-cash"');
    expect(days).to.include('data-testid="sample-banner"');
    expect(days).to.include("Sample household: nothing here is real");
    expect(await get("/api/accounts")).to.include('data-testid="sample-banner"');
    const backup = await get("/api/backup");
    expect(backup).to.include("desktop.sqlite");
    expect(backup).to.not.include("desktop.sample.sqlite");
    const workbook = readWorkbook(Buffer.from(await (await fetch(`${base}/api/export/workbook`)).arrayBuffer()));
    expect(workbook.sheets.Transactions.rows, "Download as Excel exports the household's own data (#1302)").to.have.length(1);
    const setup = await get("/api/setup");
    expect(setup).to.include('data-testid="sample-reset"');
    expect(setup).to.include('data-testid="sample-close"');

    expect((await post("/api/sample/close")).status).to.equal(303);
    expect(await get("/api/accounts")).to.not.include(SAMPLE_ACCOUNT);
    expect(await get("/api/accounts")).to.not.include('data-testid="sample-banner"');
    expect(fs.existsSync(path.join(sandbox, "desktop.sample.sqlite"))).to.equal(true);
  });

  it("Import treats the sample's bank as SimpleFIN-connected, as the sidebar does, and doesn't sync it (#2456)", async () => {
    await post("/api/sample/open");
    try {
      const html = await get("/api/import");
      expect(html).to.include('data-testid="import-hub-connected"');
      expect(html).to.not.include('data-testid="import-option-sync-action"');
      expect(html).to.match(/data-testid="import-hub-sync-now"[^>]*disabled/);
      expect(html).to.include("The sample household doesn't sync with SimpleFIN.");
      const sidebar = await get("/api/account-summary");
      expect(sidebar).to.match(/data-testid="sync-box-headline">[\s\S]*?SimpleFIN (last )?synced/);
    } finally {
      await post("/api/sample/close");
    }
  });

  it("the sample's SimpleFIN can't be synced, managed or disconnected (#2456)", async () => {
    await post("/api/sample/open");
    try {
      for (const path of ["/api/live-connections/simplefin/sync", "/api/live-connections/simplefin/disconnect"]) {
        expect((await post(path)).status, path).to.equal(409);
      }
      const accounts = await fetch(`${base}/api/live-connections/simplefin/accounts`, { headers: { "HX-Request": "true" } });
      expect(accounts.status).to.equal(409);
      const page = await get("/api/live-connections");
      expect(page).to.not.include('data-testid="simplefin-disconnect"');
      expect(page).to.not.include('data-testid="simplefin-manage"');
      const hub = await get("/api/import");
      expect(hub).to.not.include('data-testid="import-hub-manage"');
      expect(hub).to.match(/class="[^"]*btn-primary[^"]*import-file-button|import-file-button[^"]*btn-primary/);
    } finally {
      await post("/api/sample/close");
    }
  });
});
