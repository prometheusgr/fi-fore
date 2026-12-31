/**
 * Bulk mark-as-reviewed reaches the real mounted endpoint (#346).
 *
 * Captures the URL public/reconciliation-controller.js actually fetches and replays it
 * against src/server.ts's app, so a client URL that drifts from the router's
 * mount point (/api/reconciliation/data) fails here instead of as an HTML 404.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const sinon = require("sinon");
const request = require("supertest");

const { reconciliationClientScript } = require("./helpers/reconciliationClientScript");
const clientScript = reconciliationClientScript();

function loadClient(bodyHtml) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${bodyHtml}</body></html>`, {
    runScripts: "dangerously",
    url: "http://localhost/",
  });
  const { window } = dom;
  window.fetch = async function () {};
  const fetchStub = sinon.stub(window, "fetch");
  const alertStub = sinon.stub(window, "alert");
  sinon.stub(window, "confirm").returns(true);
  sinon.stub(window.console, "error");
  const script = window.document.createElement("script");
  script.textContent = clientScript;
  window.document.body.appendChild(script);
  const reloadStub = sinon.stub(window.ReconciliationController, "reloadView").resolves(true);
  return { window, fetchStub, alertStub, reloadStub };
}

const needsReviewHtml = (checkboxes) => `
  <div id="needs-review-section">
    <div class="section-header"></div>
    ${checkboxes}
  </div>
`;
const selectedItemsHtml = needsReviewHtml(`
  <input type="checkbox" class="forecast-checkbox" data-forecast-id="1" checked>
  <input type="checkbox" class="transaction-checkbox" data-transaction-id="1" checked>
`);

function inlineError(window) {
  return window.document.querySelector(
    '#needs-review-section [data-testid="needs-review-error"]',
  );
}

describe("Reconciliation bulk mark-as-reviewed (#346)", function () {
  this.timeout(15000);

  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `bulk-mark-reviewed-${process.pid}-${Date.now()}`,
  );
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, dbManager, previousTestDbPath;

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");

    // Parallel mocha workers reuse processes; drop any server.ts graph bound to another file's DB.
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();

    await dbManager.runAsync(
      `INSERT INTO forecasts (id, category, amount, frequency, target_month)
       VALUES (1, 'Groceries', -100, 'monthly', '2026-01')`,
    );
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category)
       VALUES (1, '2026-01-05', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Grocer', -95, 'Groceries')`,
    );
  });

  after(async function () {
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  afterEach(function () {
    sinon.restore();
  });

  it("POSTs to a URL the real app answers with JSON success", async function () {
    const { window, fetchStub } = loadClient(selectedItemsHtml);
    fetchStub.resolves({
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({ success: true }),
    });

    await window.markSelectedAsReviewed("2026-01");

    expect(fetchStub.calledOnce).to.equal(true);
    const [url, init] = fetchStub.firstCall.args;
    const res = await request(app)
      .post(url)
      .set("Content-Type", "application/json")
      .send(init.body);

    expect(res.status).to.equal(200);
    expect(res.headers["content-type"]).to.match(/application\/json/);
    expect(res.body).to.have.property("success", true);
    const forecastReview = await dbManager.getAsync(
      "SELECT month, reviewed_date FROM forecast_reviews WHERE forecast_id = 1",
    );
    const transaction = await dbManager.getAsync(
      "SELECT reviewed, reviewed_date FROM transactions WHERE id = 1",
    );
    expect(forecastReview.month).to.equal("2026-01");
    expect(forecastReview.reviewed_date).to.be.a("string");
    expect(transaction.reviewed).to.equal(1);
    expect(transaction.reviewed_date).to.be.a("string");
  });

  it("refreshes the view after a successful mark", async function () {
    const { window, fetchStub, alertStub, reloadStub } =
      loadClient(selectedItemsHtml);
    fetchStub.resolves({
      ok: true,
      headers: { get: () => "application/json; charset=utf-8" },
      json: async () => ({
        success: true,
        data: { changed_forecast_occurrences: [], changed_transaction_ids: [] },
      }),
    });

    await window.markSelectedAsReviewed("2026-01");

    expect(reloadStub.calledOnce).to.equal(true);
    expect(alertStub.called).to.equal(false);
  });

  it("shows a readable error when the server answers with HTML", async function () {
    const { window, fetchStub, alertStub, reloadStub } =
      loadClient(selectedItemsHtml);
    fetchStub.resolves({
      ok: false,
      status: 404,
      statusText: "Not Found",
      headers: { get: () => "text/html; charset=utf-8" },
      json: async () => {
        throw new SyntaxError(
          `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`,
        );
      },
    });

    await window.markSelectedAsReviewed("2026-01");

    expect(reloadStub.called).to.equal(false);
    expect(alertStub.called).to.equal(false);
    const error = inlineError(window);
    expect(error.className).to.equal("alert alert-error");
    expect(error.getAttribute("role")).to.equal("alert");
    const message = error.textContent;
    expect(message).to.include("404");
    expect(message).to.not.include("Unexpected token");
    expect(message).to.not.include("JSON");
  });

  it("shows the server's error message from the standard error shape", async function () {
    const { window, fetchStub, alertStub } = loadClient(selectedItemsHtml);
    fetchStub.resolves({
      ok: false,
      status: 400,
      statusText: "Bad Request",
      headers: { get: () => "application/json" },
      json: async () => ({
        success: false,
        error: { message: "At least one forecast or transaction ID must be provided" },
      }),
    });

    await window.markSelectedAsReviewed("2026-01");

    expect(alertStub.called).to.equal(false);
    expect(inlineError(window).textContent).to.include(
      "At least one forecast or transaction ID must be provided",
    );
  });

  it("asks for a selection inline when nothing is selected", async function () {
    const { window, fetchStub, alertStub } = loadClient(needsReviewHtml(""));

    await window.markSelectedAsReviewed("2026-01");

    expect(fetchStub.called).to.equal(false);
    expect(alertStub.called).to.equal(false);
    expect(inlineError(window).textContent).to.equal(
      "Select items to mark as reviewed.",
    );
  });

  it("clears a previous error when the user retries", async function () {
    const { window, fetchStub } = loadClient(selectedItemsHtml);
    fetchStub.onFirstCall().rejects(new Error("network down"));
    fetchStub.onSecondCall().returns(new Promise(() => {}));

    await window.markSelectedAsReviewed("2026-01");
    expect(inlineError(window)).to.not.equal(null);

    window.markSelectedAsReviewed("2026-01");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inlineError(window)).to.equal(null);
  });

  it("every reconciliation data fetch in the client targets the router's mount point", function () {
    const fetchUrls = [
      ...clientScript.matchAll(/fetchJson\(\s*"(\/api\/reconciliation[^"]*)"/g),
    ].map((m) => m[1]);

    expect(fetchUrls).to.not.be.empty;
    for (const url of fetchUrls) {
      expect(url, url).to.match(/^\/api\/reconciliation\/data\//);
    }
  });
});
