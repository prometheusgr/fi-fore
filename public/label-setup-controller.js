/** Setup › Labels (#2139): inline Rename and a named confirm for Delete, then the list reloads */
(function () {
  const PAGE_URL = "/api/label-setup";
  const ROOT = '[data-controller="label-setup"]';

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, className, action, name) {
    const node = element("button", className, label);
    node.type = "button";
    node.dataset.action = action;
    if (name) node.setAttribute("aria-label", name);
    return node;
  }

  const LabelSetupController = {
    init() {
      const root = document.querySelector(ROOT);
      if (!root || root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("click", (event) => {
        const target = event.target.closest("[data-action], [data-modal-close]");
        if (target) this.handleAction(target.dataset.action, target);
      });
      root.addEventListener("submit", (event) => {
        event.preventDefault();
        this.save(event.target.closest("[data-label-id]"));
      });
    },

    handleAction(action, target) {
      if (target.closest("[data-modal-close]")) return this.closeConfirm();
      const row = target.closest("[data-label-id]");
      if (action === "rename") this.openRename(row);
      else if (action === "delete") this.openConfirm(row);
      else if (action === "cancel") this.reset(row);
      else if (action === "confirm-delete") this.remove();
    },

    reset(row) {
      row.querySelectorAll(".label-setup-form, .label-setup-confirm, .alert").forEach((node) => node.remove());
      row.querySelector(".label-setup-actions").hidden = false;
    },

    showError(row, message) {
      row.querySelectorAll(".alert").forEach((node) => node.remove());
      const alert = element("div", "alert alert-error", message);
      alert.setAttribute("role", "alert");
      row.append(alert);
    },

    openRename(row) {
      this.reset(row);
      const name = row.dataset.labelName;
      const form = element("form", "label-setup-form");
      const caption = element("label", "sr-only", `New name for ${name}`);
      const input = element("input", "form-input");
      input.type = "text";
      input.value = name;
      input.maxLength = 40;
      input.id = `label-name-${row.dataset.labelId}`;
      input.setAttribute("aria-label", `New name for ${name}`);
      caption.htmlFor = input.id;
      const save = button("Save", "btn btn-primary btn-sm", "save");
      save.type = "submit";
      form.append(caption, input, save, button("Cancel", "btn btn-secondary btn-sm", "cancel"));
      row.querySelector(".label-setup-actions").hidden = true;
      row.append(form);
      input.focus();
      input.select();
    },

    dialog() {
      return document.getElementById("labelDeleteModal");
    },

    openConfirm(row) {
      this.reset(row);
      const { labelName: name, transactions, planItems } = row.dataset;
      const dialog = this.dialog();
      const plural = (n, word) => `${n} ${word}${n === "1" ? "" : "s"}`;
      dialog.querySelector('[data-testid="label-delete-words"]').textContent =
        `Delete the label ${name}? It comes off ${plural(transactions, "transaction")} and ${plural(planItems, "plan item")}. Nothing else changes, and a deleted label can't be brought back.`;
      dialog.querySelector('[data-action="confirm-delete"]').setAttribute("aria-label", `Delete label ${name}`);
      this.pendingRow = row;
      this.trigger = row.querySelector('[data-action="delete"]');
      dialog.classList.add("active");
      window.FocusTrap.activate(dialog, () => this.closeConfirm());
      dialog.querySelector("[data-modal-close]").focus();
    },

    closeConfirm() {
      const dialog = this.dialog();
      window.FocusTrap.deactivate(dialog);
      dialog.classList.remove("active");
      this.pendingRow = null;
      if (this.trigger && this.trigger.isConnected) this.trigger.focus();
    },

    async save(row) {
      const input = row.querySelector(".label-setup-form input");
      await this.send(row, "PATCH", { name: input.value });
    },

    async remove() {
      const row = this.pendingRow;
      if (!row) return;
      this.closeConfirm();
      await this.send(row, "DELETE");
    },

    async send(row, method, body) {
      try {
        await window.fetchJson(`/api/labels/${row.dataset.labelId}`, { method, body: body && JSON.stringify(body) });
      } catch (error) {
        this.showError(row, error.message);
        return;
      }
      window.htmx.ajax("GET", PAGE_URL, { target: "#main", swap: "innerHTML" });
    },
  };

  window.LabelSetupController = LabelSetupController;
  document.addEventListener("DOMContentLoaded", () => LabelSetupController.init());
  document.addEventListener("htmx:afterSwap", () => LabelSetupController.init());
  LabelSetupController.init();
})();
