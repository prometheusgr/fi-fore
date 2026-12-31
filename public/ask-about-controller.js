/** Ask about it on a Needs Review row (#2689): open the inline form, hand the mail draft to the mail app, note the charge */

// Days and Reconciliation re-run their script tags after an htmx swap; keep the first controller.
(function () {
  if (window.AskAboutController) {
    window.AskAboutController.init();
    return;
  }

  const ROW = '[data-testid="txn-row"]';
  const FORM = '[data-testid="ask-about-form"]';

  async function fetchForm(transactionId) {
    let response;
    try {
      response = await fetch(`/api/transaction-rows/${encodeURIComponent(transactionId)}/ask`, { headers: { Accept: "text/html" } });
    } catch {
      throw new Error("couldn't reach the server");
    }
    if (!response.ok) throw new Error("server returned " + response.status);
    return response.text();
  }

  // Needs Review groups rows, so the noted row comes back by re-rendering the view, as a row edit does.
  async function refreshView() {
    const inPlace = window.CategoryViewController ? await window.CategoryViewController.refreshInPlace() : null;
    if (inPlace !== null) return inPlace;
    return window.ReconciliationController ? window.ReconciliationController.reloadView() : false;
  }

  function rowFor(transactionId) {
    return document.querySelector(`${ROW}[data-surface="needs-review"][data-transaction-id="${CSS.escape(String(transactionId))}"]`);
  }

  const AskAboutController = {
    documentEventsBound: false,

    init() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("click", (event) => this.handleClick(event));
      document.addEventListener("submit", (event) => this.handleSubmit(event));
      document.addEventListener("keydown", (event) => this.handleKeydown(event));
    },

    // The OS mail app takes it from here; the desktop's link guard lets only this shape of mailto through.
    openDraft(url) {
      window.location.href = url;
    },

    handleClick(event) {
      const button = event.target.closest && event.target.closest('[data-action="ask-about-open"], [data-action="ask-about-cancel"]');
      if (!button) return;
      event.preventDefault();
      const row = button.closest(ROW);
      if (!row) return;
      if (button.dataset.action === "ask-about-open") this.open(row);
      else this.close(row);
    },

    handleSubmit(event) {
      const form = event.target.closest && event.target.closest(FORM);
      if (!form) return;
      event.preventDefault();
      this.send(form);
    },

    handleKeydown(event) {
      if (event.key !== "Escape") return;
      const form = event.target.closest && event.target.closest(FORM);
      if (!form) return;
      event.preventDefault();
      this.close(form.closest(ROW));
    },

    // A second press while the form loads must not add a second form with the same ids.
    async open(row) {
      if (row.querySelector(FORM) || row.dataset.askOpening === "true") return;
      row.dataset.askOpening = "true";
      const actions = row.querySelector(".txn-row-actions");
      const state = row.querySelector('[data-testid="txn-row-state"]');
      try {
        state.insertAdjacentHTML("afterend", await fetchForm(row.dataset.transactionId));
      } catch (error) {
        console.error("Error opening Ask about it:", error);
        window.showPageError?.("Couldn't open Ask about it: " + error.message);
        return;
      } finally {
        delete row.dataset.askOpening;
      }
      if (actions) actions.hidden = true;
      const to = row.querySelector('[data-testid="ask-about-recipient"]');
      (to.value ? row.querySelector('[data-testid="ask-about-body"]') : to).focus();
    },

    close(row, { focus = true } = {}) {
      row.querySelector(FORM)?.remove();
      const actions = row.querySelector(".txn-row-actions");
      if (actions) actions.hidden = false;
      if (focus) row.querySelector('[data-testid="row-other"]')?.focus();
    },

    showError(form, message) {
      const alert = form.querySelector('[data-testid="ask-about-error"]');
      alert.textContent = "Couldn't open the draft: " + message;
      alert.hidden = false;
    },

    async send(form) {
      if (form.dataset.sending === "true") return;
      form.dataset.sending = "true";
      const transactionId = form.dataset.transactionId;
      const send = form.querySelector('[data-testid="ask-about-send"]');
      send.disabled = true;
      let sent;
      try {
        sent = (await window.fetchJson(`/api/transaction-rows/${encodeURIComponent(transactionId)}/ask`, {
          method: "POST",
          body: JSON.stringify({
            recipient: form.elements.recipient.value,
            subject: form.elements.subject.value,
            body: form.elements.body.value,
          }),
        })).data;
      } catch (error) {
        this.showError(form, error.message);
        form.dataset.sending = "false";
        send.disabled = false;
        return;
      }
      this.openDraft(sent.mailto);
      await this.showNote(form, transactionId);
    },

    // The note is saved and the draft is open, so a failed refresh only closes the form; the note shows on the next load.
    async showNote(form, transactionId) {
      let refreshed = false;
      try {
        refreshed = await refreshView();
      } catch (error) {
        console.error("Error refreshing Needs review after Ask about it:", error);
      }
      const row = rowFor(transactionId);
      if (!refreshed && row) this.close(row, { focus: false });
      if (form.isConnected) form.remove();
      row?.querySelector('[data-testid="row-other"]')?.focus();
    },
  };

  window.AskAboutController = AskAboutController;
  document.addEventListener("DOMContentLoaded", () => AskAboutController.init());
  document.addEventListener("htmx:afterSwap", () => AskAboutController.init());
  AskAboutController.init();
})();
