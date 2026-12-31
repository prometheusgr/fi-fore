/** Transactions page top bar: search, Filters panel and Show chips send the filter form through htmx; the address keeps them (#2429) */

// The view's script tag re-runs after an htmx swap; keep the first controller.
(function () {
  if (window.TransactionFiltersController) {
    window.TransactionFiltersController.init();
    return;
  }

  const ROOT = '[data-controller="transaction-filters"]';
  const FORM = "#txn-filter-form";
  const FIELD_PARAMS = ["dateFrom", "dateTo", "category", "ruleCategory", "account", "amountMin", "amountMax", "label"];
  const ACCOUNT_TYPES = 'input[name="accountType"]';
  const HIDDEN_FILTERS = "input[data-hidden-filter]";
  // Mirrors the view's hidden drill-down inputs: param name -> [chip, control that supersedes it].
  const HIDDEN_FILTER_OWNERS = {
    categoryLeaf: ["category", "category"],
    bucketAssumed: ["bucketAssumed", "ruleCategory"],
    accountId: ["account", "account"],
    unplanned: ["unplanned", ""],
    month: ["unplanned", ""],
    recurring: ["recurring", ""],
  };
  // Long enough to finish a word, short enough to feel live.
  const SEARCH_DELAY_MS = 300;

  // A history restore brings back nodes that say data-bound but carry no listeners, so bound roots are tracked by identity.
  const bound = new WeakSet();

  const TransactionFiltersController = {
    searchTimer: null,

    init() {
      const root = document.querySelector(ROOT);
      if (!root || bound.has(root)) return;
      bound.add(root);
      root.dataset.bound = "true";
      root.addEventListener("change", (event) => this.onChange(event));
      root.addEventListener("input", (event) => {
        if (event.target.matches('[data-action="search"]')) this.searchSoon();
      });
      // Capture runs before htmx's own submit handler, so Enter in the search box starts over at page 1.
      root.addEventListener("submit", () => this.setPage(1), true);
      root.addEventListener("click", (event) => this.onClick(event));
      root.addEventListener("htmx:configRequest", (event) => this.dropEmpty(event.detail.parameters));
    },

    form() {
      return document.querySelector(FORM);
    },

    onChange(event) {
      const field = event.target.closest('[data-action="apply-filters"]');
      if (!field) return;
      if (field.id) this.dropHidden(`[data-replaced-by="${field.id}"]`);
      this.apply();
    },

    onClick(event) {
      const action = event.target.closest("[data-action]");
      if (!action) return;
      switch (action.dataset.action) {
        case "toggle-filters":
          return this.togglePanel(action);
        case "txn-show":
          return this.show(action.dataset.show);
        case "remove-filter":
          return this.removeFilter(action.dataset.filter);
        case "clear-filters":
          return this.clearFilters();
      }
    },

    togglePanel(button) {
      const panel = document.getElementById(button.getAttribute("aria-controls"));
      if (!panel) return;
      const open = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(open));
      panel.hidden = !open;
      if (open) panel.querySelector("input, select")?.focus();
    },

    searchSoon() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.apply(), SEARCH_DELAY_MS);
    },

    show(value) {
      const field = this.form()?.querySelector('input[name="show"]');
      if (!field) return;
      field.value = value || "";
      this.apply();
    },

    setPage(page) {
      const field = this.form()?.querySelector('input[name="page"]');
      if (field) field.value = page > 1 ? String(page) : "";
    },

    // A filter change starts over at page 1; only the list's pages pass one.
    apply(page = 1) {
      clearTimeout(this.searchTimer);
      const form = this.form();
      if (!form) return;
      this.setPage(page);
      if (window.htmx) window.htmx.trigger(form, "txn-apply");
      else form.submit();
    },

    // Row actions reload the page they came from, so the page field stays as it is.
    reload() {
      const form = this.form();
      if (form && window.htmx) window.htmx.trigger(form, "txn-apply");
    },

    // A restored page keeps the list the address names, but the form was saved after the controller changed it.
    syncToAddress() {
      const form = this.form();
      if (!form) return;
      const params = new URLSearchParams(window.location.search);
      for (const name of ["show", "page", "sort", "description", ...FIELD_PARAMS]) {
        const field = form.elements.namedItem(name);
        if (field && "value" in field) field.value = params.get(name) ?? "";
      }
      const types = params.getAll("accountType");
      if (types.length > 0) {
        form.querySelectorAll(ACCOUNT_TYPES).forEach((box) => {
          box.checked = types.includes(box.value);
        });
      }
      this.syncHiddenFilters(form, params);
    },

    syncHiddenFilters(form, params) {
      for (const [name, [chip, control]] of Object.entries(HIDDEN_FILTER_OWNERS)) {
        form.querySelectorAll(`${HIDDEN_FILTERS}[name="${name}"]`).forEach((field) => field.remove());
        for (const value of params.getAll(name)) {
          const field = document.createElement("input");
          field.type = "hidden";
          field.name = name;
          field.value = value;
          field.dataset.hiddenFilter = chip;
          field.dataset.replacedBy = control;
          form.append(field);
        }
      }
    },

    // Empty fields stay out of the address, so a link names only the filters it sets.
    dropEmpty(parameters) {
      for (const [name, value] of Object.entries(parameters)) {
        if (Array.isArray(value)) {
          const kept = value.filter((item) => item !== "");
          if (kept.length === 0) delete parameters[name];
          else parameters[name] = kept;
        } else if (value === "") {
          delete parameters[name];
        }
      }
    },

    dropHidden(selector) {
      document.querySelectorAll(`${FORM} ${HIDDEN_FILTERS}${selector}`).forEach((field) => field.remove());
    },

    resetFilter(name) {
      if (name === "accountTypes") {
        document.querySelectorAll(`${FORM} ${ACCOUNT_TYPES}`).forEach((box) => {
          box.checked = true;
        });
        return;
      }
      this.dropHidden(`[data-hidden-filter="${name}"]`);
      const field = document.getElementById(name);
      if (field) field.value = "";
    },

    removeFilter(name) {
      this.resetFilter(name);
      this.apply();
    },

    clearFilters() {
      this.dropHidden("");
      [...FIELD_PARAMS, "accountTypes", "txn-search"].forEach((name) => this.resetFilter(name));
      this.apply();
    },
  };

  window.TransactionFiltersController = TransactionFiltersController;
  // The list's pages (transactions.js) still call the global.
  window.applyFilters = (page) => TransactionFiltersController.apply(page);

  // Row actions reload the page they came from, which a filter change just moved.
  document.addEventListener("htmx:pushedIntoHistory", () => {
    const section = document.querySelector(`${ROOT}[data-reload-url]`);
    if (section) section.dataset.reloadUrl = window.location.pathname + window.location.search;
  });
  document.addEventListener("DOMContentLoaded", () => TransactionFiltersController.init());
  document.addEventListener("htmx:afterSwap", () => TransactionFiltersController.init());
  document.addEventListener("htmx:historyRestore", () => {
    TransactionFiltersController.init();
    TransactionFiltersController.syncToAddress();
  });
  TransactionFiltersController.init();
})();
