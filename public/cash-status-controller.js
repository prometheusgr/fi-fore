/** Days › Cash: a figure opens the rows that make its number in one dialog; Escape, Close or the overlay closes it (#1287) */

const CashStatusController = {
  loading: '<div class="loading-placeholder">Loading…</div>',
  loadFailed: `<div class="alert alert-error">Couldn't load this. Reload to try again.</div>`,
  modalId: "cash-breakdown-modal",
  bodyId: "cash-breakdown-body",
  sectionSelector: '[data-controller="cash-status"]',
  opener: null,
  pendingXhr: null,
  documentBound: false,

  init() {
    this.bindDocument();
    document.querySelectorAll(this.sectionSelector).forEach((root) => this.bindSection(root));
    this.dropOrphanModal();
  },

  // Idempotent: a section swapped in is a new node without data-bound, so it adopts its dialog once.
  bindSection(root) {
    if (root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    this.adoptModal(root);
  },

  // The dialog lives under body, so no ancestor's containment or overflow can trap its fixed overlay.
  adoptModal(root) {
    const modal = root.querySelector(`#${this.modalId}`);
    if (!modal) return;
    document.querySelectorAll(`body > #${this.modalId}`).forEach((old) => old.remove());
    document.body.appendChild(modal);
  },

  dropOrphanModal() {
    if (document.querySelector(this.sectionSelector)) return;
    document.querySelectorAll(`body > #${this.modalId}`).forEach((modal) => modal.remove());
  },

  // Back/Forward restores the saved body without afterSwap, so the snapshot keeps the dialog in its section, unbound.
  beforeHistorySave() {
    if (this.isOpen()) this.close();
    const modal = this.modal();
    const section = document.querySelector(this.sectionSelector);
    if (modal && section) section.appendChild(modal);
    document.querySelectorAll(this.sectionSelector).forEach((root) => delete root.dataset.bound);
  },

  bindDocument() {
    if (this.documentBound) return;
    this.documentBound = true;
    document.addEventListener("click", (event) => this.onClick(event));
    document.addEventListener("keydown", (event) => this.onKeydown(event));
    document.addEventListener("htmx:beforeRequest", (event) => this.onBeforeRequest(event));
    document.addEventListener("htmx:beforeSwap", (event) => this.onBeforeSwap(event));
    document.addEventListener("htmx:sendError", (event) => {
      if (this.isCurrent(event.detail)) event.detail.target.innerHTML = this.loadFailed;
    });
    document.addEventListener("htmx:beforeHistorySave", () => this.beforeHistorySave());
  },

  onClick(event) {
    const button = event.target.closest('[data-action="open-cash-breakdown"]');
    if (button) {
      this.open(button);
      return;
    }
    const modal = this.modal();
    if (!modal || !this.isOpen()) return;
    if (event.target === modal || event.target.closest('[data-action="close-cash-breakdown"]')) this.close();
  },

  onKeydown(event) {
    if (!this.isOpen()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
    }
  },

  onBeforeRequest(event) {
    if (event.detail.elt?.matches?.('[data-action="open-cash-breakdown"]')) this.pendingXhr = event.detail.xhr;
  },

  isCurrent(detail) {
    return detail.target?.id === this.bodyId && this.isOpen() && detail.xhr === this.pendingXhr;
  },

  // Only the open card's rows land; a failed load shows errorHandler's alert instead of Loading… for ever.
  onBeforeSwap(event) {
    const detail = event.detail;
    if (detail.target?.id !== this.bodyId) return;
    if (this.isCurrent(detail)) return;
    detail.shouldSwap = false;
    detail.isError = false;
  },

  modal() {
    return document.getElementById(this.modalId);
  },

  isOpen() {
    return this.modal()?.classList.contains("active") === true;
  },

  open(button) {
    const modal = this.modal();
    if (!modal) return;
    this.opener = button;
    this.resetBody(modal);
    modal.classList.add("active");
    window.FocusTrap.activate(modal);
    modal.querySelector(".modal-close")?.focus();
  },

  close() {
    const modal = this.modal();
    if (!modal) return;
    window.FocusTrap.deactivate(modal);
    modal.classList.remove("active");
    this.resetBody(modal);
    this.pendingXhr = null;
    const opener = this.opener;
    this.opener = null;
    if (!opener) return;
    const target = opener.isConnected ? opener : document.querySelector(`[data-testid="${opener.dataset.testid}"]`);
    target?.focus();
  },

  resetBody(modal) {
    const body = modal.querySelector(`#${this.bodyId}`);
    if (body) body.innerHTML = this.loading;
  },
};

window.CashStatusController = CashStatusController;

document.addEventListener("DOMContentLoaded", () => CashStatusController.init());
document.addEventListener("htmx:afterSwap", () => CashStatusController.init());
document.addEventListener("htmx:historyRestore", () => CashStatusController.init());
