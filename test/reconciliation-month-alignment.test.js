// Find Match is a createModal() dialog that asks the month and account-type questions inside itself, never with confirm() (#1546).

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const sinon = require("sinon");
const { generateMatchModal } = require("../dist/views/reconciliation/shared/ManualMatchControls");

const { reconciliationClientScript } = require("./helpers/reconciliationClientScript");
const clientScript = reconciliationClientScript();

const json = (data) => ({
  ok: true,
  status: 200,
  headers: { get: () => "application/json; charset=utf-8" },
  json: async () => ({ success: true, data }),
});

const NO_MONTH = { needsAlignment: false, forecastMonth: "2025-08", transactionMonth: "2025-08", forecastFrequency: "monthly", forecastCategory: "Groceries" };
const YEARLY_MOVED = { needsAlignment: true, forecastMonth: "2025-01", transactionMonth: "2025-08", forecastFrequency: "yearly", forecastCategory: "Amazon Prime" };
const SAME_ACCOUNT = { needsAlignment: false, forecastAccountType: "cash", transactionAccountType: "cash", forecastCategory: "Amazon Prime" };
const OTHER_ACCOUNT = { needsAlignment: true, forecastAccountType: "cash", transactionAccountType: "credit", forecastCategory: "Amazon Prime" };

function loadClient(alignment) {
  const dom = new JSDOM(
    `<!DOCTYPE html><html><body><div class="reconciliation-container"></div>
      <button type="button" id="opener">Find Match</button>${generateMatchModal()}</body></html>`,
    { runScripts: "dangerously", url: "http://localhost/" },
  );
  const { window } = dom;
  window.fetch = async function () {};
  window.FormatMoney = { format: (n) => String(n) };
  const fetchStub = sinon.stub(window, "fetch").callsFake(async (url) => {
    if (url.includes("/available-matches")) return json({ items: [] });
    if (url.includes("/check-alignment")) {
      if (alignment instanceof Error) throw alignment;
      return json(alignment);
    }
    return json({});
  });
  const confirmStub = sinon.stub(window, "confirm").returns(true);
  sinon.stub(window.console, "error");
  sinon.stub(window.console, "log");
  const script = window.document.createElement("script");
  script.textContent = clientScript;
  window.document.body.appendChild(script);
  sinon.stub(window.ReconciliationController, "reloadView").resolves(true);
  return { window, doc: window.document, fetchStub, confirmStub };
}

async function openAndPick(window, type = "forecast") {
  const opener = window.document.getElementById("opener");
  await window.openMatchModal(type, type === "forecast" ? 456 : 123, "2025-01", opener);
  const select = window.document.getElementById("match-modal-select");
  select.innerHTML = `<option value="${type === "forecast" ? 123 : 456}">Pick</option>`;
  select.value = select.options[0].value;
}

const matchBody = (fetchStub) => {
  const call = fetchStub.getCalls().find((c) => c.args[0] === "/api/reconciliation/data/match");
  return call ? JSON.parse(call.args[1].body) : null;
};
const modal = (doc) => doc.getElementById("match-modal");
const step = (doc) => doc.querySelector('[data-testid="match-modal-alignment"]');

describe("Find Match dialog (#1546)", function () {
  afterEach(function () {
    sinon.restore();
  });

  describe("markup", function () {
    const html = generateMatchModal();

    it("is built on createModal(), not a hand-built overlay", function () {
      expect(html).to.match(/id="match-modal" class="modal /);
      expect(html).to.include('class="modal-content"');
      expect(html).to.not.include("match-modal-overlay");
    });

    it("keeps Match and Cancel wired to the controller", function () {
      expect(html).to.match(/class="btn btn-primary"[^>]*data-action="confirm-modal-match"/);
      expect(html.match(/data-action="close-match-modal"/g)).to.have.length(2);
    });

    it("holds an alignment step, hidden until a match needs it", function () {
      expect(html).to.match(/data-testid="match-modal-alignment"[^>]*hidden/);
    });
  });

  describe("open and close", function () {
    it("opens as an active modal and closes on Escape and the overlay, returning focus to the opener", async function () {
      const { window, doc } = loadClient(NO_MONTH);
      await openAndPick(window);
      expect(modal(doc).classList.contains("active")).to.equal(true);

      doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(modal(doc).classList.contains("active")).to.equal(false);
      expect(doc.activeElement.id).to.equal("opener");

      await openAndPick(window);
      modal(doc).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      expect(modal(doc).classList.contains("active")).to.equal(false);
    });
  });

  describe("alignment questions", function () {
    it("asks to move a yearly forecast's month inside the dialog, not with confirm()", async function () {
      const { window, doc, fetchStub, confirmStub } = loadClient({ ...YEARLY_MOVED, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);

      await window.confirmModalMatch();

      expect(confirmStub.called).to.equal(false);
      expect(matchBody(fetchStub)).to.equal(null);
      expect(modal(doc).classList.contains("active")).to.equal(true);
      expect(step(doc).hidden).to.equal(false);
      expect(step(doc).textContent).to.include("Amazon Prime").and.include("August 2025").and.include("January 2025");
      expect(doc.querySelector('[name="align-month"]')).to.not.equal(null);
      expect(doc.querySelector('[name="align-account-type"]')).to.equal(null);
    });

    it("moves the month when the box is ticked, then closes", async function () {
      const { window, doc, fetchStub } = loadClient({ ...YEARLY_MOVED, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);
      await window.confirmModalMatch();
      doc.querySelector('[name="align-month"]').checked = true;

      await window.confirmModalMatch();

      expect(matchBody(fetchStub)).to.include({ forecastItemId: 456, transactionId: 123, updateForecastMonth: true, updateAccountType: false });
      expect(modal(doc).classList.contains("active")).to.equal(false);
    });

    it("keeps the forecast as it is when the box is left clear", async function () {
      const { window, fetchStub } = loadClient({ ...YEARLY_MOVED, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);
      await window.confirmModalMatch();

      await window.confirmModalMatch();

      expect(matchBody(fetchStub)).to.include({ updateForecastMonth: false, updateAccountType: false });
    });

    it("asks about the account type for a match from the transaction side", async function () {
      const { window, doc, fetchStub, confirmStub } = loadClient({ ...NO_MONTH, accountTypeAlignment: OTHER_ACCOUNT });
      await openAndPick(window, "transaction");
      await window.confirmModalMatch();

      expect(confirmStub.called).to.equal(false);
      expect(step(doc).textContent).to.include("Credit").and.include("Cash");
      doc.querySelector('[name="align-account-type"]').checked = true;
      await window.confirmModalMatch();

      expect(matchBody(fetchStub)).to.include({ forecastItemId: 456, transactionId: 123, updateForecastMonth: false, updateAccountType: true });
    });

    it("matches at once when nothing needs aligning", async function () {
      const { window, doc, fetchStub } = loadClient({ ...NO_MONTH, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);

      await window.confirmModalMatch();

      expect(step(doc).hidden).to.equal(true);
      expect(matchBody(fetchStub)).to.include({ updateForecastMonth: false, updateAccountType: false });
    });

    it("matches without alignment when the check fails", async function () {
      const { window, fetchStub } = loadClient(new Error("Network error"));
      await openAndPick(window);

      await window.confirmModalMatch();

      expect(matchBody(fetchStub)).to.include({ updateForecastMonth: false, updateAccountType: false });
    });

    it("drops the pick when the dialog closes while the check runs", async function () {
      const { window, doc, fetchStub } = loadClient({ ...NO_MONTH, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);

      const pending = window.confirmModalMatch();
      expect(doc.querySelector('[data-testid="match-modal-submit"]').disabled).to.equal(true);
      window.closeMatchModal();
      await pending;

      expect(matchBody(fetchStub)).to.equal(null);
      expect(doc.querySelector('[data-testid="match-modal-submit"]').disabled).to.equal(false);
    });

    it("a check left running from a closed dialog neither blocks nor unlocks the next one", async function () {
      const { window, doc, fetchStub } = loadClient({ ...NO_MONTH, accountTypeAlignment: SAME_ACCOUNT });
      let releaseStale;
      const staleAnswer = new Promise((resolve) => (releaseStale = resolve));
      let checks = 0;
      fetchStub.callsFake(async (url) => {
        if (url.includes("/check-alignment") && ++checks === 1) await staleAnswer;
        if (url.includes("/available-matches")) return json({ items: [] });
        return json({ ...NO_MONTH, accountTypeAlignment: SAME_ACCOUNT });
      });
      await openAndPick(window);
      const stale = window.confirmModalMatch();
      window.closeMatchModal();
      await openAndPick(window);
      const submit = doc.querySelector('[data-testid="match-modal-submit"]');
      expect(submit.disabled).to.equal(false);

      let releaseFresh;
      const freshAnswer = new Promise((resolve) => (releaseFresh = resolve));
      fetchStub.callsFake(async (url) => {
        if (url.includes("/check-alignment")) await freshAnswer;
        return json(url.includes("/check-alignment") ? { ...NO_MONTH, accountTypeAlignment: SAME_ACCOUNT } : {});
      });
      const fresh = window.confirmModalMatch();
      releaseStale();
      await stale;
      expect(submit.disabled).to.equal(true);
      releaseFresh();
      await fresh;

      expect(fetchStub.getCalls().filter((c) => c.args[0] === "/api/reconciliation/data/match")).to.have.length(1);
    });

    it("offers to set a month when the forecast has none", async function () {
      const { window, doc } = loadClient({ ...YEARLY_MOVED, forecastMonth: null, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);
      await window.confirmModalMatch();

      expect(step(doc).textContent).to.include('Set this plan item "Amazon Prime" to August 2025').and.include("no month yet");
    });

    it("opens fresh on the picker after a cancelled alignment step", async function () {
      const { window, doc, fetchStub } = loadClient({ ...YEARLY_MOVED, accountTypeAlignment: SAME_ACCOUNT });
      await openAndPick(window);
      await window.confirmModalMatch();
      window.closeMatchModal();

      await openAndPick(window);

      expect(step(doc).hidden).to.equal(true);
      expect(doc.getElementById("match-modal-select").closest("[hidden]")).to.equal(null);
      expect(matchBody(fetchStub)).to.equal(null);
    });
  });

  describe("inline Confirm on a Needs Review suggestion (#1579)", function () {
    const confirmInline = (window) =>
      window.confirmInlineMatch(456, 123, "2025-08", null, window.document.getElementById("opener"));

    it("asks both questions in the dialog's alignment step, never with confirm()", async function () {
      const { window, doc, fetchStub, confirmStub } = loadClient({ ...YEARLY_MOVED, accountTypeAlignment: OTHER_ACCOUNT });

      await confirmInline(window);

      expect(confirmStub.called).to.equal(false);
      expect(matchBody(fetchStub)).to.equal(null);
      expect(modal(doc).classList.contains("active")).to.equal(true);
      expect(step(doc).hidden).to.equal(false);
      expect(doc.querySelector('[name="align-month"]')).to.not.equal(null);
      expect(doc.querySelector('[name="align-account-type"]')).to.not.equal(null);
      expect(doc.querySelector(".match-modal-picker").hidden).to.equal(true);
    });

    it("matches the suggestion with the answers given", async function () {
      const { window, doc, fetchStub } = loadClient({ ...YEARLY_MOVED, accountTypeAlignment: OTHER_ACCOUNT });
      await confirmInline(window);
      doc.querySelector('[name="align-month"]').checked = true;

      await window.confirmModalMatch();

      expect(matchBody(fetchStub)).to.include({ forecastItemId: 456, transactionId: 123, updateForecastMonth: true, updateAccountType: false });
      expect(modal(doc).classList.contains("active")).to.equal(false);
    });

    it("matches at once, without the dialog, when nothing needs aligning", async function () {
      const { window, doc, fetchStub } = loadClient({ ...NO_MONTH, accountTypeAlignment: SAME_ACCOUNT });

      await confirmInline(window);

      expect(matchBody(fetchStub)).to.include({ forecastItemId: 456, transactionId: 123, updateForecastMonth: false, updateAccountType: false });
      expect(modal(doc).classList.contains("active")).to.equal(false);
    });
  });
});
