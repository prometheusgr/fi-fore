// The period chip opens the month picker on Days and Month (#2335, #2374); htmx loads its months.
(function () {
  if (window.MonthHeaderController) {
    window.MonthHeaderController.init();
    return;
  }

  const HEADER = '[data-controller="month-header"]';
  const MODAL_ID = "days-month-picker";
  const BODY_ID = "days-month-picker-body";
  const LOADING = '<div class="loading-placeholder">Loading…</div>';
  const LOAD_FAILED = `<div class="alert alert-error" role="alert">Couldn't load the months. Close and try again.</div>`;

  const MonthHeaderController = {
    opener: null,
    pendingXhr: null,
    documentBound: false,

    init() {
      this.bindDocument();
      const header = document.querySelector(HEADER);
      if (!header || header.dataset.bound === "true") return;
      header.dataset.bound = "true";
      header.addEventListener("click", (event) => this.onHeaderClick(event));
    },

    // Once per page: htmx events and Escape reach the document whichever header is current.
    bindDocument() {
      if (this.documentBound) return;
      this.documentBound = true;
      document.addEventListener("htmx:beforeRequest", (event) => this.onBeforeRequest(event));
      document.addEventListener("htmx:beforeSwap", (event) => this.onBeforeSwap(event));
      document.addEventListener("htmx:afterSwap", (event) => this.onAfterSwap(event));
      document.addEventListener("htmx:sendError", (event) => {
        if (this.isCurrent(event.detail)) event.detail.target.innerHTML = LOAD_FAILED;
      });
      document.addEventListener("htmx:beforeHistorySave", () => this.beforeHistorySave());
    },

    // Back/Forward restores the saved body without afterSwap, so the snapshot keeps the header unbound and the picker shut.
    beforeHistorySave() {
      this.close({ restoreFocus: false });
      document.querySelectorAll(HEADER).forEach((header) => delete header.dataset.bound);
    },

    onHeaderClick(event) {
      const opener = event.target.closest('[data-action="open-month-picker"]');
      if (opener) {
        this.open(opener);
        return;
      }
      const modal = this.modal();
      if (!modal || !this.isOpen()) return;
      if (event.target === modal || event.target.closest('[data-action="close-month-picker"]')) this.close();
    },

    onBeforeRequest(event) {
      if (event.detail.elt?.matches?.('[data-action="open-month-picker"]')) this.pendingXhr = event.detail.xhr;
    },

    isCurrent(detail) {
      return detail.target?.id === BODY_ID && this.isOpen() && detail.xhr === this.pendingXhr;
    },

    // Only the open picker's months land; a failed load shows errorHandler's alert instead of Loading… for ever.
    onBeforeSwap(event) {
      const detail = event.detail;
      if (detail.target?.id !== BODY_ID) return;
      if (this.isCurrent(detail)) return;
      detail.shouldSwap = false;
      detail.isError = false;
    },

    // Focus moves from Close to the month shown, unless the user has already moved it.
    onAfterSwap(event) {
      if (event.detail.target?.id !== BODY_ID || !this.isOpen()) return;
      const modal = this.modal();
      if (document.activeElement !== modal.querySelector(".modal-close")) return;
      modal.querySelector('[data-action="pick-month"][aria-current="true"]')?.focus();
    },

    modal() {
      return document.getElementById(MODAL_ID);
    },

    isOpen() {
      return this.modal()?.classList.contains("active") === true;
    },

    open(opener) {
      const modal = this.modal();
      if (!modal) return;
      this.opener = opener;
      document.getElementById(BODY_ID).innerHTML = LOADING;
      modal.classList.add("active");
      window.FocusTrap.activate(modal, () => this.close());
      modal.querySelector(".modal-close")?.focus();
    },

    close({ restoreFocus = true } = {}) {
      const modal = this.modal();
      if (!modal || !this.isOpen()) return;
      window.FocusTrap.deactivate(modal);
      modal.classList.remove("active");
      this.pendingXhr = null;
      const opener = this.opener;
      this.opener = null;
      if (restoreFocus && opener?.isConnected) opener.focus();
    },
  };

  window.MonthHeaderController = MonthHeaderController;
  document.addEventListener("DOMContentLoaded", () => MonthHeaderController.init());
  document.addEventListener("htmx:afterSwap", () => MonthHeaderController.init());
  document.addEventListener("htmx:historyRestore", () => MonthHeaderController.init());
  MonthHeaderController.init();
})();
