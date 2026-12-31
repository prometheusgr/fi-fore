/** SavingsGoalsController - Savings goals page: add and edit panels, the delete choice, errors where they belong (#2301) */
(function () {
  if (window.SavingsGoalsController) return;

  const GOALS_URL = "/api/forecasts/goals";
  const SECTION = "#savings-goals";

  const SavingsGoalsController = {
    pendingDeleteId: null,

    init() {
      const root = document.querySelector('[data-controller="savings-goals"]');
      if (!root) return;
      this.bindEvents(root);
    },

    bindEvents(root) {
      if (root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("click", (event) => {
        const action = event.target.closest("[data-action]");
        if (action) this.handleAction(root, action.dataset.action, action);
      });
      root.addEventListener("input", (event) => this.clearRestatement(event.target));
      root.addEventListener("htmx:beforeRequest", () => this.clearError(root));
      root.addEventListener("htmx:sendError", () => this.showError(root, "Couldn't reach fi-fore. Check that it is running and try again."));
    },

    handleAction(root, action, element) {
      const handlers = {
        "toggle-add": () => this.togglePanel(element, root.querySelector("#goal-add-panel")),
        "close-add": () => this.closePanel(root.querySelector("#goal-add-panel"), root.querySelector('[data-action="toggle-add"]')),
        "toggle-edit": () => this.togglePanel(element, root.querySelector(`#goal-edit-${element.dataset.goalId}`)),
        "close-edit": () => this.closePanel(root.querySelector(`#goal-edit-${element.dataset.goalId}`), root.querySelector(`[data-action="toggle-edit"][data-goal-id="${element.dataset.goalId}"]`)),
        "delete-goal": () => this.openDelete(root, element),
        "cancel-delete": () => this.closeDelete(root),
        "confirm-delete": () => this.confirmDelete(root, element.dataset.planItem),
      };
      handlers[action]?.();
    },

    togglePanel(toggle, panel) {
      if (!panel) return;
      if (!panel.hidden) return this.closePanel(panel, toggle);
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      panel.querySelector("input:not([type=hidden])")?.focus();
    },

    closePanel(panel, toggle) {
      if (!panel) return;
      panel.hidden = true;
      if (panel.dataset.testid === "goal-add-form") panel.reset();
      panel.querySelector('[data-testid="goal-preview"]')?.replaceChildren();
      panel.querySelector('[data-testid="goal-confirm"]')?.replaceChildren();
      if (toggle) {
        toggle.setAttribute("aria-expanded", "false");
        toggle.focus();
      }
    },

    // A changed field means the shown restatement no longer holds; the next Save asks again.
    clearRestatement(field) {
      const slot = field.closest("form")?.querySelector('[data-testid="goal-confirm"]');
      if (slot && !slot.contains(field)) slot.replaceChildren();
    },

    dialog(root) {
      return root.querySelector("#goalDeleteModal");
    },

    openDelete(root, button) {
      const dialog = this.dialog(root);
      this.pendingDeleteId = button.dataset.goalId;
      this.deleteTrigger = button;
      dialog.querySelector('[data-testid="goal-delete-name"]').textContent = `Delete ${button.dataset.goalName}?`;
      dialog.classList.add("active");
      window.FocusTrap.activate(dialog, () => this.closeDelete(root));
      dialog.querySelector('[data-action="confirm-delete"]').focus();
    },

    closeDelete(root) {
      const dialog = this.dialog(root);
      window.FocusTrap.deactivate(dialog);
      dialog.classList.remove("active");
      this.pendingDeleteId = null;
      if (this.deleteTrigger?.isConnected) this.deleteTrigger.focus();
    },

    async confirmDelete(root, planItem) {
      const id = this.pendingDeleteId;
      if (!id) return;
      this.closeDelete(root);
      await window.htmx.ajax("POST", `${GOALS_URL}/${id}/delete`, { target: SECTION, swap: "outerHTML", values: { plan_item: planItem } });
    },

    errorSlot(root) {
      return root.querySelector("#goals-error");
    },

    clearError(root) {
      this.errorSlot(root)?.replaceChildren();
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
  };

  window.SavingsGoalsController = SavingsGoalsController;
  document.addEventListener("DOMContentLoaded", () => SavingsGoalsController.init());
  document.addEventListener("htmx:afterSwap", () => SavingsGoalsController.init());
  SavingsGoalsController.init();
})();
