/** Bulk labels on Transactions (#2727) and Plan items (#2728): row checkboxes, the pinned bar, "all N matching", and Undo through UndoNotice */

// The view's script tag re-runs after an htmx swap; keep the first controller.
(function () {
  if (window.BulkLabelController) {
    window.BulkLabelController.init();
    return;
  }

  const ROOT = '[data-controller="bulk-label"]';
  const ROW_BOXES = '[data-action="txn-select-row"]';

  // What differs per page: the row's id, the words, and how the list reloads and where Undo sits.
  const PAGES = {
    transaction: {
      idKey: "transactionId",
      noun: ["transaction", "transactions"],
      refresh: () => window.TransactionRowsController.refreshList(),
      notice: (message, onUndo) => window.UndoNotice.show({ anchor: document.getElementById("txn-filter-form"), message, onUndo }),
    },
    forecast: {
      idKey: "forecastId",
      noun: ["plan item", "plan items"],
      refresh: () => window.ForecastController.reloadForecastView(),
      notice: (message, onUndo) => window.ForecastController.notice(message, onUndo),
    },
  };

  const BulkLabelController = {
    documentEventsBound: false,
    // Set once "all N matching" is taken: every id the filter keeps, past this page.
    matchingIds: null,
    lastClicked: null,

    init() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("click", (event) => this.onClick(event));
      document.addEventListener("change", (event) => this.onChange(event));
      document.addEventListener("focusin", (event) => {
        if (event.target.matches?.('[data-testid="txn-bulk-label"]')) window.LabelsEditor?.loadSuggestions();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && event.target.matches?.('[data-testid="txn-bulk-label"]')) {
          event.preventDefault();
          this.apply("add");
        }
      });
      document.addEventListener("htmx:afterSwap", () => this.reset());
      // toggle doesn't bubble: closing a group unticks its rows so an action never reaches rows out of sight.
      document.addEventListener(
        "toggle",
        (event) => {
          const group = event.target;
          if (!this.root() || !group.matches?.("details") || group.open) return;
          group.querySelectorAll(ROW_BOXES).forEach((box) => (box.checked = false));
          this.refresh();
        },
        true,
      );
    },

    root() {
      return document.querySelector(ROOT);
    },

    part(testid) {
      return this.root()?.querySelector(`[data-testid="${testid}"]`);
    },

    page() {
      return PAGES[this.root().dataset.kind];
    },

    // A row inside a folded group is out of sight, so it is never part of a selection.
    rowBoxes() {
      return [...document.querySelectorAll(ROW_BOXES)].filter((box) => !box.closest("details:not([open])"));
    },

    rowId(box) {
      return Number(box.closest('[data-testid="txn-row"]').dataset[this.page().idKey]);
    },

    // A page that was swapped in or reloaded starts with nothing selected.
    reset() {
      if (!this.matchingIds && !this.lastClicked) return;
      this.matchingIds = null;
      this.lastClicked = null;
    },

    onClick(event) {
      const target = event.target;
      if (!target.closest) return;
      const rowBox = target.closest(ROW_BOXES);
      if (rowBox) return this.onRowClick(rowBox, event.shiftKey);
      const action = target.closest(`${ROOT} [data-action]`);
      if (!action) return;
      switch (action.dataset.action) {
        case "txn-select-matching":
          return this.selectMatching();
        case "txn-bulk-clear":
          return this.clear();
        case "txn-bulk-add":
          return this.apply("add");
        case "txn-bulk-remove":
          return this.apply("remove");
        case "txn-bulk-set-category":
          return this.applyCategory();
        case "txn-bulk-set-bucket":
          return this.applyBucket();
      }
    },

    onChange(event) {
      const box = event.target.closest?.(`${ROOT} [data-action="txn-select-page"]`);
      if (!box) return;
      this.matchingIds = null;
      this.rowBoxes().forEach((row) => (row.checked = box.checked));
      this.refresh();
    },

    // Shift-click takes the rows between the last tick and this one to this one's state.
    onRowClick(box, shift) {
      const boxes = this.rowBoxes();
      if (shift && this.lastClicked && boxes.includes(this.lastClicked)) {
        const [from, to] = [boxes.indexOf(this.lastClicked), boxes.indexOf(box)].sort((a, b) => a - b);
        boxes.slice(from, to + 1).forEach((row) => (row.checked = box.checked));
      }
      this.matchingIds = null;
      this.lastClicked = box;
      this.refresh();
    },

    // The ids the next action takes: every match when taken, else the ticked rows.
    selectedIds() {
      if (this.matchingIds) return this.matchingIds;
      return this.rowBoxes().filter((box) => box.checked).map((box) => this.rowId(box));
    },

    refresh() {
      const root = this.root();
      if (!root) return;
      const boxes = this.rowBoxes();
      const ticked = boxes.filter((box) => box.checked).length;
      document.querySelectorAll(ROW_BOXES).forEach((box) => box.closest(".txn-row")?.classList.toggle("is-selected", box.checked));
      const pageBox = this.part("txn-select-page");
      pageBox.checked = ticked > 0 && ticked === boxes.length;
      pageBox.indeterminate = ticked > 0 && ticked < boxes.length;

      const total = Number(root.dataset.total);
      const count = this.matchingIds ? this.matchingIds.length : ticked;
      this.part("txn-bulk-bar").hidden = count === 0;
      this.part("txn-bulk-count").textContent = this.matchingIds ? `All ${count} matching selected` : `${count} selected`;
      // Offered once the whole page is ticked and the filter spans more.
      this.part("txn-select-matching").hidden = Boolean(this.matchingIds) || !(ticked === boxes.length && total > boxes.length);
      this.showError("");
    },

    clear() {
      this.matchingIds = null;
      this.lastClicked = null;
      document.querySelectorAll(ROW_BOXES).forEach((box) => (box.checked = false));
      this.refresh();
      this.part("txn-select-page").focus();
    },

    async selectMatching() {
      // Only Transactions pages its list, so only it offers this.
      const max = Number(this.root().dataset.max);
      const button = this.part("txn-select-matching");
      button.disabled = true;
      try {
        const result = await window.fetchJson(`/api/transactions/ids${window.location.search}`);
        const ids = result.data.ids;
        if (ids.length > max) {
          this.showError(`${ids.length} transactions match. Label up to ${max} at a time: narrow the filter first.`);
          return;
        }
        this.matchingIds = ids;
        this.refresh();
      } catch (error) {
        console.error("Error selecting matching transactions:", error);
        this.showError(`Couldn't select all matching: ${error.message}`);
      } finally {
        button.disabled = false;
      }
    },

    showError(message) {
      const alert = this.part("txn-bulk-error");
      if (!alert) return;
      alert.textContent = message;
      alert.hidden = !message;
    },

    setBusy(busy) {
      this.root()
        .querySelectorAll(".txn-bulk-bar button")
        .forEach((button) => (button.disabled = busy));
    },

    async apply(action) {
      const label = this.part("txn-bulk-label").value.trim();
      const ids = this.selectedIds();
      if (!label) return this.showError("Type a label first.");
      if (ids.length === 0) return;
      this.setBusy(true);
      try {
        const result = await window.fetchJson("/api/labels/bulk", {
          method: "POST",
          body: JSON.stringify({ kind: this.root().dataset.kind, ids, action, label }),
        });
        await this.finish(action, label, result.data);
      } catch (error) {
        console.error("Error labelling:", error);
        this.showError(`Couldn't ${action} the label: ${error.message}`);
        this.setBusy(false);
      }
    },

    // The list reloads with the new labels; Undo sits by the filter bar, outside what reloads.
    async finish(action, label, { changed, previous }) {
      const { noun, refresh, notice } = this.page();
      const kind = this.root().dataset.kind;
      this.matchingIds = null;
      this.lastClicked = null;
      await refresh();
      const name = noun[changed === 1 ? 0 : 1];
      const message = action === "add" ? `Added "${label}" to ${changed} ${name}.` : `Removed "${label}" from ${changed} ${name}.`;
      notice(message, () => this.undo(kind, previous));
    },

    async undo(kind, previous) {
      try {
        await window.fetchJson("/api/labels/bulk/restore", {
          method: "POST",
          body: JSON.stringify({ kind, previous }),
        });
        await this.page().refresh();
      } catch (error) {
        console.error("Error undoing labels:", error);
        this.showError(`Couldn't undo: ${error.message}`);
      }
    },

    async applyCategory() {
      const select = this.part("txn-bulk-category");
      if (!select) return;
      const category = select.value;
      if (!category) return this.showError("Choose a category first.");
      const ids = this.selectedIds();
      if (ids.length === 0) return;
      this.setBusy(true);
      try {
        const result = await window.fetchJson("/api/transactions/bulk/category", {
          method: "POST",
          body: JSON.stringify({ ids, category }),
        });
        await this.finishBulk("category", select.options[select.selectedIndex].text, result.data, "/api/transactions/bulk/category/restore");
      } catch (error) {
        this.showError(`Couldn't set category: ${error.message}`);
        this.setBusy(false);
      }
    },

    async applyBucket() {
      const select = this.part("txn-bulk-bucket");
      if (!select) return;
      const raw = select.value;
      if (!raw) return this.showError("Choose a bucket first.");
      const ids = this.selectedIds();
      if (ids.length === 0) return;
      const ruleCategoryId = raw === "clear" ? null : Number(raw);
      this.setBusy(true);
      try {
        const result = await window.fetchJson("/api/transactions/bulk/bucket", {
          method: "POST",
          body: JSON.stringify({ ids, ruleCategoryId }),
        });
        const label = raw === "clear" ? "none" : select.options[select.selectedIndex].text;
        await this.finishBulk("bucket", label, result.data, "/api/transactions/bulk/bucket/restore");
      } catch (error) {
        this.showError(`Couldn't set bucket: ${error.message}`);
        this.setBusy(false);
      }
    },

    async finishBulk(field, label, { changed, previous }, restoreUrl) {
      const { noun, refresh, notice } = this.page();
      this.matchingIds = null;
      this.lastClicked = null;
      await refresh();
      const name = noun[changed === 1 ? 0 : 1];
      const message = `Set ${field} to "${label}" on ${changed} ${name}.`;
      notice(message, () => this.undoBulk(restoreUrl, previous));
    },

    async undoBulk(restoreUrl, previous) {
      try {
        await window.fetchJson(restoreUrl, {
          method: "POST",
          body: JSON.stringify({ previous }),
        });
        await this.page().refresh();
      } catch (error) {
        this.showError(`Couldn't undo: ${error.message}`);
      }
    },
  };

  window.BulkLabelController = BulkLabelController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => BulkLabelController.init());
  } else {
    BulkLabelController.init();
  }
})();
