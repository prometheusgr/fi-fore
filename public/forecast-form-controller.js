/** The shared forecast form (#forecast-modal): Add, Edit and Create-from-transaction on every page (#1564) */
(function () {
  if (window.ForecastFormController) {
    window.ForecastFormController.init();
    return;
  }

  const MODAL = "#forecast-modal";
  const EVERY_N_MONTHS = "every_n_months";
  // An average of one charge is that charge, so the helper shows it from two on.
  const MIN_CHARGES_FOR_AVERAGE = 2;

  const MODES = {
    add: { title: "Add plan item", save: "Save", focus: "forecast-category" },
    edit: { title: "Edit plan item", save: "Save changes", focus: "forecast-amount" },
    create: { title: "Create plan item", save: "Create plan item", focus: "forecast-category" },
    update: { title: "Update plan", save: "Update plan", focus: "forecast-update" },
  };
  const MINUS = "−";
  // An older item whose words say card payment and name no card stands in for every card's; choosing it sends nothing.
  const EVERY_CARD = "every";

  const MONTH_FIELD = {
    monthly: { label: "Starting month", help: "When this plan item starts", required: false, end: true },
    quarterly: { label: "Starting month", help: "Optional: the first month of the quarterly recurrence", required: false, end: true },
    yearly: { label: "Occurrence month *", help: "The month this yearly item occurs (e.g., August for Amazon Prime)", required: true, end: true },
    [EVERY_N_MONTHS]: { label: "First month *", help: "The bill repeats from this month", required: true, end: true },
    once: { label: "Target month *", help: "The month of this one-time item", required: true, end: false },
  };

  const byId = (id) => document.getElementById(id);
  const modal = () => document.querySelector(MODAL);
  const inModal = (selector) => document.querySelector(`${MODAL} ${selector}`);
  const isOpen = () => Boolean(modal() && modal().classList.contains("active"));
  const money = (amount) => window.FormatMoney.format(amount);
  const signedMoney = (amount) => `${amount < 0 ? MINUS : ""}${money(Math.abs(amount))}`;
  // Whole-dollar choices read as Month shows them; a charge keeps its cents.
  const choiceMoney = (amount) => `${amount < 0 ? MINUS : ""}${window.FormatMoney.format(Math.abs(amount), { whole: Number.isInteger(amount) })}`;
  const monthLabel = (month) => (window.LocalDate ? window.LocalDate.monthLabel(month) : month);

  async function sendJson(method, url, body) {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("couldn't reach the server");
    }
    const statusText = `server returned ${response.status} ${response.statusText}`;
    if (!(response.headers.get("content-type") || "").includes("application/json")) {
      throw new Error(statusText);
    }
    const data = await response.json();
    if (!response.ok || data.success === false) {
      const error = data.error;
      throw new Error((error && error.message) || (typeof error === "string" && error) || data.message || statusText);
    }
    return data;
  }

  function suggestsStart(record) {
    return Boolean(record.category && record.amount && record.frequency !== "once" && record.forecast_type !== "category");
  }

  function flattenTree(nodes) {
    return nodes.flatMap((node) => [node, ...flattenTree(node.children || [])]);
  }

  const ForecastFormController = {
    documentEventsBound: false,
    mode: "add",
    defaultMonth: "",
    transactionId: "",
    focusReturn: null,
    startPickedByUser: false,
    startRequest: 0,
    historyRequest: 0,
    pendingSuggestion: null,
    labelsLoading: null,
    lastSuggestion: null,
    history: null,
    session: 0,
    place: null,
    home: null,
    update: null,
    cardChoice: null,
    cardRequest: 0,

    init() {
      this.bindDocumentEvents();
    },

    // Delegated on document, so a form swapped in by HTMX or restored from history needs no rebinding.
    bindDocumentEvents() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;

      document.addEventListener("click", (event) => {
        if (!isOpen()) return;
        if (event.target === modal() && !this.place) {
          this.close();
          return;
        }
        const action = event.target.closest(`${MODAL} [data-action]`);
        if (action) this.handleAction(action.dataset.action, action);
      });

      document.addEventListener("change", (event) => {
        if (!event.target.closest(MODAL)) return;
        if (event.target.id === "forecast-frequency") this.updateTimingFields();
        if (event.target.closest("#forecast-update")) this.renderUpdateChoice();
        if (event.target.id === "forecast-account-type") this.updateCardField();
        if (["forecast-category", "forecast-notes", "forecast-account-type", "forecast-amount", "forecast-card-account-id"].includes(event.target.id)) this.onCardDraftChange(event.target.id);
        if (["forecast-category", "forecast-amount", "forecast-notes", "forecast-frequency", "forecast-interval-months", "forecast-type", "forecast-account-type"].includes(event.target.id)) {
          this.refreshStartSuggestion();
        }
      });

      document.addEventListener("input", (event) => {
        if (!event.target.closest(MODAL)) return;
        if (event.target.id === "forecast-target-month") {
          this.startPickedByUser = true;
          this.updateLifespan();
          this.renderSuggestion(this.lastSuggestion);
        }
        if (event.target.id === "forecast-end-month") this.updateLifespan();
        if (event.target.id === "forecast-amount") {
          this.renderAmountHelper();
          this.updateCardField();
        }
        if (event.target.id === "update-plan-other") this.pickOtherAmount();
        if (event.target.id === "update-plan-from") this.renderUpdateChoice();
      });

      document.addEventListener("submit", (event) => {
        // form.id is the input named "id", so compare the element itself.
        if (event.target !== byId("forecast-form")) return;
        event.preventDefault();
        if (this.mode === "update" && !this.allFieldsOpen()) this.submitUpdate();
        else this.submit(event.target);
      });

      // An in-place form must not ride into htmx's history snapshot, open under a row nobody can close it from.
      document.addEventListener("htmx:beforeHistorySave", () => {
        if (this.place) this.close();
      });

      document.addEventListener("keydown", (event) => {
        // Escape in the category filter box only clears the filter.
        if (event.key === "Escape" && isOpen() && !event.target.matches?.(".select-search")) this.close();
        if (event.key === "Enter" && event.target.id === "new-category-name") {
          event.preventDefault();
          this.submitNewCategory();
        }
      });
    },

    handleAction(name, control) {
      if (name === "close-forecast-modal") this.close();
      if (name === "toggle-new-category") this.toggleNewCategoryForm();
      if (name === "submit-new-category") this.submitNewCategory();
      if (name === "use-suggested-start") this.useStart(control.dataset.month);
      if (name === "use-amount") this.useAmount(control.dataset.amount);
      if (name === "toggle-all-fields") this.toggleAllFields();
    },


    // place: { after } opens the form in place under a row instead of as a dialog (#2466); { onSaved } takes over after a save.
    openAdd(presets = {}, place = null) {
      this.prepare("add", place);
      this.fill(presets);
      this.loadCards(null, presets.card_account_id);
      return this.show();
    },

    openEdit(item, place = null) {
      this.prepare("edit", place);
      this.fill({
        ...item,
        frequency: item.interval_months ? EVERY_N_MONTHS : item.frequency || "once",
      });
      byId("forecast-item-id").value = item.id || "";
      this.loadCards(item.id);
      this.show();
      this.loadHistory(item.id);
      this.labelsLoading = this.loadLabels(item.id);
      return false;
    },

    /** Update plan (#2464): the months behind the number, a short choice of amount and month, the whole form under All fields */
    openUpdate(item, { label, from, charge, onUpdated } = {}) {
      this.openEdit(item);
      this.mode = "update";
      const name = label || item.title || item.notes || item.category;
      this.update = { id: item.id, label: name, onUpdated };
      inModal(".modal-header h2").textContent = `Update ${name}`;
      this.setAllFields(false);
      this.loadUpdate(item.id, { from, charge });
      byId(MODES.update.focus).focus();
      return false;
    },

    async loadUpdate(id, { from, charge }) {
      const section = byId("forecast-update");
      const session = this.session;
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (charge !== undefined && charge !== null && charge !== "") params.set("charge", String(charge));
      section.hidden = false;
      section.setAttribute("aria-busy", "true");
      section.textContent = "Reading the months…";
      try {
        const response = await fetch(`/api/forecast/items/${encodeURIComponent(id)}/update-plan?${params.toString()}`);
        if (!response.ok) throw new Error(`server returned ${response.status} ${response.statusText}`);
        const html = await response.text();
        if (session !== this.session) return;
        if (!html.includes('data-testid="update-plan"')) throw new Error("the server sent no months");
        const waiting = document.activeElement === section;
        section.innerHTML = html;
        section.removeAttribute("aria-busy");
        this.renderUpdateChoice();
        if (waiting) section.querySelector('input[name="update_choice"]:checked')?.focus();
      } catch (error) {
        if (session !== this.session) return;
        console.error("Error reading the plan line's months:", error);
        section.removeAttribute("aria-busy");
        section.textContent = "";
        section.hidden = true;
        this.setAlert("forecast-error", `Couldn't read this line's months: ${error.message}. All fields still edit it.`);
        this.setAllFields(true);
        inModal('[data-action="toggle-all-fields"]').hidden = true;
        byId("forecast-amount").focus();
      }
    },

    updateChoice() {
      const section = byId("forecast-update");
      const plan = section.querySelector('[data-testid="update-plan"]');
      if (!plan) return null;
      const picked = section.querySelector('input[name="update_choice"]:checked');
      const sign = Number(plan.dataset.lineSign) || -1;
      const other = parseFloat(byId("update-plan-other")?.value ?? "");
      const amount = !picked || picked.value === "other" ? (isNaN(other) ? NaN : sign * Math.abs(other)) : Number(picked.dataset.amount);
      return { amount, month: byId("update-plan-from")?.value || "", plan };
    },

    pickOtherAmount() {
      const other = byId("forecast-update").querySelector('input[name="update_choice"][value="other"]');
      if (other) other.checked = true;
      this.renderUpdateChoice();
    },

    // The save button and the line under Starting say what Save will do.
    renderUpdateChoice() {
      const choice = this.updateChoice();
      if (!choice || this.mode !== "update") return;
      const { amount, month, plan } = choice;
      const keeps = plan.querySelector('[data-testid="update-plan-keeps"]');
      const starts = plan.dataset.starts;
      if (keeps && month) {
        keeps.textContent =
          starts && starts >= month
            ? `It starts in ${monthLabel(starts)}, so the whole line takes the new amount.`
            : `Months before ${monthLabel(month)} keep ${signedMoney(Number(plan.dataset.lineAmount))}.`;
      }
      if (this.allFieldsOpen()) return;
      const from = plan.dataset.once === "true" ? "" : month ? ` from ${monthLabel(month)}` : null;
      inModal('button[type="submit"]').textContent = isNaN(amount) || from === null ? "Update plan" : `Update to ${choiceMoney(amount)}${from}`;
    },

    // Update plan edits a saved line too: its start is never overwritten by a suggestion.
    editing() {
      return this.mode === "edit" || this.mode === "update";
    },

    allFieldsOpen() {
      return !byId("forecast-all-fields").hidden;
    },

    setAllFields(open) {
      const toggle = inModal('[data-action="toggle-all-fields"]');
      byId("forecast-all-fields").hidden = !open;
      toggle.hidden = this.mode !== "update";
      toggle.setAttribute("aria-expanded", String(open));
      byId("forecast-update").querySelectorAll(".update-plan-choice, .update-plan-from").forEach((part) => {
        part.hidden = open;
      });
      const from = byId("update-plan-from");
      if (from) from.disabled = open;
      // Folded fields hold the saved line; only the update's own choice is checked, by submitUpdate.
      byId("forecast-form").noValidate = this.mode === "update" && !open;
      if (this.mode !== "update") return;
      inModal('button[type="submit"]').textContent = open ? MODES.edit.save : MODES.update.save;
      if (!open) this.renderUpdateChoice();
    },

    // Opening All fields hands the picked amount to the whole form, which then saves the line as Edit does.
    toggleAllFields() {
      const open = !this.allFieldsOpen();
      const choice = this.updateChoice();
      if (open && choice && !isNaN(choice.amount)) {
        byId("forecast-amount").value = choice.amount.toFixed(2);
        this.renderAmountHelper();
        this.onCardDraftChange("forecast-amount");
      }
      this.setAllFields(open);
      if (open) byId("forecast-title").focus();
    },

    async submitUpdate() {
      const choice = this.updateChoice();
      const update = this.update;
      if (!choice || !update) return;
      if (isNaN(choice.amount) || choice.amount === 0) {
        this.setAlert("forecast-error", "Enter the new amount.");
        byId("update-plan-other")?.focus();
        return;
      }
      const once = choice.plan.dataset.once === "true";
      if (!once && !choice.month) {
        this.setAlert("forecast-error", "Pick the month it starts.");
        byId("update-plan-from").focus();
        return;
      }
      if (once) {
        byId("forecast-amount").value = choice.amount.toFixed(2);
        this.submit(byId("forecast-form"));
        return;
      }
      const saveButton = inModal('button[type="submit"]');
      saveButton.disabled = true;
      this.setAlert("forecast-error", "");
      const session = this.session;
      try {
        const result = await sendJson("POST", `/api/forecast/items/${encodeURIComponent(update.id)}/change-from`, {
          month: choice.month,
          amount: choice.amount,
        });
        const current = session === this.session;
        if (!current && isOpen()) return;
        if (current) this.close();
        update.onUpdated?.(result.data, { id: update.id, label: update.label, amount: choice.amount, month: choice.month });
      } catch (error) {
        console.error("Error updating the plan:", error);
        if (session === this.session) this.setAlert("forecast-error", `Couldn't update the plan: ${error.message}`);
      } finally {
        saveButton.disabled = false;
      }
    },

    /** Legacy signature: row buttons and other controllers open the form through window.openForecastModal */
    open(category = "", amount = "", defaultMonth = "", transactionId = "", notes = "", accountType = "") {
      this.prepare("create");
      this.defaultMonth = defaultMonth || "";
      this.transactionId = transactionId ? String(transactionId) : "";
      byId("forecast-transaction-id").value = this.transactionId;
      this.fill({ category, amount, notes, target_month: this.defaultMonth, account_type: accountType });
      this.loadCards(null);
      return this.show();
    },

    openFromTransaction(transaction) {
      const month = transaction.date ? String(transaction.date).slice(0, 7) : "";
      return this.open(
        transaction.category,
        transaction.amount.toFixed(2),
        month,
        transaction.transaction_id,
        transaction.description || "",
        transaction.account_type,
      );
    },

    prepare(mode, place = null) {
      this.reset();
      this.putBack();
      this.mode = mode;
      this.focusReturn = document.activeElement;
      this.onSaved = (place && place.onSaved) || null;
      this.setAmountSign((place && place.amountSign) || null);
      // keepStart: the month comes from elsewhere (a what-if's stop), so past charges don't suggest another (#2748).
      this.startPickedByUser = Boolean(place && place.keepStart);
      if (place && place.after) this.moveInPlace(place);
      const labels = MODES[mode];
      inModal(".modal-header h2").textContent = labels.title;
      inModal('button[type="submit"]').textContent = labels.save;
      this.setAllFields(true);
    },

    fill(values) {
      const fields = {
        category: "forecast-category",
        amount: "forecast-amount",
        frequency: "forecast-frequency",
        interval_months: "forecast-interval-months",
        target_month: "forecast-target-month",
        end_month: "forecast-end-month",
        forecast_type: "forecast-type",
        scenario_id: "forecast-scenario",
        notes: "forecast-notes",
        title: "forecast-title",
      };
      Object.entries(fields).forEach(([key, id]) => {
        if (values[key] !== undefined && values[key] !== null && values[key] !== "") byId(id).value = values[key];
      });
      const accountType = String(values.account_type || "").toLowerCase();
      const accountSelect = byId("forecast-account-type");
      if (Array.from(accountSelect.options).some((option) => option.value === accountType)) accountSelect.value = accountType;
    },

    // A what-if starter's line knows which way its money goes, so the household types the amount alone (#2579).
    setAmountSign(sign) {
      const help = byId("forecast-amount-help");
      if (!help) return;
      if (!help.dataset.text) help.dataset.text = help.textContent;
      this.amountSign = sign === 1 || sign === -1 ? sign : null;
      help.textContent = this.amountSign ? `Saved as money ${this.amountSign < 0 ? "going out" : "coming in"}.` : help.dataset.text;
    },

    moveInPlace(place) {
      const root = modal();
      this.home = document.createComment("forecast-modal");
      root.before(this.home);
      place.after.after(root);
      root.classList.add("is-in-place");
      this.place = place;
    },

    putBack() {
      const root = modal();
      const home = this.home;
      this.home = null;
      this.place = null;
      if (!root) return;
      root.classList.remove("is-in-place");
      if (home && document.contains(home)) home.replaceWith(root);
    },

    show() {
      modal().classList.add("active");
      if (this.place) modal().scrollIntoView({ block: "nearest" });
      this.updateTimingFields();
      // Edit takes its start evidence from the history response, so opening it scans history once (#1578).
      if (this.editing()) this.updateLifespan();
      else this.refreshStartSuggestion();
      byId(MODES[this.mode].focus).focus();
      return false;
    },

    close() {
      const root = modal();
      if (!root) return false;
      root.classList.remove("active");
      this.reset();
      this.putBack();
      const focusTarget = this.focusReturn;
      this.focusReturn = null;
      if (focusTarget && document.contains(focusTarget)) focusTarget.focus();
      return false;
    },

    reset() {
      const form = byId("forecast-form");
      if (!form) return;
      form.reset();
      this.session++;
      window.SelectSearchController?.filter(byId("forecast-category"), "");
      byId("forecast-item-id").value = "";
      byId("forecast-transaction-id").value = "";
      this.cardChoice = null;
      byId("forecast-card-account-id").replaceChildren(new Option("None", ""));
      this.updateCardField();
      this.defaultMonth = "";
      this.transactionId = "";
      this.startPickedByUser = false;
      this.startRequest++;
      this.historyRequest++;
      this.pendingSuggestion = null;
      this.labelsLoading = null;
      this.lastSuggestion = null;
      this.history = null;
      this.update = null;
      const update = byId("forecast-update");
      update.hidden = true;
      update.replaceChildren();
      this.setAlert("forecast-error", "");
      this.resetLabels();
      this.closeNewCategoryForm();
      window.ForecastStart.renderEvidence(inModal('[data-testid="forecast-start-evidence"]'), null);
      this.renderFirstSeen(null);
      this.renderAmountHelper();
    },

    setAlert(id, message) {
      const el = byId(id) || inModal(`[data-testid="${id}"]`);
      if (!el) return;
      el.textContent = message || "";
      el.hidden = !message;
    },


    updateTimingFields() {
      const frequency = byId("forecast-frequency").value;
      const field = MONTH_FIELD[frequency] || MONTH_FIELD.monthly;
      const group = byId("forecast-target-month-group");
      const input = byId("forecast-target-month");
      group.querySelector("label").textContent = field.label;
      group.querySelector("small").textContent = field.help;
      input.required = field.required;
      if (frequency === "once" && !this.startPickedByUser && this.defaultMonth) input.value = this.defaultMonth;

      const repeats = frequency === EVERY_N_MONTHS;
      byId("forecast-interval-group").hidden = !repeats;
      const interval = byId("forecast-interval-months");
      interval.required = repeats;
      // A hidden out-of-range value would block Save with no visible field to fix.
      if (!repeats && !interval.checkValidity()) interval.value = interval.defaultValue;
      if (repeats && !input.value) input.value = this.defaultMonth;

      byId("forecast-end-month-group").hidden = !field.end;
      if (!field.end) byId("forecast-end-month").value = "";
      this.updateLifespan();
    },

    updateLifespan() {
      const lifespan = inModal('[data-testid="forecast-start-lifespan"]');
      lifespan.hidden = byId("forecast-frequency").value === "once";
      lifespan.textContent = window.ForecastStart.lifespanText(
        byId("forecast-target-month").value,
        byId("forecast-end-month").value,
      );
    },


    suggestionRecord() {
      const frequency = byId("forecast-frequency").value;
      return {
        category: byId("forecast-category").value,
        amount: parseFloat(byId("forecast-amount").value),
        frequency,
        interval_months: frequency === EVERY_N_MONTHS ? byId("forecast-interval-months").value : undefined,
        notes: byId("forecast-notes").value,
        account_type: byId("forecast-account-type").value,
        forecast_type: byId("forecast-type").value,
        month: this.defaultMonth || undefined,
        transaction_id: this.transactionId || undefined,
      };
    },

    /** Add and create pre-fill the start from past charges; edit offers it and keeps the saved start (#533, #1149, #1564) */
    refreshStartSuggestion() {
      const record = this.suggestionRecord();
      const request = ++this.startRequest;
      if (!suggestsStart(record)) {
        this.pendingSuggestion = null;
        this.applySuggestion(null);
        return;
      }
      this.pendingSuggestion = window.ForecastStart.fetchSuggestion(record)
        .then((suggestion) => {
          if (request === this.startRequest) this.applySuggestion(suggestion);
        })
        .catch((error) => console.error("Error suggesting forecast start:", error));
    },

    applySuggestion(suggestion) {
      if (suggestion && !this.editing() && !this.startPickedByUser) {
        byId("forecast-target-month").value = suggestion.startMonth;
      }
      this.lastSuggestion = suggestion;
      this.renderSuggestion(suggestion);
      this.updateLifespan();
    },

    renderSuggestion(suggestion) {
      const evidence = inModal('[data-testid="forecast-start-evidence"]');
      if (!evidence) return;
      const options = this.editing() ? { currentStart: byId("forecast-target-month").value } : {};
      window.ForecastStart.renderEvidence(evidence, suggestion, options);
      if (!this.editing()) this.renderFirstSeen(suggestion && suggestion.firstSeen);
    },

    useStart(month) {
      if (!month) return;
      byId("forecast-target-month").value = month;
      this.startPickedByUser = true;
      this.updateLifespan();
      this.renderSuggestion(this.lastSuggestion);
    },

    renderFirstSeen(date) {
      const line = inModal('[data-testid="forecast-first-seen"]');
      if (!line) return;
      line.hidden = !date;
      line.textContent = date ? `First seen ${window.ForecastStart.dayLabel(date)}` : "";
    },


    async loadHistory(id) {
      if (!id) return;
      const request = ++this.historyRequest;
      const startRequest = this.startRequest;
      try {
        const response = await fetch(`/api/forecast/items/${encodeURIComponent(id)}/history`);
        if (!response.ok) throw new Error(`server returned ${response.status} ${response.statusText}`);
        const result = await response.json();
        if (request !== this.historyRequest || !result.success) return;
        this.history = result.data;
        this.renderFirstSeen(this.history.firstSeen);
        this.renderAmountHelper();
        // A field changed meanwhile asked for its own suggestion; that one wins.
        if (startRequest === this.startRequest) {
          this.applySuggestion(suggestsStart(this.suggestionRecord()) ? this.history.suggestion : null);
        }
      } catch (error) {
        console.error("Error loading forecast charge history:", error);
      }
    },

    renderAmountHelper() {
      const helper = inModal('[data-testid="forecast-amount-helper"]');
      if (!helper) return;
      helper.replaceChildren();
      const history = this.history;
      helper.hidden = !history || !history.lastCharge;
      if (helper.hidden) return;
      helper.append(this.lastChargeLine(history.lastCharge));
      if (history.averageCount >= MIN_CHARGES_FOR_AVERAGE) helper.append(this.averageLine(history));
    },

    lastChargeLine({ date, amount }) {
      const line = document.createElement("p");
      line.dataset.testid = "forecast-last-charge";
      const typed = parseFloat(byId("forecast-amount").value);
      let text = `Last charge ${money(amount)} on ${window.ForecastStart.dayLabel(date)}`;
      if (!isNaN(typed)) {
        const gap = Math.round((Math.abs(typed) - Math.abs(amount)) * 100) / 100;
        const flipsSign = typed !== 0 && amount !== 0 && Math.sign(typed) !== Math.sign(amount);
        const size = gap === 0 ? "the same size" : `${money(Math.abs(gap))} ${gap > 0 ? "more" : "less"}`;
        const versus = flipsSign ? `${size}, opposite sign` : gap === 0 ? "the same" : size;
        text += ` · new ${money(typed)}, ${versus}`;
      }
      line.textContent = text;
      line.append(this.useAmountButton(amount, "Use last"));
      return line;
    },

    averageLine({ average, averageCount }) {
      const line = document.createElement("p");
      line.dataset.testid = "forecast-average";
      line.textContent = `Average of the last ${averageCount} charges ${money(average)}`;
      line.append(this.useAmountButton(average, "Use average"));
      return line;
    },

    useAmountButton(amount, label) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-secondary btn-sm";
      button.dataset.action = "use-amount";
      button.dataset.amount = String(amount);
      button.textContent = label;
      return button;
    },

    useAmount(amount) {
      byId("forecast-amount").value = Number(amount).toFixed(2);
      this.renderAmountHelper();
      this.updateCardField();
      this.onCardDraftChange("forecast-amount");
      this.refreshStartSuggestion();
    },


    newCategoryEl(testId) {
      return inModal(`[data-testid="${testId}"]`);
    },

    toggleNewCategoryForm() {
      const form = this.newCategoryEl("new-category-form");
      const toggle = this.newCategoryEl("new-category-toggle");
      if (!form || !toggle) return;
      const opening = form.hidden;
      form.hidden = !opening;
      toggle.hidden = opening;
      toggle.setAttribute("aria-expanded", String(opening));
      this.setAlert("new-category-error", "");
      if (opening) {
        this.newCategoryEl("new-category-name").focus();
      } else {
        this.newCategoryEl("new-category-name").value = "";
        this.newCategoryEl("new-category-parent").value = "";
      }
    },

    closeNewCategoryForm() {
      const form = this.newCategoryEl("new-category-form");
      if (form && !form.hidden) this.toggleNewCategoryForm();
    },

    setNewCategoryBusy(busy) {
      const submit = this.newCategoryEl("new-category-submit");
      submit.disabled = busy;
      submit.textContent = busy ? "Adding…" : "Add";
      this.newCategoryEl("new-category-cancel").disabled = busy;
      this.newCategoryEl("new-category-name").disabled = busy;
      this.newCategoryEl("new-category-parent").disabled = busy;
      this.newCategoryEl("new-category-status").hidden = !busy;
    },

    async submitNewCategory() {
      const name = this.newCategoryEl("new-category-name").value.trim();
      const parentId = this.newCategoryEl("new-category-parent").value || undefined;
      if (!name) {
        this.setAlert("new-category-error", "Couldn't create category: Category name is required");
        return;
      }
      this.setAlert("new-category-error", "");
      this.setNewCategoryBusy(true);
      const session = this.session;
      try {
        const result = await sendJson("POST", "/api/categories/quick", { name, parentId });
        this.rebuildCategoryPickers(result.categories);
        if (session !== this.session) {
          this.setNewCategoryBusy(false);
          return;
        }
        byId("forecast-category").value = result.categoryName;
        this.newCategoryEl("new-category-empty")?.remove();
        this.setNewCategoryBusy(false);
        this.toggleNewCategoryForm();
        this.refreshStartSuggestion();
      } catch (error) {
        console.error("Error creating category:", error);
        this.setNewCategoryBusy(false);
        if (session !== this.session) return;
        this.setAlert("new-category-error", `Couldn't create category: ${error.message}`);
      }
    },

    /** Only the category select and parent picker are rebuilt, so the rest of the form keeps its values */
    rebuildCategoryPickers(tree) {
      const flat = flattenTree(tree);
      const fill = (select, placeholder, valueOf) => {
        select.replaceChildren(new Option(placeholder, ""));
        flat.forEach((cat) => {
          const option = new Option("  ".repeat(cat.depth || 0) + cat.name, valueOf(cat));
          if (cat.charges === 0) option.className = "category-unused";
          select.add(option);
        });
      };
      fill(byId("forecast-category"), "Select a category...", (c) => c.name);
      fill(this.newCategoryEl("new-category-parent"), "(Top level)", (c) => String(c.id));
    },


    formData(form) {
      const data = Object.fromEntries(new FormData(form));
      data.amount = parseFloat(data.amount);
      if (this.amountSign && !isNaN(data.amount)) data.amount = this.amountSign * Math.abs(data.amount);
      if (data.frequency !== EVERY_N_MONTHS) delete data.interval_months;
      this.cardFormValue(data);
      ["update_choice", "update_other", "update_from"].forEach((key) => delete data[key]);
      data.transaction_id = data.transaction_id ? parseInt(data.transaction_id, 10) : undefined;
      const labels = this.labelsEditor();
      // The labels load failed: leave the saved ones alone.
      if (labels && labels.dataset.loaded !== "false") {
        window.LabelsEditor.commit(labels);
        data.labels = window.LabelsEditor.values(labels);
      } else {
        delete data.labels;
      }
      return data;
    },

    // Pays card (#2731): the cards, and the one the item as the form stands pays, by its saved card or else its words.
    loadCards(itemId, preset) {
      this.cardChoice = { itemId, preset: preset ? String(preset) : "", ready: false, any: false, touched: false };
      return this.refreshCards();
    },

    async refreshCards() {
      const session = this.session;
      const request = ++this.cardRequest;
      const choice = this.cardChoice;
      try {
        const { data } = await window.fetchJson(`/api/forecast/card-choices?${this.cardQuery(choice.itemId)}`);
        if (session !== this.session || request !== this.cardRequest || choice.touched) return;
        this.fillCards(data);
      } catch (error) {
        console.error("Error loading the cards:", error);
      }
      if (session === this.session) this.updateCardField();
    },

    // The amount as a save would send it: a what-if starter's line carries its own sign.
    signedAmount() {
      const typed = parseFloat(byId("forecast-amount").value);
      return this.amountSign && !isNaN(typed) ? this.amountSign * Math.abs(typed) : typed;
    },

    cardQuery(itemId) {
      const amount = this.signedAmount();
      const params = new URLSearchParams({ category: byId("forecast-category").value, notes: byId("forecast-notes").value, account_type: byId("forecast-account-type").value });
      if (!isNaN(amount)) params.set("amount", String(amount));
      if (itemId) params.set("item", itemId);
      return params.toString();
    },

    fillCards(data) {
      const select = byId("forecast-card-account-id");
      const every = data.paysEveryCard ? [new Option("Every card, by its words", EVERY_CARD)] : [];
      select.replaceChildren(new Option("None", ""), ...every, ...data.cards.map((card) => new Option(card.name, String(card.id))));
      const { preset } = this.cardChoice;
      select.value = preset || (data.paysEveryCard ? EVERY_CARD : data.pays === null ? "" : String(data.pays));
      // A card page's card the list doesn't hold still goes with the save, as it did before the field.
      const ready = !preset || select.value === preset;
      if (select.selectedIndex < 0) select.value = "";
      Object.assign(this.cardChoice, { ready, any: data.cards.length > 0 });
    },

    // Until the household picks one, the field follows the words, amount and account it would be read by.
    onCardDraftChange(id) {
      const choice = this.cardChoice;
      if (!choice) return;
      if (id === "forecast-card-account-id") choice.touched = true;
      else if (!choice.touched && !choice.preset) this.refreshCards();
    },

    // Shown for cash going out in a household with a card; fields that don't apply are hidden (UX.md).
    updateCardField() {
      const choice = this.cardChoice;
      const shown = Boolean(choice && choice.ready && choice.any) && byId("forecast-account-type").value === "cash" && this.signedAmount() < 0;
      byId("forecast-card-group").hidden = !shown;
    },

    // Only a card page's card or the household's own pick, in sight, is sent; else the item keeps its card or its words.
    cardFormValue(data) {
      const choice = this.cardChoice;
      const inSight = !byId("forecast-card-group").closest("[hidden]");
      if (choice && choice.ready && inSight && (choice.preset || choice.touched) && data.card_account_id !== EVERY_CARD) return;
      delete data.card_account_id;
      if (choice && !choice.ready && choice.preset) data.card_account_id = choice.preset;
    },

    labelsEditor() {
      return inModal("[data-labels-editor]");
    },

    resetLabels() {
      const labels = this.labelsEditor();
      if (!labels || !window.LabelsEditor) return;
      window.LabelsEditor.set(labels, []);
      labels.dataset.loaded = "true";
    },

    async loadLabels(id) {
      const labels = this.labelsEditor();
      if (!labels || !id) return;
      labels.dataset.loaded = "false";
      const session = this.session;
      try {
        const result = await window.fetchJson(`/api/forecast/items/${encodeURIComponent(id)}/labels`);
        if (session !== this.session) return;
        window.LabelsEditor.load(labels, result.data.labels);
        labels.dataset.loaded = "true";
      } catch (error) {
        console.error("Error loading forecast labels:", error);
      }
    },

    async submit(form) {
      const saveButton = inModal('button[type="submit"]');
      saveButton.disabled = true;
      this.setAlert("forecast-error", "");
      const session = this.session;
      // A save right after a change waits for the start that change asked for; edit never applies one.
      if (!this.editing()) await this.pendingSuggestion;
      // Saved labels still loading: wait, so typed ones merge with them instead of being dropped.
      await this.labelsLoading;
      // Closed or reopened meanwhile: nothing was confirmed, so nothing is sent.
      if (session !== this.session) {
        saveButton.disabled = false;
        return;
      }
      const data = this.formData(form);
      const editing = Boolean(data.id);
      let result;
      try {
        result = editing
          ? await sendJson("PUT", `/api/forecast/items/${encodeURIComponent(data.id)}`, data)
          : await sendJson("POST", "/api/forecast/items", data);
      } catch (error) {
        console.error("Error saving forecast:", error);
        if (session === this.session) {
          this.setAlert("forecast-error", `Couldn't ${editing ? "save" : "create"} plan item: ${error.message}`);
        }
        return;
      } finally {
        saveButton.disabled = false;
      }
      const current = session === this.session;
      // A dialog reopened meanwhile keeps what the user is typing; a closed one still shows the saved result.
      if (current || !isOpen()) this.afterSave(result.data || {}, data, current);
    },

    afterSave(result, data, closesDialog) {
      const transactionId = data.transaction_id ? String(data.transaction_id) : "";
      const reloadsForecastPage = Boolean(byId("forecastContent") && window.ForecastController);
      const message = this.savedMessage(result);
      const onSaved = this.onSaved;
      if (onSaved) {
        if (closesDialog) this.close();
        onSaved(result, message);
        return;
      }
      this.saveReviewAnchor(transactionId);
      // Close first; the confirmation follows the reloaded view (#489).
      if (closesDialog) this.close();
      if (reloadsForecastPage) {
        window.ForecastController.reloadForecastView();
      } else if (window.ReconciliationController) {
        window.ReconciliationController.reloadView().then(() => this.showSavedNotice(message));
      } else {
        this.showSavedNotice(message);
      }
    },

    savedMessage({ matched, movedFrom, item }) {
      if (this.editing()) return "Plan item saved.";
      if (movedFrom) {
        const created = item || {};
        const matchedName = created.title || created.notes || created.category;
        const unmatchedName = movedFrom.title || movedFrom.notes || movedFrom.category;
        return matchedName
          ? `Matched to ${matchedName}; ${unmatchedName} is now unmatched.`
          : `Plan item created and matched to transaction; ${unmatchedName} is now unmatched.`;
      }
      return matched ? "Plan item created and matched to transaction!" : "Plan item created.";
    },

    saveReviewAnchor(transactionId) {
      const controller = window.ReconciliationController;
      if (!transactionId || !controller || typeof controller.saveNeedsReviewAnchor !== "function") return;
      const checkbox = document.querySelector(`.transaction-checkbox[data-transaction-id="${transactionId}"]`);
      if (checkbox) controller.saveNeedsReviewAnchor(checkbox.closest('[data-testid="txn-row"]'));
    },

    showSavedNotice(message) {
      const section =
        byId("needs-review-section") || byId("category-view-section") || document.querySelector("[data-forecast-notice-target]");
      if (!section) return;
      const notice = document.createElement("div");
      notice.className = "alert alert-success";
      notice.setAttribute("role", "status");
      notice.dataset.testid = "forecast-created-notice";
      notice.textContent = message;
      const header = section.querySelector(":scope > .section-header");
      if (header) header.after(notice);
      else section.prepend(notice);
    },
  };

  window.ForecastFormController = ForecastFormController;
  // Legacy globals: row buttons and other controllers open the form through these.
  window.openForecastModal = (...args) => ForecastFormController.open(...args);
  window.closeForecastModal = () => ForecastFormController.close();
  window.createForecastFromTransaction = (transaction) => ForecastFormController.openFromTransaction(transaction);
  window.createForecastFromCategory = (category, averageAmount) =>
    ForecastFormController.open(category, averageAmount.toFixed(2));

  document.addEventListener("DOMContentLoaded", () => ForecastFormController.init());
  document.addEventListener("htmx:afterSwap", () => ForecastFormController.init());
  document.addEventListener("htmx:historyRestore", () => ForecastFormController.init());
  ForecastFormController.init();
})();
