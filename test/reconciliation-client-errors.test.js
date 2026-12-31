/**
 * Reconciliation fetches show a readable inline error, never a JSON parse
 * error or a lost server message (#351).
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const sinon = require("sinon");

const { reconciliationClientScript } = require("./helpers/reconciliationClientScript");
const clientScript = reconciliationClientScript();

const FORECAST_ID = 7;

const pageHtml = `
  <div class="reconciliation-container">
    <div id="needs-review-section">
      <div class="section-header"></div>
      <div class="delay-edit" id="delay-edit-f-${FORECAST_ID}">
        <input type="month" id="delay-month-${FORECAST_ID}" value="2026-02">
        <input type="text" id="delay-reason-${FORECAST_ID}" value="">
      </div>
      <div class="cancel-edit" id="cancel-edit-f-${FORECAST_ID}">
        <input type="radio" name="cancel-scope-${FORECAST_ID}" value="this-month" checked>
      </div>
    </div>
    <div class="category-notes-edit" id="notes-edit-n1">
      <textarea id="notes-textarea-n1">Some notes</textarea>
    </div>
  </div>
  <div id="match-modal" class="modal active">
    <div class="match-modal-body">
      <select id="match-modal-select"><option value="">Loading...</option></select>
    </div>
  </div>
`;

function loadClient() {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${pageHtml}</body></html>`, {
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
  sinon.stub(window.ReconciliationController, "reloadView").resolves(true);
  return { window, fetchStub, alertStub };
}

const htmlPage = (status, statusText) => ({
  ok: false,
  status,
  statusText,
  headers: { get: () => "text/html; charset=utf-8" },
  json: async () => {
    throw new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON");
  },
});

const jsonBody = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: status === 500 ? "Internal Server Error" : "Bad Request",
  headers: { get: () => "application/json; charset=utf-8" },
  json: async () => body,
});

const standardError = (message) => ({
  success: false,
  error: { message, code: "VALIDATION_ERROR" },
});

function inlineErrorIn(window, selector) {
  const el = window.document.querySelector(
    `${selector} [data-testid="reconciliation-error"]`,
  );
  if (el) {
    expect(el.className).to.equal("alert alert-error");
    expect(el.getAttribute("role")).to.equal("alert");
  }
  return el && el.textContent;
}

describe("Reconciliation client errors (#351)", function () {
  afterEach(function () {
    sinon.restore();
  });

  it("remove match: an HTML 404 reports the status inline", async function () {
    const { window, fetchStub, alertStub } = loadClient();
    fetchStub.resolves(htmlPage(404, "Not Found"));

    await window.removeMatch(5);

    expect(inlineErrorIn(window, ".reconciliation-container")).to.equal(
      "Couldn't remove match: server returned 404 Not Found",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("create match: shows the server's error.message", async function () {
    const { window, fetchStub, alertStub } = loadClient();
    fetchStub.resolves(jsonBody(400, standardError("Transaction already matched")));

    await window.createMatch(FORECAST_ID, 3);

    expect(inlineErrorIn(window, ".reconciliation-container")).to.equal(
      "Couldn't create match: Transaction already matched",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("delay: shows the server's error.message in the delay form", async function () {
    const { window, fetchStub, alertStub } = loadClient();
    fetchStub.resolves(jsonBody(400, standardError("toMonth must be after fromMonth")));

    await window.confirmDelay(FORECAST_ID, "2026-01");

    expect(inlineErrorIn(window, `#delay-edit-f-${FORECAST_ID}`)).to.equal(
      "Couldn't delay plan item: toMonth must be after fromMonth",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("delay: a missing target month is reported inline, not with alert()", async function () {
    const { window, alertStub } = loadClient();
    window.document.getElementById(`delay-month-${FORECAST_ID}`).value = "";

    await window.confirmDelay(FORECAST_ID, "2026-01");

    expect(inlineErrorIn(window, `#delay-edit-f-${FORECAST_ID}`)).to.equal(
      "Select a target month.",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("cancel: a non-2xx JSON body without success reports the status", async function () {
    const { window, fetchStub, alertStub } = loadClient();
    fetchStub.resolves(jsonBody(500, {}));

    await window.confirmCancel(FORECAST_ID, "2026-01");

    expect(inlineErrorIn(window, `#cancel-edit-f-${FORECAST_ID}`)).to.equal(
      "Couldn't cancel plan item: server returned 500 Internal Server Error",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("category notes: an HTML 500 is reported in the notes editor", async function () {
    const { window, fetchStub, alertStub } = loadClient();
    fetchStub.resolves(htmlPage(500, "Internal Server Error"));

    await window.saveCategoryNotes("n1", "Groceries", "2026-01");

    expect(inlineErrorIn(window, "#notes-edit-n1")).to.equal(
      "Couldn't save notes: server returned 500 Internal Server Error",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("match modal: an empty selection is reported in the modal", async function () {
    const { window, alertStub } = loadClient();

    await window.confirmModalMatch();

    expect(inlineErrorIn(window, ".match-modal-body")).to.equal(
      "Select an item to match.",
    );
    expect(alertStub.called).to.equal(false);
  });

  it("an unreachable server reads as such", async function () {
    const { window, fetchStub } = loadClient();
    fetchStub.rejects(new TypeError("Failed to fetch"));

    await window.removeMatch(5);

    expect(inlineErrorIn(window, ".reconciliation-container")).to.equal(
      "Couldn't remove match: couldn't reach the server",
    );
  });
});

describe("Delay form built on first use (#592)", function () {
  afterEach(function () {
    sinon.restore();
  });

  it("builds the delay form from the button's month and shows it", function () {
    const { window } = loadClient();
    const doc = window.document;
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<table><tr><td><div class="manual-match-container"><div class="manual-match-display" id="match-display-f-9"></div></div></td></tr></table>',
    );

    window.showDelayOptions(9, undefined, "2026-12");

    const form = doc.getElementById("delay-edit-f-9");
    expect(form.style.display).to.equal("block");
    const month = doc.getElementById("delay-month-9");
    expect(month.value).to.equal("2027-01");
    expect(month.min).to.equal("2027-01");
    const confirm = form.querySelector('[data-action="confirm-delay"]');
    expect(confirm.dataset.forecastId).to.equal("9");
    expect(confirm.dataset.month).to.equal("2026-12");
    window.showDelayOptions(9, undefined, "2026-12");
    expect(doc.querySelectorAll("#delay-edit-f-9")).to.have.length(1);
  });

  it("scopes a delayed-in occurrence's form ids and buttons", function () {
    const { window } = loadClient();
    const doc = window.document;
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<table><tr><td><div class="manual-match-container"><div class="manual-match-display" id="match-display-f-9-2026-10"></div></div></td></tr></table>',
    );

    window.showDelayOptions(9, "2026-10", "2026-11");

    expect(doc.getElementById("delay-month-9-2026-10")).to.not.equal(null);
    const cancel = doc.querySelector('#delay-edit-f-9-2026-10 [data-action="cancel-delay"]');
    expect(cancel.dataset.occurrenceMonth).to.equal("2026-10");
  });
});
