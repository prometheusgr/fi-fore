/** PlanImportController - plan import page: errors where they belong, Undo once an import lands (#1039) */
(function () {
  if (window.PlanImportController) return;

  const PlanImportController = {
    init() {
      const root = document.querySelector('[data-controller="plan-import"]');
      if (!root) return;
      this.bindEvents(root);
      this.offerUndo(root);
    },

    bindEvents(root) {
      if (root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("htmx:beforeRequest", () => this.clearError(root));
      root.addEventListener("htmx:sendError", () => this.showError(root, "Couldn't reach fi-fore. Check that it is running and try again."));
    },

    errorSlot(root) {
      return root.querySelector("#plan-import-error");
    },

    clearError(root) {
      const slot = this.errorSlot(root);
      if (slot) slot.replaceChildren();
    },

    showError(root, message) {
      const slot = this.errorSlot(root);
      if (!slot) return;
      const alert = document.createElement("div");
      alert.className = "alert alert-error";
      alert.setAttribute("role", "alert");
      alert.textContent = message;
      slot.replaceChildren(alert);
    },

    offerUndo(root) {
      const done = root.querySelector('[data-testid="plan-import-done"]');
      if (!done || done.dataset.undoOffered === "true") return;
      done.dataset.undoOffered = "true";
      const ids = JSON.parse(done.dataset.createdIds || "[]");
      const anchor = done.querySelector('[data-testid="plan-import-added"]') || done;
      window.UndoNotice.show({ anchor, message: "Import done.", focus: true, onUndo: () => this.undo(root, done, ids) });
    },

    async undo(root, done, ids) {
      try {
        const { data } = await window.fetchJson("/api/forecasts/import/undo", { method: "POST", body: JSON.stringify({ ids }) });
        const alert = document.createElement("div");
        alert.className = "alert alert-info";
        alert.setAttribute("role", "status");
        alert.dataset.testid = "plan-import-undone";
        alert.textContent = `Removed the ${data.removed === 1 ? "plan item" : data.removed + " plan items"} this import added.`;
        done.replaceChildren(alert);
      } catch (error) {
        this.showError(root, `Couldn't undo the import: ${error.message}.`);
      }
    },
  };

  window.PlanImportController = PlanImportController;
  document.addEventListener("DOMContentLoaded", () => PlanImportController.init());
  document.addEventListener("htmx:afterSwap", () => PlanImportController.init());
  PlanImportController.init();
})();
