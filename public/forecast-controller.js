/** Plan items (#2462): the bar sends its form through htmx; rows open the shared form; Delete, Skip, Change from, End after (#2463), Update plan (#2464) and history writes offer Undo */
(function () {
  if (window.ForecastController) return;

  const ROOT = '[data-controller="plan-items"]';
  const FORM = "#plan-filter-form";
  const RESULTS = "#plan-results";
  const FILTERS = ["q", "accountType", "frequency", "category"];
  // Long enough to finish a word, short enough to feel live.
  const SEARCH_DELAY_MS = 300;
  // A history restore brings back nodes that say data-bound but carry no listeners, so bound roots are tracked by identity.
  const bound = new WeakSet();
  // Groups opened or closed by hand stay so across a save, filter or Add; a picked Show opens its own.
  const groupChoices = new Map();

  const byId = (id) => document.getElementById(id);
  const root = () => document.querySelector(ROOT);
  const form = () => document.querySelector(FORM);
  const readItem = (el) => JSON.parse(el.dataset.item || "{}");
  const forms = () => window.ForecastFormController;
  const monthLabel = (month) => (window.LocalDate ? window.LocalDate.monthLabel(month) : month);
  const money = (amount) => (window.FormatMoney ? window.FormatMoney.format(amount) : String(amount));
  const CHANGE_FROM = "plan-change-from-modal";

  const ForecastController = {
    searchTimer: null,

    init() {
      const page = root();
      if (!page) return;
      this.keepGroupChoices(page);
      this.offerUndo();
      this.openAssignFromLink();
      this.openUpdateFromLink();
      this.bindChangeFrom();
      if (bound.has(page)) return;
      bound.add(page);
      page.dataset.bound = "true";
      page.addEventListener("click", (event) => this.onClick(event));
      page.addEventListener("input", (event) => {
        if (event.target.matches('[data-action="search"]')) this.searchSoon();
      });
      page.addEventListener("htmx:configRequest", (event) => this.dropEmpty(event.detail));
    },

    keepGroupChoices(page) {
      if (form()?.elements.show?.value) return;
      page.querySelectorAll("details.plan-group[data-group-key]").forEach((group) => {
        const open = groupChoices.get(group.dataset.groupKey);
        if (open !== undefined) group.open = open;
      });
    },

    onClick(event) {
      const summary = event.target.closest("details.plan-group > summary");
      if (summary) groupChoices.set(summary.parentElement.dataset.groupKey, !summary.parentElement.open);
      const action = event.target.closest("[data-action]");
      if (!action) return;
      const handlers = {
        "add-forecast": () => forms().openAdd(),
        "plan-edit": () => forms().openEdit(readItem(action)),
        "plan-edit-category": () => this.editCategory(readItem(action)),
        "plan-update": () => this.openUpdate(readItem(action), action.dataset.label),
        "plan-delete": () => this.deleteItem(action.dataset.forecastId, action.dataset.label),
        "plan-skip": () => this.once(action, () => this.skipMonth(action.dataset)),
        "plan-end-after": () => this.once(action, () => this.endAfter(action.dataset)),
        "plan-change-from": () => this.openChangeFrom(action),
        "toggle-filters": () => this.togglePanel(action),
        "plan-group": () => this.group(action),
        "plan-show": () => this.setField("show", action.dataset.show || ""),
        "remove-filter": () => this.setField(action.dataset.filter, ""),
        "clear-filters": () => this.clearFilters(),
      };
      handlers[action.dataset.action]?.();
    },

    editCategory(item) {
      forms().openEdit(item);
      byId("forecast-category")?.focus();
    },

    togglePanel(button) {
      const panel = byId(button.getAttribute("aria-controls"));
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

    apply() {
      clearTimeout(this.searchTimer);
      const f = form();
      if (f && window.htmx) window.htmx.trigger(f, "plan-apply");
    },

    setField(name, value) {
      const field = form()?.elements.namedItem(name);
      if (field && "value" in field) field.value = value;
      this.apply();
    },

    group(button) {
      const field = form()?.querySelector('input[name="group"]');
      if (!field) return;
      field.disabled = false;
      button.parentElement.querySelectorAll("[data-group]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      this.setField("group", button.dataset.group);
    },

    clearFilters() {
      FILTERS.forEach((name) => {
        const field = form()?.elements.namedItem(name);
        if (field && "value" in field) field.value = "";
      });
      this.apply();
    },

    // Empty fields stay out of the address; Group goes once, then rests on the saved preference.
    dropEmpty({ parameters, elt }) {
      if (elt !== form()) return;
      for (const [name, value] of Object.entries(parameters)) {
        if (value === "") delete parameters[name];
      }
      elt.querySelector('input[name="group"]').disabled = true;
    },

    // Landing from the mix footnote: open the add modal as a one-time Savings item for the month (#1142).
    openAssignFromLink() {
      const content = byId("forecastContent");
      const amount = content?.dataset.assignAmount;
      if (!amount || content.dataset.assignOpened === "true") return;
      content.dataset.assignOpened = "true";
      forms().openAdd({
        amount: `-${amount}`,
        frequency: "once",
        target_month: content.dataset.month,
        category: content.dataset.assignCategory,
      });
    },

    openUpdate(item, label) {
      forms().openUpdate(item, {
        label,
        onUpdated: (change, { id, amount, month }) => this.changedFrom({ forecastId: id, label, amount, month }, change),
      });
    },

    // Landing from Month's Update plan: the line's dialog opens once, and the address forgets it so a reload doesn't reopen it.
    openUpdateFromLink() {
      const content = byId("forecastContent");
      const id = content?.dataset.openUpdate;
      if (!id || content.dataset.updateOpened === "true") return;
      content.dataset.updateOpened = "true";
      const url = new URL(window.location.href);
      if (url.searchParams.has("update")) {
        url.searchParams.delete("update");
        window.history.replaceState(window.history.state, "", url);
      }
      const row = root()?.querySelector(`[data-action="plan-update"][data-forecast-id="${CSS.escape(id)}"]`);
      if (row) {
        this.openUpdate(readItem(row), row.dataset.label);
        return;
      }
      this.write(`/api/forecast/items/${encodeURIComponent(id)}`, {}, ({ data }) => this.openUpdate(data.item, data.item.title || data.item.notes || data.item.category));
    },

    // A reload after save or delete stays on the page, its month and its filters.
    reloadForecastView() {
      const url = byId("forecastContent")?.dataset.reloadUrl || "/api/forecasts";
      if (window.htmx?.ajax) return window.htmx.ajax("GET", url, { target: "#main", swap: "innerHTML" });
      window.location.href = url;
      return Promise.resolve();
    },

    async write(url, init, then) {
      try {
        await then(await window.fetchJson(url, init));
      } catch (error) {
        this.showError(error.message);
      }
    },

    showError(message) {
      const results = document.querySelector(RESULTS);
      if (!results) return;
      let alert = results.querySelector('[data-testid="plan-error"]');
      if (!alert) {
        alert = document.createElement("div");
        alert.className = "alert alert-error";
        alert.setAttribute("role", "alert");
        alert.dataset.testid = "plan-error";
        results.prepend(alert);
      }
      alert.textContent = message;
    },

    notice(message, onUndo, focus) {
      const anchor = form() || document.querySelector(RESULTS);
      if (anchor && window.UndoNotice) window.UndoNotice.show({ anchor, message, onUndo, focus });
    },

    deleteItem(id, label) {
      const restore = () => this.write(`/api/forecast/items/${id}/restore`, { method: "POST" }, () => this.reloadForecastView());
      this.write(`/api/forecast/items/${id}`, { method: "DELETE" }, async () => {
        await this.reloadForecastView();
        this.notice(`Deleted ${label}.`, restore, true);
      });
    },

    // A second click while the first write runs sends nothing; the reload replaces the item anyway.
    async once(button, run) {
      if (button.dataset.busy === "true") return;
      button.dataset.busy = "true";
      try {
        await run();
      } finally {
        delete button.dataset.busy;
      }
    },

    skipMonth({ forecastId, month, label }) {
      const body = JSON.stringify({ month, isPermanent: false });
      return this.write(`/api/forecast/items/${forecastId}/cancel`, { method: "POST", body }, async ({ data }) => {
        await this.reloadForecastView();
        const undo = () => this.write(`/api/forecast/cancellations/${data.cancellation.id}`, { method: "DELETE" }, () => this.reloadForecastView());
        this.notice(`Skipped ${label} in ${monthLabel(month)}.`, undo, true);
      });
    },

    endAfter({ forecastId, month, label, endMonth }) {
      const setEnd = (end_month) => ({ method: "PATCH", body: JSON.stringify({ end_month }) });
      return this.write(`/api/forecast/items/${forecastId}/end-month`, setEnd(month), async () => {
        await this.reloadForecastView();
        const undo = () => this.write(`/api/forecast/items/${forecastId}/end-month`, setEnd(endMonth || null), () => this.reloadForecastView());
        this.notice(`${label} ends after ${monthLabel(month)}.`, undo, true);
      });
    },

    // The dialog is page content, so a reload brings a new one that binds once.
    bindChangeFrom() {
      const dialog = byId(CHANGE_FROM);
      if (!dialog || bound.has(dialog)) return;
      bound.add(dialog);
      const close = () => this.closeChangeFrom();
      dialog.addEventListener("click", (event) => {
        if (event.target === dialog || event.target.closest('[data-action="plan-change-from-cancel"]')) close();
      });
      byId("plan-change-from-form").addEventListener("submit", (event) => {
        event.preventDefault();
        this.saveChangeFrom(event.target);
      });
    },

    openChangeFrom(button) {
      const dialog = byId(CHANGE_FROM);
      const form = byId("plan-change-from-form");
      if (!dialog || !form) return;
      const { forecastId, month, label, amount, starts } = button.dataset;
      Object.assign(form.dataset, { forecastId, month, label });
      form.querySelector('[role="alert"]')?.remove();
      byId("plan-change-from-title").textContent = `Change ${label} from ${monthLabel(month)}`;
      form.querySelector('[data-testid="plan-change-from-hint"]').textContent = starts
        ? `It starts in ${monthLabel(starts)}, so the whole line takes the new amount.`
        : `Months before ${monthLabel(month)} keep ${money(Number(amount))}.`;
      form.elements.amount.value = amount;
      this.changeFromOpener = button.closest(".row-menu")?.querySelector("[aria-haspopup='menu']") || null;
      dialog.classList.add("active");
      window.FocusTrap?.activate(dialog, () => this.closeChangeFrom());
      form.elements.amount.focus();
      form.elements.amount.select();
    },

    hideChangeFrom() {
      const dialog = byId(CHANGE_FROM);
      if (!dialog) return;
      window.FocusTrap?.deactivate(dialog);
      dialog.classList.remove("active");
    },

    closeChangeFrom() {
      this.hideChangeFrom();
      if (this.changeFromOpener?.isConnected) this.changeFromOpener.focus();
      this.changeFromOpener = null;
    },

    async saveChangeFrom(form) {
      const { forecastId, month, label } = form.dataset;
      const submit = document.querySelector('[data-testid="plan-change-from-submit"]');
      if (submit) submit.disabled = true;
      try {
        const amount = Number(form.elements.amount.value);
        const { data: change } = await window.fetchJson(`/api/forecast/items/${forecastId}/change-from`, { method: "POST", body: JSON.stringify({ month, amount }) });
        this.hideChangeFrom();
        await this.changedFrom({ forecastId, label, amount, month }, change);
      } catch (error) {
        this.showDialogError(form, error.message);
      } finally {
        if (submit) submit.disabled = false;
      }
    },

    // Change from and Update plan land here: the reloaded page, then Undo puts the line back as it was.
    async changedFrom({ forecastId, label, amount, month }, change) {
      await this.reloadForecastView();
      const undo = () =>
        this.write(`/api/forecast/items/${forecastId}/change-from/undo`, { method: "POST", body: JSON.stringify(change) }, () => this.reloadForecastView());
      this.notice(`${label} is ${money(amount)} from ${monthLabel(month)}.`, undo, true);
    },

    showDialogError(form, message) {
      let alert = form.querySelector('[role="alert"]');
      if (!alert) {
        alert = document.createElement("div");
        alert.className = "alert alert-error";
        alert.setAttribute("role", "alert");
        alert.dataset.testid = "plan-change-from-error";
        form.prepend(alert);
      }
      alert.textContent = message;
    },

    // Add and Dismiss in From your history land here with what they did; Undo takes it back.
    offerUndo() {
      const results = document.querySelector(RESULTS);
      if (!results || results.dataset.undoOffered === "true") return;
      const { undoAdded, undoDismissedKey, undoDismissedLabel } = results.dataset;
      if (!undoAdded && !undoDismissedKey) return;
      results.dataset.undoOffered = "true";
      const reload = () => this.reloadForecastView();
      if (undoAdded) {
        const ids = JSON.parse(undoAdded);
        const body = JSON.stringify({ ids });
        this.notice(ids.length === 1 ? "Added to your plan." : `Added ${ids.length} to your plan.`, () =>
          this.write("/api/forecasts/recurring/undo", { method: "POST", body }, reload),
        );
        return;
      }
      const body = JSON.stringify({ key: undoDismissedKey });
      this.notice(`Dismissed ${undoDismissedLabel}.`, () => this.write("/api/forecasts/recurring/restore", { method: "POST", body }, reload));
    },
  };

  window.ForecastController = ForecastController;

  // Row writes reload the page they came from, which a filter change just moved.
  document.addEventListener("htmx:pushedIntoHistory", () => {
    const content = byId("forecastContent");
    if (content && root()) content.dataset.reloadUrl = window.location.pathname + window.location.search;
  });
  document.addEventListener("DOMContentLoaded", () => ForecastController.init());
  document.addEventListener("htmx:afterSwap", () => ForecastController.init());
  document.addEventListener("htmx:historyRestore", () => ForecastController.init());
  ForecastController.init();
})();
