/**
 * #378: Mark as Reviewed acts without confirm() and then offers Undo.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const sinon = require("sinon");

const { reconciliationClientScript } = require("./helpers/reconciliationClientScript");
const clientScript = reconciliationClientScript();

const needsReviewHtml = `
  <div class="reconciliation-container" data-recon-month="2026-01">
    <div id="needs-review-section">
      <div class="section-header"></div>
      <input type="checkbox" class="forecast-checkbox" data-forecast-id="1" checked>
      <input type="checkbox" class="transaction-checkbox" data-transaction-id="2" checked>
    </div>
  </div>
`;

const undoNoticeScript = fs.readFileSync(path.join(process.cwd(), "public", "undo-notice.js"), "utf8");

function loadClient() {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${needsReviewHtml}</body></html>`, {
    runScripts: "dangerously",
    url: "http://localhost/",
  });
  const { window } = dom;
  window.fetch = async function () {};
  const fetchStub = sinon.stub(window, "fetch");
  const confirmStub = sinon.stub(window, "confirm").returns(false);
  sinon.stub(window.console, "error");
  window.eval(undoNoticeScript);
  const script = window.document.createElement("script");
  script.textContent = clientScript;
  window.document.body.appendChild(script);
  const reloadStub = sinon.stub(window.ReconciliationController, "reloadView").resolves(true);
  return { window, fetchStub, confirmStub, reloadStub };
}

const ok = (data) => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: { get: () => "application/json" },
  json: async () => ({ success: true, data }),
});

const markedBoth = {
  message: "Marked 2 items as reviewed",
  changed_forecast_occurrences: [{ forecast_id: 1, occurrence_month: "2026-01" }],
  changed_transaction_ids: [2],
};

const notice = (window) =>
  window.document.querySelector('#needs-review-section [data-testid="undo-notice"]');

describe("Mark as Reviewed offers Undo (#378)", function () {
  afterEach(function () {
    sinon.restore();
  });

  it("marks without a confirm dialog and shows Undo after the reload", async function () {
    const { window, fetchStub, confirmStub, reloadStub } = loadClient();
    fetchStub.resolves(ok(markedBoth));

    await window.markSelectedAsReviewed("2026-01");

    expect(confirmStub.called).to.equal(false);
    expect(reloadStub.calledOnce).to.equal(true);

    const el = notice(window);
    expect(el.className).to.equal("alert alert-info undo-notice");
    expect(el.getAttribute("role")).to.equal("status");
    expect(el.textContent).to.include("Marked 2 items as reviewed");
    const undo = el.querySelector('button[data-action="undo"]');
    expect(undo.textContent).to.equal("Undo");
    expect(window.document.activeElement).to.equal(undo);
  });

  it("shows no notice, then or later, when the reload fails (#443)", async function () {
    const { window, fetchStub, reloadStub } = loadClient();
    fetchStub.resolves(ok(markedBoth));
    reloadStub.resolves(false);

    await window.markSelectedAsReviewed("2026-01");

    expect(notice(window)).to.equal(null);
    expect(window.document.querySelector('[data-testid="needs-review-error"]').textContent).to.include(
      "didn't refresh",
    );
  });

  it("Undo returns exactly the marked items to Needs Review", async function () {
    const { window, fetchStub, reloadStub } = loadClient();
    fetchStub.resolves(ok(markedBoth));
    await window.markSelectedAsReviewed("2026-01");

    fetchStub.resetHistory();
    fetchStub.resolves(ok({ message: "Returned 2 items to Needs Review" }));
    notice(window).querySelector('[data-action="undo"]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const [url, init] = fetchStub.firstCall.args;
    expect(url).to.equal("/api/reconciliation/data/bulk-unmark-reviewed");
    expect(JSON.parse(init.body)).to.deep.equal({
      forecast_occurrences: [{ forecast_id: 1, occurrence_month: "2026-01" }],
      transaction_ids: [2],
      month: "2026-01",
    });
    expect(reloadStub.calledTwice).to.equal(true);
  });

  it("Undo carries only the rows the request changed (#416)", async function () {
    const { window, fetchStub } = loadClient();
    fetchStub.resolves(
      ok({
        message: "Marked 1 item as reviewed",
        changed_forecast_occurrences: [],
        changed_transaction_ids: [2],
      }),
    );
    await window.markSelectedAsReviewed("2026-01");

    fetchStub.resetHistory();
    fetchStub.resolves(ok({ message: "Returned 1 item to Needs Review" }));
    notice(window).querySelector('[data-action="undo"]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(JSON.parse(fetchStub.firstCall.args[1].body)).to.deep.equal({
      forecast_occurrences: [],
      transaction_ids: [2],
      month: "2026-01",
    });
  });

  it("offers no Undo when the request changed nothing (#416)", async function () {
    const { window, fetchStub } = loadClient();
    fetchStub.resolves(
      ok({
        message: "Marked 0 items as reviewed",
        changed_forecast_occurrences: [],
        changed_transaction_ids: [],
      }),
    );

    await window.markSelectedAsReviewed("2026-01");

    expect(notice(window)).to.equal(null);
  });
});
