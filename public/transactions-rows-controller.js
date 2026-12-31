/** Transactions page list: labels, delete, pages, the highlighted leg, and row actions reloading in place (#2428) */

// The view's script tag re-runs after an htmx swap; keep the first controller.
(function () {
  if (window.TransactionRowsController) {
    window.TransactionRowsController.init();
    return;
  }

  const ROOT = '[data-controller="transaction-rows"]';
  const RESULTS = "txn-results";

  const TransactionRowsController = {
    documentEventsBound: false,

    // Delegated from document: the rule controller swaps #transactions-data without an htmx event.
    init() {
      this.showHighlighted();
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("click", (event) => {
        const action = event.target.closest(`${ROOT} [data-action]`);
        if (action) this.handleAction(action.dataset.action, action.dataset);
      });
      document.addEventListener("keydown", (event) => this.handleKeydown(event));
      // A row action from reconciliation-controller.js reloads just this list, so the reader keeps their place.
      document.addEventListener("reconciliation:reload", (event) => {
        if (!document.querySelector(ROOT)) return;
        event.preventDefault();
        event.detail.pending = this.refreshList();
      });
      // A rule that refiles rows changes the Show counts and range line too, so the whole results area reloads.
      document.addEventListener("category-rules:rows-changed", (event) => {
        if (!document.querySelector(ROOT)) return;
        event.detail.pending = this.refreshList();
      });
    },

    handleAction(name, data) {
      switch (name) {
        case "txn-page":
          return window.loadTransactionsPage(Number(data.page));
        case "row-delete":
          return window.confirmDeleteTransaction(Number(data.transactionId), data.description, data.date);
        case "row-edit-labels":
          return this.setLabelsEditing(data.transactionId, true);
        case "row-cancel-labels":
          return this.setLabelsEditing(data.transactionId, false);
        case "row-save-labels":
          return this.saveLabels(data.transactionId, "own");
        case "row-plan-labels":
          return this.saveLabels(data.transactionId, "plan");
      }
    },

    // The Show counts and range line move with the rows; focus stays on the row the action came from.
    async refreshList() {
      const focusedRow = document.activeElement?.closest?.('[data-testid="txn-row"]')?.dataset.transactionId;
      try {
        const response = await fetch(window.location.pathname + window.location.search);
        if (!response.ok) throw new Error("HTTP " + response.status);
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const fresh = page.getElementById(RESULTS);
        const current = document.getElementById(RESULTS);
        if (!fresh || !current) throw new Error("Transaction list not found");
        current.replaceWith(fresh);
        window.htmx?.process(fresh);
        if (focusedRow) {
          const row = fresh.querySelector(`[data-testid="txn-row"][data-transaction-id="${CSS.escape(focusedRow)}"]`);
          row?.querySelector('[data-action="row-menu-toggle"]')?.focus({ preventScroll: true });
        }
        return true;
      } catch (error) {
        console.error("Error refreshing transactions:", error);
        return false;
      }
    },

    // A transfer's other-leg link lands here; land on that leg once, not again after each refresh.
    showHighlighted() {
      const row = document.querySelector(`${ROOT} [data-highlighted="true"]`);
      if (!row || this.highlightShownFor === window.location.href) return;
      this.highlightShownFor = window.location.href;
      row.scrollIntoView({ block: "center" });
      row.focus({ preventScroll: true });
    },

    labelsRoot(id) {
      return document.querySelector(`${ROOT} [data-testid="transaction-labels"][data-transaction-id="${id}"]`);
    },

    labelsPart(root, testid) {
      return root.querySelector(`[data-testid="${testid}"]`);
    },

    // Opening resets the editor to the row's labels, so a cancelled edit leaves nothing behind.
    setLabelsEditing(id, editing) {
      const root = this.labelsRoot(id);
      if (!root) return;
      const picker = this.labelsPart(root, "transaction-labels-picker");
      this.showLabelsError(root, "");
      picker.hidden = !editing;
      if (!editing) {
        this.labelsReturnFocus(root).focus();
        return;
      }
      window.LabelsEditor.set(picker.querySelector("[data-labels-editor]"), JSON.parse(root.dataset.labels || "[]"));
      picker.querySelector("[data-labels-input]").focus();
    },

    // A row with no labels hides its pencil, so focus goes back to the menu Edit labels came from.
    labelsReturnFocus(root) {
      const pencil = this.labelsPart(root, "transaction-labels-button");
      if (pencil.offsetParent !== null) return pencil;
      return root.closest(".txn-row")?.querySelector('[data-action="row-menu-toggle"]') ?? pencil;
    },

    async saveLabels(id, source) {
      const root = this.labelsRoot(id);
      if (!root) return;
      const editor = root.querySelector("[data-labels-editor]");
      window.LabelsEditor.commit(editor);
      const labels = source === "plan" ? null : window.LabelsEditor.values(editor);
      const buttons = root.querySelectorAll(".transaction-labels-actions button");
      buttons.forEach((button) => (button.disabled = true));
      try {
        const result = await window.fetchJson(`/api/transactions/${id}/labels`, {
          method: "PUT",
          body: JSON.stringify({ labels }),
        });
        this.renderLabels(root, result.data);
        this.setLabelsEditing(id, false);
      } catch (error) {
        console.error("Error saving labels:", error);
        this.showLabelsError(root, `Couldn't save the labels: ${error.message}`);
      } finally {
        buttons.forEach((button) => (button.disabled = false));
      }
    },

    renderLabels(root, { labels, inherited, planLabels, ownSet }) {
      root.dataset.labels = JSON.stringify(labels);
      const words = (className, text) => {
        const span = document.createElement("span");
        span.className = className;
        span.textContent = text;
        return span;
      };
      const shown = labels.length === 0 ? [words("labels-none", "No labels")] : labels.map((name) => words("label-chip", name));
      if (inherited) shown.push(words("labels-source", "from plan"));
      this.labelsPart(root, "transaction-labels-chips").replaceChildren(...shown);
      const planBack = root.querySelector('[data-action="row-plan-labels"]');
      if (planBack) planBack.hidden = !(ownSet && planLabels.length > 0);
    },

    showLabelsError(root, message) {
      const alert = this.labelsPart(root, "transaction-labels-error");
      alert.textContent = message;
      alert.hidden = !message;
    },

    handleKeydown(event) {
      const picker = event.target.closest && event.target.closest(`${ROOT} [data-testid="transaction-labels-picker"]`);
      // Enter that the editor took to add a typed label does not also save.
      if (!picker || event.defaultPrevented) return;
      const id = picker.closest('[data-testid="transaction-labels"]').dataset.transactionId;
      if (event.key === "Escape") {
        event.preventDefault();
        this.setLabelsEditing(id, false);
      } else if (event.key === "Enter" && event.target.matches("[data-labels-input]") && event.target.value.trim() === "") {
        event.preventDefault();
        this.saveLabels(id, "own");
      }
    },
  };

  window.TransactionRowsController = TransactionRowsController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => TransactionRowsController.init());
  } else {
    TransactionRowsController.init();
  }
  document.addEventListener("htmx:afterSwap", () => TransactionRowsController.init());
})();
