/** What-if (#2466): New what-if, each what-if's ⋯ menu, its lines' in-place form, which what-if a phone shows, Add to plan / Take out (#2467), A plan item changes… (#2748) */
(function () {
  if (window.WhatIfController) {
    window.WhatIfController.init();
    return;
  }

  const ROOT = '[data-controller="whatif"]';
  const DIALOG = "#whatif-dialog";
  const PAGE = "/api/scenarios";
  // A history restore brings back nodes that say data-bound but carry no listeners, so bound roots are tracked by identity.
  const bound = new WeakSet();
  let documentBound = false;

  const byId = (id) => document.getElementById(id);
  const root = () => document.querySelector(ROOT);
  const dialog = () => document.querySelector(DIALOG);
  const forms = () => window.ForecastFormController;
  const readJson = (value) => JSON.parse(value || "null") ?? {};
  // The plan form's value for "every N months", as forecast-form-controller.js names it.
  const EVERY_N_MONTHS = "every_n_months";

  function compared() {
    const ids = (root()?.dataset.compare || "").split(",").filter(Boolean);
    return ids.map(Number);
  }

  const maxCompared = () => Number(root()?.dataset.maxCompare) || 1;

  // The page's address, as whatIfPageUrl() builds it on the server: Together stays on while two or more are chosen.
  function pageUrl(ids) {
    const unique = [...new Set(ids)].slice(0, maxCompared());
    const together = root()?.dataset.together === "true" && unique.length >= 2 ? "&together=1" : "";
    return `${PAGE}?compare=${unique.join(",")}${together}`;
  }

  const WhatIfController = {
    focusReturn: null,
    openPlan: null,
    // A starter's new what-if, whose first line opens once the page that shows it is in.
    editAfterLoad: null,
    // Changes to a new amount: the new line opens, unsaved, once the page with the stop is in.
    addAfterLoad: null,

    init() {
      this.bindDocument();
      const page = root();
      if (!page || bound.has(page)) return;
      bound.add(page);
      page.dataset.bound = "true";
      this.closePlanPopover({ refocus: false });
      page.addEventListener("click", (event) => this.onClick(event));
      page.addEventListener("submit", (event) => {
        const form = event.target.closest("[data-plan-form], [data-change-form]");
        if (!form) return;
        event.preventDefault();
        if (form.matches("[data-change-form]")) this.saveChange(form);
        else this.savePlan(form);
      });
      page.addEventListener("change", (event) => {
        const form = event.target.closest("[data-plan-form]");
        if (form && event.target.name === "month") this.showPlanMonth(form);
      });
    },

    // The dialog and the shared form sit outside the page root, so their events are delegated on document once.
    bindDocument() {
      if (documentBound) return;
      documentBound = true;
      document.addEventListener("click", (event) => {
        const close = event.target.closest(`${DIALOG} [data-action="whatif-dialog-close"]`);
        if (close || event.target === dialog()) this.closeDialog();
      });
      document.addEventListener("submit", (event) => {
        if (event.target !== byId("whatif-form")) return;
        event.preventDefault();
        this.saveDialog(event.target);
      });
    },

    onClick(event) {
      const action = event.target.closest("[data-action]");
      if (!action) return;
      const id = action.dataset.scenarioId;
      const handlers = {
        "whatif-new-starter": () => this.startFrom(action.dataset.starterName, readJson(action.dataset.starterItems), readJson(action.dataset.starterOpens)),
        "whatif-new-blank": () => this.openDialog(null),
        "whatif-rename": () => this.openDialog(readJson(action.dataset.scenario)),
        "whatif-duplicate": () => this.duplicate(id),
        "whatif-plan-open": () => this.openPlanPopover(action),
        "whatif-plan-cancel": () => this.closePlanPopover(),
        "whatif-delete": () => this.remove(id, action.dataset.name),
        "whatif-add-line": () => this.addLine(action),
        "whatif-show": () => this.show(action),
        "plan-edit": () => this.editLine(action),
        "plan-edit-category": () => this.editLine(action, "forecast-category"),
        "plan-delete": () => this.deleteLine(action.dataset.forecastId, action.dataset.label),
      };
      handlers[action.dataset.action]?.();
    },

    // htmx pushes the address itself, so its history cache stays keyed to the page each snapshot shows.
    go(url) {
      if (!window.htmx?.ajax) {
        window.location.href = url;
        return Promise.resolve();
      }
      const source = document.createElement("span");
      source.hidden = true;
      source.setAttribute("hx-push-url", "true");
      document.body.append(source);
      return window.htmx.ajax("GET", url, { source, target: "#main", swap: "innerHTML" }).finally(() => source.remove());
    },

    reload() {
      const url = root()?.dataset.reloadUrl || PAGE;
      if (window.htmx?.ajax) return window.htmx.ajax("GET", url, { target: "#main", swap: "innerHTML" });
      window.location.href = url;
      return Promise.resolve();
    },

    // A new what-if joins the comparison; a full one drops its oldest.
    showWith(id) {
      const others = compared().filter((c) => c !== id);
      return this.go(pageUrl([...others.slice(-(maxCompared() - 1)), id]));
    },

    async write(url, init, then) {
      try {
        const result = await window.fetchJson(url, init);
        await then(result);
      } catch (error) {
        this.showError(error.message);
      }
    },

    showError(message) {
      const page = root();
      if (!page) return;
      let alert = page.querySelector('[data-testid="whatif-error"]');
      if (!alert) {
        alert = document.createElement("div");
        alert.className = "alert alert-error";
        alert.setAttribute("role", "alert");
        alert.dataset.testid = "whatif-error";
        page.prepend(alert);
      }
      alert.textContent = message;
    },

    notice(message, onUndo, focus = true) {
      const page = root();
      const anchor = page?.querySelector(".whatif-bar") || page?.firstElementChild;
      if (anchor && window.UndoNotice) window.UndoNotice.show({ anchor, message, onUndo, focus });
    },

    // The server builds a starter's lines from this month on: a lever's carry the household's own amounts (#2579).
    startFrom(name, items, opens) {
      const month = root()?.dataset.newMonth;
      const body = JSON.stringify({ name, start_month: month, items: Array.isArray(items) ? items : [] });
      this.write(PAGE, { method: "POST", body }, (created) => {
        this.editAfterLoad = opens?.title ? { id: created.id, ...opens } : null;
        return this.showWith(created.id);
      });
    },

    // The line the starter names opens ready for the household's amount, saved the way its money goes; none when every line came filled.
    openPendingEdit() {
      this.openPendingAdd();
      const pending = this.editAfterLoad;
      if (!pending) return;
      const group = document.querySelector(`[data-testid="whatif-group"][data-scenario-id="${pending.id}"]`);
      if (!group) return;
      this.editAfterLoad = null;
      const edit = [...group.querySelectorAll('[data-action="plan-edit"]')].find((control) => readJson(control.dataset.item).title === pending.title);
      if (edit) this.editLine(edit, null, pending.sign);
    },

    openPendingAdd() {
      const pending = this.addAfterLoad;
      if (!pending) return;
      const group = document.querySelector(`[data-testid="whatif-group"][data-scenario-id="${pending.scenario_id}"]`);
      if (!group) return;
      this.addAfterLoad = null;
      const { sign, interval_months: interval, ...presets } = pending;
      const frequency = interval ? EVERY_N_MONTHS : presets.frequency;
      this.openLineForm(group, { ...presets, frequency, interval_months: interval }, { amountSign: sign, keepStart: true });
      byId("forecast-amount")?.focus();
    },

    duplicate(id) {
      this.write(`${PAGE}/${id}/duplicate`, { method: "POST" }, (copy) => this.showWith(copy.id));
    },

    remove(id, name) {
      const scenarioId = Number(id);
      const restore = () => this.write(`${PAGE}/${scenarioId}/restore`, { method: "POST" }, () => this.showWith(scenarioId));
      this.write(`${PAGE}/${scenarioId}`, { method: "DELETE" }, async () => {
        await this.go(pageUrl(compared().filter((c) => c !== scenarioId)));
        this.notice(`Deleted ${name}.`, restore);
      });
    },

    // Add to plan… and Take out of the plan…: one popover open at a time, a sheet on a phone.
    openPlanPopover(opener) {
      this.closePlanPopover();
      const box = byId(opener.dataset.popover);
      if (!box) return;
      const menu = opener.closest(".row-menu");
      const back = menu ? menu.querySelector("[aria-haspopup='menu']") : opener;
      const trigger = root()?.querySelector(`[aria-controls="${opener.dataset.popover}"]`);
      this.openPlan = { box, back, trigger };
      this.setPlanError(box, "");
      box.hidden = false;
      trigger?.setAttribute("aria-expanded", "true");
      window.FocusTrap?.activate(box, () => this.closePlanPopover());
      box.querySelector("select")?.focus();
    },

    closePlanPopover({ refocus = true } = {}) {
      const open = this.openPlan;
      if (!open) return;
      this.openPlan = null;
      open.box.hidden = true;
      window.FocusTrap?.deactivate(open.box);
      open.trigger?.setAttribute("aria-expanded", "false");
      if (refocus && open.back?.isConnected) open.back.focus();
    },

    showPlanMonth(form) {
      const select = form.elements.month;
      const words = select.options[select.selectedIndex]?.textContent || "";
      form.querySelectorAll("[data-month-words]").forEach((span) => {
        span.textContent = words;
      });
    },

    setPlanError(box, message) {
      const alert = box.querySelector('[data-testid="whatif-plan-error"]');
      if (!alert) return;
      alert.textContent = message;
      alert.hidden = !message;
    },

    async savePlan(form) {
      const month = form.elements.month.value;
      const words = form.elements.month.selectedOptions[0]?.textContent || month;
      const ids = form.dataset.ids.split(",").map(Number);
      const name = form.dataset.noticeName;
      const takingOut = form.dataset.mode === "take-out";
      const url = takingOut ? `${PAGE}/${ids[0]}/take-out` : `${PAGE}/plan`;
      const body = JSON.stringify(takingOut ? { month } : { ids, month });
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      let change;
      try {
        change = await window.fetchJson(url, { method: "POST", body });
      } catch (error) {
        submit.disabled = false;
        this.setPlanError(form.closest(".whatif-popover"), error.message);
        return;
      }
      this.closePlanPopover({ refocus: false });
      const undo = () => this.write(`${PAGE}/plan/undo`, { method: "POST", body: JSON.stringify(change) }, () => this.reload());
      await this.reload().catch((error) => this.showError(error.message));
      this.notice(takingOut ? `Took ${name} out of the plan from ${words}.` : `Added ${name} to the plan from ${words}.`, undo);
    },

    // A plan item changes…: the stop goes in at once with an Undo; a change of amount then opens the new line, which keeps the focus.
    async saveChange(form) {
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      const body = JSON.stringify({ forecast_id: Number(form.elements.forecast_id.value), change: form.elements.change.value });
      let result;
      try {
        result = await window.fetchJson(`${PAGE}/${form.dataset.scenarioId}/plan-item-changes`, { method: "POST", body });
      } catch (error) {
        submit.disabled = false;
        this.setPlanError(form.closest(".whatif-popover"), error.message);
        return;
      }
      this.closePlanPopover({ refocus: false });
      this.addAfterLoad = result.replacement;
      await this.reload().catch((error) => {
        this.addAfterLoad = null;
        this.showError(error.message);
      });
      this.notice(`${result.line.title} in ${form.dataset.name}.`, () => this.removeLine(result.line.id), !result.replacement);
    },

    removeLine(id) {
      this.write(`/api/forecast/items/${id}`, { method: "DELETE" }, () => this.reload());
    },

    rowOf(control) {
      return control.closest("[data-forecast-id]");
    },

    // A starter's line still at $0 keeps no sign, so it takes the way its money goes from its title.
    signOf(item) {
      if (Number(item.amount) !== 0) return null;
      return readJson(root()?.dataset.lineSigns)[item.title] || null;
    },

    editLine(control, focusId, amountSign = null) {
      const row = this.rowOf(control);
      const item = readJson(control.dataset.item);
      forms().openEdit(item, { after: row, onSaved: () => this.reload(), amountSign: amountSign || this.signOf(item) });
      if (focusId) byId(focusId)?.focus();
    },

    addLine(button) {
      const group = button.closest('[data-testid="whatif-group"]');
      this.openLineForm(group, { scenario_id: button.dataset.scenarioId, target_month: button.dataset.startMonth, frequency: "monthly" });
    },

    openLineForm(group, presets, place = {}) {
      const lines = group.querySelector('[data-testid="whatif-lines"]');
      forms().openAdd(presets, { after: lines.lastElementChild || lines, onSaved: () => this.reload(), ...place });
    },

    deleteLine(id, label) {
      const restore = () => this.write(`/api/forecast/items/${id}/restore`, { method: "POST" }, () => this.reload());
      this.write(`/api/forecast/items/${id}`, { method: "DELETE" }, async () => {
        await this.reload();
        this.notice(`Deleted ${label}.`, restore);
      });
    },

    // Phone: one what-if at a time against the plan, in the chart, the splits and the columns alike.
    show(button) {
      const page = root();
      const key = button.dataset.col;
      button.parentElement.querySelectorAll("[data-col]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      const picks = [...button.parentElement.querySelectorAll("[data-col]")].map((b) => b.dataset.col);
      picks.forEach((pick) => {
        page.querySelectorAll(`.whatif-split[data-col="${pick}"], .whatif-compare [data-col="${pick}"], .nw-chart [data-series="${pick}"]`).forEach((el) => {
          el.classList.toggle("is-phone-hidden", pick !== key);
        });
      });
    },

    openDialog(scenario) {
      const box = dialog();
      const form = byId("whatif-form");
      if (!box || !form) return;
      form.reset();
      this.setDialogError("");
      const title = box.querySelector(".modal-header h2");
      title.textContent = scenario ? "Rename and dates" : "New what-if";
      form.elements.id.value = scenario ? scenario.id : "";
      form.elements.name.value = scenario ? scenario.name : "";
      form.elements.start_month.value = scenario ? scenario.start_month : this.newMonth();
      form.elements.end_month.value = (scenario && scenario.end_month) || "";
      this.focusReturn = document.activeElement;
      box.classList.add("active");
      window.FocusTrap?.activate(box, () => this.closeDialog());
      form.elements.name.focus();
    },

    newMonth() {
      return root()?.dataset.newMonth || "";
    },

    closeDialog() {
      const box = dialog();
      if (!box || !box.classList.contains("active")) return;
      box.classList.remove("active");
      window.FocusTrap?.deactivate(box);
      const back = this.focusReturn;
      this.focusReturn = null;
      if (back && document.contains(back)) back.focus();
    },

    setDialogError(message) {
      const alert = dialog()?.querySelector('[data-testid="whatif-dialog-error"]');
      if (!alert) return;
      alert.textContent = message;
      alert.hidden = !message;
    },

    async saveDialog(form) {
      const values = Object.fromEntries(new FormData(form));
      const body = JSON.stringify({ name: values.name.trim(), start_month: values.start_month, end_month: values.end_month || null });
      const editing = Boolean(values.id);
      try {
        const saved = editing
          ? await window.fetchJson(`${PAGE}/${values.id}`, { method: "PUT", body })
          : await window.fetchJson(PAGE, { method: "POST", body });
        this.closeDialog();
        await (editing ? this.reload() : this.showWith(saved.id));
      } catch (error) {
        this.setDialogError(`Couldn't save the what-if: ${error.message}`);
      }
    },
  };

  window.WhatIfController = WhatIfController;

  document.addEventListener("DOMContentLoaded", () => WhatIfController.init());
  document.addEventListener("htmx:afterSwap", () => WhatIfController.init());
  document.addEventListener("htmx:historyRestore", () => WhatIfController.init());
  // After settle: htmx puts a swapped element's server attributes back while settling, which would close a form opened on swap.
  document.addEventListener("htmx:afterSettle", () => WhatIfController.openPendingEdit());
  WhatIfController.init();
})();
