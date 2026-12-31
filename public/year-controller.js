// Year (#2485): assumption chips edit in place, year rows open to their months, a year picked on the chart lists its accounts (#2583); htmx swaps the page and the months.
(function () {
  if (window.YearController) {
    window.YearController.init();
    return;
  }

  const ROOT = '[data-controller="year"]';
  const LOAD_FAILED = `<div class="alert alert-error" role="alert">Couldn't load the months. Try again.</div>`;
  const SAVE_FAILED = `<div class="alert alert-error" role="alert">Couldn't save. Check the connection and try again.</div>`;

  const YearController = {
    documentBound: false,

    init() {
      this.bindDocument();
      const root = document.querySelector(ROOT);
      if (!root || root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("click", (event) => this.onClick(event));
      root.addEventListener("keydown", (event) => this.onKeydown(event));
      root.addEventListener("pointerover", (event) => this.onPointerOver(event));
      root.querySelector(".nw-chart-targets")?.addEventListener("pointerleave", () => this.onPointerLeaveChart(root));
      this.restoreFocus(root);
    },

    // Once per page: htmx events reach the document whichever page body is current.
    bindDocument() {
      if (this.documentBound) return;
      this.documentBound = true;
      document.addEventListener("htmx:sendError", (event) => this.onSendError(event));
      document.addEventListener("htmx:beforeHistorySave", () => {
        document.querySelectorAll(ROOT).forEach((root) => delete root.dataset.bound);
      });
    },

    onClick(event) {
      const action = event.target.closest("[data-action]");
      if (!action) return;
      if (action.dataset.action === "edit-assumption") this.openChip(action.closest("[data-chip]"));
      else if (action.dataset.action === "cancel-assumption") this.closeChip(action.closest("[data-chip]"));
      else if (action.dataset.action === "toggle-year") this.toggleYear(action);
      else if (action.dataset.action === "pick-year") this.pickYear(action, { keep: true });
      else if (action.dataset.action === "year-accounts-step") this.stepYear(action);
    },

    // A pointer resting on a year shows it; a click or tap keeps it once the pointer leaves.
    onPointerOver(event) {
      if (event.pointerType !== "mouse") return;
      const target = event.target.closest('[data-action="pick-year"]');
      if (!target) return;
      const root = target.closest(ROOT);
      this.keptYear(root);
      this.showYear(root, Number(target.dataset.year));
    },

    // The year kept by a click, a tap or a key, else the one the page drew picked.
    keptYear(root) {
      if (root.dataset.keptYear) return Number(root.dataset.keptYear);
      const drawn = root.querySelector('[data-action="pick-year"][aria-checked="true"]');
      root.dataset.keptYear = drawn ? drawn.dataset.year : "";
      return Number(root.dataset.keptYear);
    },

    onPointerLeaveChart(root) {
      const kept = this.keptYear(root);
      if (kept) this.showYear(root, kept);
    },

    pickYear(target, { keep, focus } = {}) {
      const root = target.closest(ROOT);
      const year = Number(target.dataset.year);
      this.keptYear(root);
      if (keep) {
        root.dataset.keptYear = String(year);
        this.checkYear(root, target);
        this.say(root, year);
      }
      this.showYear(root, year);
      if (focus) target.focus();
    },

    // The kept year is the radio group's one checked year and its one tab stop; a hover only previews.
    checkYear(root, target) {
      root.querySelectorAll('[data-action="pick-year"]').forEach((t) => {
        const on = t === target;
        t.setAttribute("aria-checked", String(on));
        t.tabIndex = on ? 0 : -1;
      });
    },

    say(root, year) {
      const said = root.querySelector('[data-testid="year-accounts-said"]');
      const total = this.yearFigure(root.querySelector('[data-testid="year-accounts-total"]'), year);
      if (said && total) said.textContent = `${year}: net worth ${total}`;
    },

    // The table is drawn once; each cell carries every year's text as a "|" list, first year on the table.
    yearFigure(cell, year) {
      const table = cell && cell.closest('[data-testid="year-accounts-table"]');
      if (!table) return null;
      const list = cell.dataset.totals || cell.dataset.balances || cell.dataset.growths;
      return list.split("|")[year - Number(table.dataset.firstYear)];
    },

    stepYear(button) {
      const root = button.closest(ROOT);
      const target = root.querySelector(`[data-action="pick-year"][data-year="${this.keptYear(root) + Number(button.dataset.step)}"]`);
      if (target) this.pickYear(target, { keep: true });
    },

    // One year's table shows, its chart year marked, the steppers naming the years either side.
    showYear(root, year) {
      const targets = [...root.querySelectorAll('[data-action="pick-year"]')];
      const target = targets.find((t) => Number(t.dataset.year) === year);
      if (!target) return;
      root.querySelectorAll('[data-testid="year-accounts-table"]').forEach((table) => {
        table.dataset.year = String(year);
        table.querySelectorAll("[data-totals], [data-balances], [data-growths]").forEach((cell) => {
          cell.textContent = this.yearFigure(cell, year);
        });
        table.querySelectorAll("[data-year-label]").forEach((label) => {
          label.textContent = String(year);
        });
      });
      const label = root.querySelector('[data-testid="year-accounts-year"]');
      if (label) label.textContent = String(year);
      const marker = root.querySelector('[data-testid="net-worth-marker"]');
      if (marker) {
        marker.dataset.year = String(year);
        marker.style.left = target.dataset.x;
      }
      root.querySelectorAll('[data-action="year-accounts-step"]').forEach((button) => {
        const to = year + Number(button.dataset.step);
        const can = targets.some((t) => Number(t.dataset.year) === to);
        button.disabled = !can;
        button.setAttribute("aria-label", can ? `Show ${to}` : Number(button.dataset.step) < 0 ? "No earlier year" : "No later year");
      });
    },

    // Arrow keys, Home and End move along the chart's years as a radio group does, one tab stop for the group.
    onYearKey(event) {
      const target = event.target.closest('[data-action="pick-year"]');
      const targets = [...target.parentElement.querySelectorAll('[data-action="pick-year"]')];
      const at = targets.indexOf(target);
      const to = { ArrowLeft: at - 1, ArrowUp: at - 1, ArrowRight: at + 1, ArrowDown: at + 1, Home: 0, End: targets.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      const next = targets[Math.max(0, Math.min(targets.length - 1, to))];
      this.pickYear(next, { keep: true, focus: true });
    },

    onKeydown(event) {
      if (event.target.closest?.('[data-action="pick-year"]')) {
        this.onYearKey(event);
        return;
      }
      if (event.key !== "Escape") return;
      const chip = event.target.closest("[data-chip]");
      if (!chip || this.editOf(chip).hidden) return;
      event.preventDefault();
      this.closeChip(chip);
    },

    editOf(chip) {
      return chip.querySelector(".year-chip-edit");
    },

    showOf(chip) {
      return chip.querySelector('[data-action="edit-assumption"]');
    },

    openChip(chip) {
      if (!chip) return;
      const edit = this.editOf(chip);
      edit.hidden = false;
      this.showOf(chip).hidden = true;
      this.showOf(chip).setAttribute("aria-expanded", "true");
      edit.querySelector("input[name=value]")?.focus();
    },

    closeChip(chip) {
      if (!chip) return;
      const edit = this.editOf(chip);
      edit.hidden = true;
      chip.querySelector(".year-chip-error").innerHTML = "";
      const show = this.showOf(chip);
      show.hidden = false;
      show.setAttribute("aria-expanded", "false");
      show.focus();
    },

    // The whole head opens its year; a click on the button itself toggles once.
    toggleYear(action) {
      const row = action.closest(".year-row");
      const button = row?.querySelector("button.year-row-toggle");
      if (!button) return;
      if (action !== button) {
        button.click();
        return;
      }
      const open = button.getAttribute("aria-expanded") !== "true";
      const panel = document.getElementById(button.getAttribute("aria-controls"));
      button.setAttribute("aria-expanded", String(open));
      panel.hidden = !open;
      if (open) this.retryFailedLoad(button, panel);
    },

    // The months load once; reopening a year whose load failed asks again.
    retryFailedLoad(button, panel) {
      const url = button.getAttribute("hx-get");
      if (!url || !panel.querySelector(".alert-error") || !window.htmx) return;
      window.htmx.ajax("GET", url, { target: panel });
    },

    // After a chip saves, the page comes back with focus on that chip, not on the top of the page.
    restoreFocus(root) {
      const focus = root.dataset.focus;
      if (!focus) return;
      delete root.dataset.focus;
      root.querySelector(`[data-testid="${focus}"] [data-action="edit-assumption"]`)?.focus();
    },

    // htmx names the swap target as the event's elt; the element that sent the request is the requestConfig's.
    chipOf(detail) {
      const sender = detail.requestConfig?.elt ?? detail.elt;
      return sender?.closest?.(`${ROOT} [data-chip]`) ?? null;
    },

    onSendError(event) {
      const detail = event.detail;
      const chip = this.chipOf(detail);
      if (chip) chip.querySelector(".year-chip-error").innerHTML = SAVE_FAILED;
      else if (detail.target?.matches?.(`${ROOT} .year-months`)) detail.target.innerHTML = LOAD_FAILED;
    },
  };

  window.YearController = YearController;
  document.addEventListener("DOMContentLoaded", () => YearController.init());
  document.addEventListener("htmx:afterSwap", () => YearController.init());
  YearController.init();
})();
