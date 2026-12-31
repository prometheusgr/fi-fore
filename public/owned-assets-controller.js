/** What the household owns (#2501): the Owned group on Accounts. Add, Edit and a thing's rate (#2611) open in place; Remove acts at once and offers Undo */
(function () {
  // Swapped-in content re-runs this script; keep one controller and re-init it.
  if (window.OwnedAssetsController) {
    window.OwnedAssetsController.init();
    return;
  }

  const PATH = "/api/owned-assets";

  const OwnedAssetsController = {
    init() {
      this.bindGroup();
      this.openFromHash();
    },

    group() {
      return document.querySelector('[data-testid="owned-group"]');
    },

    // Idempotent: a re-init after an HTMX swap must not double-bind the container.
    bindGroup() {
      const group = this.group();
      if (!group || group.dataset.bound === "true") return;
      group.dataset.bound = "true";
      group.addEventListener("click", (event) => this.handleClick(event));
      group.addEventListener("submit", (event) => {
        event.preventDefault();
        if (event.target.matches(".owned-rate")) this.saveRate(event.target);
        else this.save(event.target);
      });
      group.addEventListener("change", (event) => {
        const form = event.target.closest(".owned-form");
        if (event.target.matches('[name="loan_account_id"]')) this.syncNewLoan(form);
        else if (event.target.matches('[name="kind"]')) this.syncKind(form);
        else if (event.target.matches('[name="loan_term_years"]')) this.syncNewLoan(form, false);
      });
      group.addEventListener("input", (event) => {
        if (event.target.matches('[name="purchase_month"]')) this.syncNewLoan(event.target.closest(".owned-form"), false);
      });
      group.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        if (event.target.closest(".owned-rate-edit")) this.closeRate(event.target.closest(".owned-rate"));
        else if (event.target.closest(".owned-form")) this.closeForm(event.target.closest(".owned-form"));
      });
    },

    handleClick(event) {
      const control = event.target.closest("[data-action]");
      if (!control) return;
      const form = control.closest(".owned-form");
      if (control.dataset.action === "owned-add") this.toggleForm(this.group().querySelector(".owned-add-form"), control);
      if (control.dataset.action === "owned-edit") this.toggleForm(control.closest(".owned-row").querySelector(".owned-form"), control);
      if (control.dataset.action === "owned-cancel") this.closeForm(form);
      if (control.dataset.action === "owned-remove") this.remove(control.closest(".owned-row"));
      if (control.dataset.action === "owned-rate-edit") this.openRate(control.closest(".owned-rate"));
      if (control.dataset.action === "owned-rate-cancel") this.closeRate(control.closest(".owned-rate"));
    },

    // ========== RATE (#2611) ==========

    rateParts(form) {
      return { show: form.querySelector('[data-action="owned-rate-edit"]'), edit: form.querySelector(".owned-rate-edit"), error: form.querySelector(".owned-rate-error") };
    },

    openRate(form) {
      if (!form) return;
      const editForm = form.closest(".owned-row")?.querySelector(".owned-form");
      if (editForm && !editForm.hidden) this.closeForm(editForm, false);
      const parts = this.rateParts(form);
      parts.edit.hidden = false;
      parts.show.hidden = true;
      parts.show.setAttribute("aria-expanded", "true");
      form.elements.growth_rate.focus();
    },

    closeRate(form, focus = true) {
      if (!form) return;
      const parts = this.rateParts(form);
      parts.edit.hidden = true;
      parts.error.textContent = "";
      form.reset();
      parts.show.hidden = false;
      parts.show.setAttribute("aria-expanded", "false");
      if (focus) parts.show.focus();
    },

    showRateError(form, message) {
      const parts = this.rateParts(form);
      parts.error.innerHTML = "";
      const alertEl = document.createElement("div");
      alertEl.className = "alert alert-error";
      alertEl.setAttribute("role", "alert");
      alertEl.textContent = message;
      parts.error.append(alertEl);
      form.elements.growth_rate.focus();
    },

    async saveRate(form) {
      // Text the number field can't read reaches here as blank; it must not hand the rate back to the default.
      if (form.elements.growth_rate.validity.badInput) {
        this.showRateError(form, "Type the rate as a number, such as -8 for a loss of 8% a year.");
        return;
      }
      const id = form.closest(".owned-row").dataset.ownedId;
      const save = form.querySelector('[type="submit"]');
      save.disabled = true;
      try {
        await window.fetchJson(`${PATH}/${id}/growth-rate`, { method: "PUT", body: JSON.stringify({ growth_rate: form.elements.growth_rate.value }) });
        await this.reload();
        document.querySelector(`#owned-${id} [data-action="owned-rate-edit"]`)?.focus();
      } catch (error) {
        this.showRateError(form, error.message);
        save.disabled = false;
      }
    },

    openerOf(form) {
      const row = form.closest(".owned-row");
      return row ? row.querySelector('[data-action="owned-edit"]') : this.group().querySelector('[data-action="owned-add"]');
    },

    toggleForm(form, opener) {
      if (!form) return;
      if (!form.hidden) {
        this.closeForm(form);
        return;
      }
      this.group().querySelectorAll(".owned-form:not([hidden])").forEach((open) => this.closeForm(open, false));
      this.group().querySelectorAll(".owned-rate-edit:not([hidden])").forEach((open) => this.closeRate(open.closest(".owned-rate"), false));
      form.hidden = false;
      opener.setAttribute("aria-expanded", "true");
      form.closest(".owned-row")?.classList.add("is-editing");
      (form.querySelector('[name="name"]') || form.querySelector('[name="value"]')).focus();
    },

    // Only a home asks its address and when it was bought, only a car its year, make and model; the Add form's Kind decides, an Edit form has them or not from the start.
    syncKind(form) {
      for (const kind of ["home", "car"]) {
        form.querySelectorAll(`.owned-${kind}-only`).forEach((field) => {
          field.hidden = form.elements.kind.value !== kind;
        });
      }
      this.syncNewLoan(form, false);
    },

    // + New loan shows the loan's name and rate; a home's purchase month adds the term and payoff line.
    syncNewLoan(form, focus = true) {
      const fields = form.querySelector(".owned-new-loan");
      const wanted = form.elements.loan_account_id.value === "new";
      fields.hidden = !wanted;
      form.elements.new_loan_name.required = wanted;
      const purchase = form.elements.purchase_month?.value;
      const showTerm = wanted && Boolean(purchase) && !form.querySelector(".owned-purchased")?.hidden;
      form.querySelector(".owned-term").hidden = !showTerm;
      form.querySelector(".owned-payoff").textContent = showTerm ? this.payoffWords(purchase, Number(form.elements.loan_term_years.value)) : "";
      if (wanted && focus) form.elements.new_loan_name.focus();
    },

    payoffWords(purchase, years) {
      const label = (month) => window.LocalDate.monthLabel(month, "short");
      return `Purchased ${label(purchase)} + ${years} years = paid off ${label(window.LocalDate.addMonths(purchase, years * 12))}`;
    },

    // Cancel puts the fields back as they were, so a reopened form shows the saved values.
    closeForm(form, focus = true) {
      if (!form) return;
      form.reset();
      if (form.elements.kind) this.syncKind(form);
      else this.syncNewLoan(form, false);
      form.querySelector('[role="alert"]')?.remove();
      form.hidden = true;
      form.closest(".owned-row")?.classList.remove("is-editing");
      const opener = this.openerOf(form);
      opener?.setAttribute("aria-expanded", "false");
      if (focus) opener?.focus();
    },

    // The paid-for card's Edit lands on #owned-<id> with that row's form open; Year's Own rates on #owned-<id>-rate with its rate open.
    openFromHash() {
      const match = /^#owned-(\d+)(-rate)?$/.exec(window.location.hash);
      const row = match && document.getElementById(`owned-${match[1]}`);
      const form = row?.querySelector(match?.[2] ? ".owned-rate-edit" : ".owned-form");
      if (!form || !form.hidden) return;
      // Once: a reload after Save keeps the address, so the hash goes.
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      row.scrollIntoView({ block: "center" });
      if (match[2]) this.openRate(form.closest(".owned-rate"));
      else this.toggleForm(form, row.querySelector('[data-action="owned-edit"]'));
    },

    payload(form) {
      const data = new FormData(form);
      const row = form.closest(".owned-row");
      const saved = row ? JSON.parse(row.dataset.owned) : {};
      return {
        kind: data.get("kind") ?? saved.kind,
        name: data.get("name") ?? saved.name,
        value: data.get("value"),
        value_month: data.get("value_month"),
        purchase_month: data.get("purchase_month"),
        address: data.get("address"),
        vehicle_year: data.get("vehicle_year"),
        vehicle_make: data.get("vehicle_make"),
        vehicle_model: data.get("vehicle_model"),
        loan_term_years: data.get("loan_term_years"),
        loan_account_id: data.get("loan_account_id"),
        new_loan_name: data.get("new_loan_name"),
        new_loan_rate: data.get("new_loan_rate"),
      };
    },

    async save(form) {
      const row = form.closest(".owned-row");
      const submit = form.querySelector('[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        await window.fetchJson(row ? `${PATH}/${row.dataset.ownedId}` : PATH, { method: row ? "PUT" : "POST", body: JSON.stringify(this.payload(form)) });
        await this.reload();
        this.focusAfterSave(row);
      } catch (error) {
        this.showFormError(form, error.message);
        if (submit) submit.disabled = false;
      }
    },

    focusAfterSave(row) {
      const id = row?.dataset.ownedId;
      const target = id ? document.querySelector(`#owned-${id} [data-action="owned-edit"]`) : this.group()?.querySelector('[data-action="owned-add"]');
      target?.focus();
    },

    showFormError(form, message) {
      let alertEl = form.querySelector('[role="alert"]');
      if (!alertEl) {
        alertEl = document.createElement("div");
        alertEl.className = "alert alert-error";
        alertEl.setAttribute("role", "alert");
        alertEl.dataset.testid = "owned-error";
        form.prepend(alertEl);
      }
      alertEl.textContent = message;
    },

    async remove(row) {
      if (!row || row.dataset.pending === "true") return;
      row.dataset.pending = "true";
      const { id, ...fields } = JSON.parse(row.dataset.owned);
      const name = row.dataset.ownedName;
      try {
        await window.fetchJson(`${PATH}/${id}`, { method: "DELETE" });
        await this.reload();
        this.offerUndo(name, fields);
      } catch (error) {
        delete row.dataset.pending;
        this.showFormError(row.querySelector(".owned-form"), `Couldn't remove ${name}: ${error.message}`);
      }
    },

    offerUndo(name, fields) {
      const anchor = this.group();
      if (!anchor || !window.UndoNotice) return;
      window.UndoNotice.show({ anchor, message: `${name} removed.`, focus: true, onUndo: () => this.restore(name, fields) });
    },

    async restore(name, fields) {
      try {
        await window.fetchJson(PATH, { method: "POST", body: JSON.stringify(fields) });
        await this.reload();
      } catch (error) {
        window.AccountsController?.showPageError(`Couldn't put back ${name}: ${error.message}`);
      }
    },

    reload() {
      if (window.AccountsController) return window.AccountsController.reloadAccountsPage();
      window.location.reload();
      return Promise.resolve();
    },
  };

  window.OwnedAssetsController = OwnedAssetsController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => OwnedAssetsController.init());
  } else {
    OwnedAssetsController.init();
  }
  document.addEventListener("htmx:afterSwap", () => OwnedAssetsController.init());
})();
