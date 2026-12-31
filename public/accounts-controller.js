/** Accounts (#2469) and each account's page (#2470): search and Show, the ⋯ actions, the account, close and delete dialogs, and statements */
(function () {
  // Swapped-in content re-runs this script; keep one controller and re-init it.
  if (window.AccountsController) {
    window.AccountsController.init();
    return;
  }

  const SEARCH_DELAY_MS = 300;

  const AccountsController = {
    isEditMode: false,
    opener: null,

    init() {
      this.bindRoot();
      this.bindAccountDialog();
      this.bindCloseDialog();
      this.bindDeleteDialog();
      this.bindStatementDialog();
      this.openCreateOnArrival();
    },

    root() {
      return document.querySelector('[data-controller="accounts"]');
    },

    // Idempotent: a re-init after an HTMX swap must not double-bind the container.
    bindRoot() {
      const root = this.root();
      if (!root || root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("click", (event) => this.handleClick(event));
      root.addEventListener("input", (event) => {
        if (event.target.matches('[data-action="accounts-search"]')) this.searchSoon();
      });
      root.addEventListener("submit", (event) => {
        if (!event.target.matches('[data-testid="account-growth"]')) return;
        event.preventDefault();
        this.saveGrowthRate(event.target);
      });
      root.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !event.target.closest(".account-growth-edit")) return;
        event.preventDefault();
        this.closeGrowth();
      });
    },

    handleClick(event) {
      const create = event.target.closest(".create-account-btn");
      if (create) {
        this.openCreateModal(create);
        return;
      }
      const control = event.target.closest("[data-action]");
      const handler = control && this.actions[control.dataset.action];
      if (!handler || control.getAttribute("aria-disabled") === "true") return;
      handler.call(this, control, control.closest("[data-account-id]"));
    },

    actions: {
      "accounts-show"(control) {
        this.setShow(control.dataset.show);
      },
      "seed-accounts"() {
        this.seedAccounts();
      },
      "add-loan"(control) {
        this.openCreateModal(control);
        const radio = document.querySelector('input[name="account_type"][value="loan"]');
        if (radio) { radio.checked = true; this.showLoanFields(); }
      },
      "create-unlinked-account"(control) {
        this.createUnlinkedAccount(control);
      },
      "statement-add"(control) {
        this.openStatementDialog(control);
      },
      "statement-delete"(control) {
        this.deleteStatement(control.closest("[data-statement-id]"));
      },
      "account-edit"(control, row) {
        this.openEditModal(this.accountOf(row), this.openerOf(control));
      },
      "loan-terms-edit"(control, row) {
        this.openEditModal(this.accountOf(row), control);
        document.getElementById("loanRate")?.focus();
      },
      "close-account"(control, row) {
        this.openCloseDialog(row, this.openerOf(control));
      },
      "account-delete"(control, row) {
        this.openDeleteDialog(row, this.openerOf(control));
      },
      "reopen-account"(control, row) {
        this.reopenAccount(Number(row.dataset.accountId), row.dataset.accountName);
      },
      "plan-card-payment"(control) {
        this.planCardPayment(control);
      },
      "growth-edit"() {
        this.openGrowth();
      },
      "growth-cancel"() {
        this.closeGrowth();
      },
    },

    accountOf(row) {
      return JSON.parse(row.dataset.account);
    },

    // A menu item hides with its menu, so focus returns to the menu's ⋯.
    openerOf(control) {
      return control.closest(".row-menu")?.querySelector('[data-action="row-menu-toggle"]') ?? control;
    },

    // A card's next payment as a one-time cash plan item saved for the card, so it stands in for fi-fore's guess (#2471, #1908).
    planCardPayment(control) {
      if (!window.ForecastFormController) return;
      const { month, amount, notes, cardAccountId } = control.dataset;
      const presets = { frequency: "once", target_month: month, notes, account_type: "cash", card_account_id: cardAccountId };
      if (amount) presets.amount = (-Number(amount)).toFixed(2);
      window.ForecastFormController.openAdd(presets, { onSaved: (_result, message) => this.afterPaymentPlanned(message) });
    },

    async afterPaymentPlanned(message) {
      await this.reloadAccountsPage();
      this.showPageMessage(message, "success");
      document.querySelector('[data-action="plan-card-payment"]')?.focus();
    },

    // ========== GROWTH RATE (#2580) ==========

    growthParts() {
      const form = this.root()?.querySelector('[data-testid="account-growth"]');
      if (!form) return null;
      return { form, show: form.querySelector('[data-action="growth-edit"]'), edit: form.querySelector(".account-growth-edit"), error: form.querySelector('[data-testid="account-growth-error"]') };
    },

    openGrowth() {
      const parts = this.growthParts();
      if (!parts) return;
      parts.edit.hidden = false;
      parts.show.hidden = true;
      parts.show.setAttribute("aria-expanded", "true");
      parts.form.elements.growth_rate.focus();
    },

    closeGrowth() {
      const parts = this.growthParts();
      if (!parts) return;
      parts.edit.hidden = true;
      parts.error.textContent = "";
      parts.form.reset();
      parts.show.hidden = false;
      parts.show.setAttribute("aria-expanded", "false");
      parts.show.focus();
    },

    showGrowthError(form, message) {
      const parts = this.growthParts();
      parts.error.innerHTML = "";
      const alertEl = document.createElement("div");
      alertEl.className = "alert alert-error";
      alertEl.setAttribute("role", "alert");
      alertEl.textContent = message;
      parts.error.append(alertEl);
      form.elements.growth_rate.focus();
    },

    async saveGrowthRate(form) {
      // Text the number field can't read reaches here as blank; it must not hand the rate back to the default.
      if (form.elements.growth_rate.validity.badInput) {
        this.showGrowthError(form, "Type the rate as a number, such as 6.5 for 6.5% a year.");
        return;
      }
      const save = form.querySelector('[data-testid="growth-save"]');
      save.disabled = true;
      try {
        const id = this.root().dataset.accountId;
        await window.fetchJson(`/api/accounts/${id}/growth-rate`, { method: "PUT", body: JSON.stringify({ growth_rate: form.elements.growth_rate.value }) });
        await this.reloadAccountsPage();
        this.root()?.querySelector('[data-action="growth-edit"]')?.focus();
      } catch (error) {
        this.showGrowthError(form, error.message);
      } finally {
        save.disabled = false;
      }
    },

    // ========== SEARCH AND SHOW ==========

    searchSoon() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.apply(), SEARCH_DELAY_MS);
    },

    apply() {
      const form = document.getElementById("accounts-search-form");
      if (form && window.htmx) window.htmx.trigger(form, "accounts-apply");
    },

    setShow(show) {
      const form = document.getElementById("accounts-search-form");
      if (!form) return;
      form.elements.show.value = show;
      this.apply();
    },

    isAccountPage() {
      return this.root()?.dataset.page === "account";
    },

    // The list as it is shown, Show and search kept; from Import, the "Continue import" offer too; an account's page itself.
    reloadUrl() {
      const root = this.root();
      if (root && root.dataset.from === "import") return "/api/accounts?from=import";
      return document.getElementById("account-results")?.dataset.reloadUrl || root?.dataset.reloadUrl || "/api/accounts";
    },

    reloadAccountsPage(url = this.reloadUrl()) {
      if (window.htmx && window.htmx.ajax) return window.htmx.ajax("GET", url, { target: "#main", swap: "innerHTML" });
      window.location.href = url;
      return Promise.resolve();
    },

    // A deleted account's page is gone, so its delete lands on the list.
    async leaveForList() {
      await this.reloadAccountsPage("/api/accounts");
      window.history.pushState({}, "", "/api/accounts");
    },

    // ========== DIALOGS ==========

    openDialog(dialog, opener, onEscape) {
      this.opener = opener || null;
      dialog.querySelector('[data-testid="account-modal-error"]')?.remove();
      dialog.classList.add("active");
      window.FocusTrap.activate(dialog, onEscape);
    },

    hideDialog(id) {
      const dialog = document.getElementById(id);
      if (!dialog) return;
      window.FocusTrap.deactivate(dialog);
      dialog.classList.remove("active");
    },

    closeDialog(id) {
      this.hideDialog(id);
      if (this.opener && this.opener.isConnected) this.opener.focus();
      this.opener = null;
    },

    // A click on the overlay, outside the dialog's box, closes it.
    bindOverlay(dialog, close) {
      dialog.addEventListener("click", (event) => {
        if (event.target === dialog) close();
      });
    },

    showModalError(modalId, message) {
      const form = document.querySelector(`#${modalId} form`);
      if (!form) return;
      let alertEl = form.querySelector('[data-testid="account-modal-error"]');
      if (!alertEl) {
        alertEl = document.createElement("div");
        alertEl.className = "alert alert-error";
        alertEl.setAttribute("role", "alert");
        alertEl.dataset.testid = "account-modal-error";
        form.prepend(alertEl);
      }
      alertEl.textContent = message;
    },

    showPageError(message) {
      this.showPageMessage(message, "error");
    },

    showPageMessage(message, kind) {
      const root = this.root();
      if (!root) return;
      const testId = kind === "error" ? "accounts-error" : "accounts-message";
      let alertEl = root.querySelector(`[data-testid="${testId}"]`);
      if (!alertEl) {
        alertEl = document.createElement("div");
        alertEl.setAttribute("role", kind === "error" ? "alert" : "status");
        alertEl.dataset.testid = testId;
        root.prepend(alertEl);
      }
      alertEl.className = `alert alert-${kind}`;
      alertEl.textContent = message;
    },

    // ========== CREATE / EDIT (#2145) ==========

    bindAccountDialog() {
      const dialog = document.getElementById("accountModal");
      if (!dialog || dialog.dataset.bound === "true") return;
      dialog.dataset.bound = "true";
      const close = () => this.closeDialog("accountModal");
      this.bindOverlay(dialog, close);
      dialog.addEventListener("click", (event) => {
        if (event.target.closest('[data-action="account-modal-cancel"]')) close();
      });
      const form = document.getElementById("accountForm");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        this.saveAccount(form);
      });
      form.addEventListener("change", (event) => {
        if (event.target.name === "account_type") this.showLoanFields();
        if (event.target.id === "bankSelect") this.showNewBankFields();
      });
    },

    // Import's manual add links here with ?add=manual; open once per page render, not on every re-init.
    openCreateOnArrival() {
      const root = this.root();
      if (!root || root.dataset.openCreate !== "true" || root.dataset.createOpened === "true") return;
      root.dataset.createOpened = "true";
      this.openCreateModal(null);
    },

    openCreateModal(opener) {
      const form = document.getElementById("accountForm");
      if (!form) return;
      this.isEditMode = false;
      form.reset();
      document.getElementById("modalTitle").textContent = "Create Account";
      document.getElementById("accountId").value = "";
      this.fillLoanFields(null);
      this.fillImportFields({});
      this.showLoanFields();
      this.showNewBankFields();
      document.getElementById("bankFields").hidden = false;
      document.getElementById("saveButton").textContent = "Create";
      this.openDialog(document.getElementById("accountModal"), opener, () => this.closeDialog("accountModal"));
      document.getElementById("accountName").focus();
    },

    openEditModal(account, opener) {
      const form = document.getElementById("accountForm");
      if (!form) return;
      this.isEditMode = true;
      form.reset();
      document.getElementById("modalTitle").textContent = "Edit Account";
      document.getElementById("accountId").value = account.id;
      document.getElementById("accountName").value = account.name;
      const type = account.loan ? "loan" : account.account_type;
      const radio = form.querySelector(`input[name="account_type"][value="${type}"]`);
      if (radio) radio.checked = true;
      this.fillLoanFields(account.loan);
      this.fillImportFields(account);
      this.showLoanFields();
      document.getElementById("bankFields").hidden = true;
      document.getElementById("saveButton").textContent = "Save";
      this.openDialog(document.getElementById("accountModal"), opener, () => this.closeDialog("accountModal"));
      document.getElementById("accountName").focus();
    },

    // Loan shows its rate and planned payment; other types hide them (#1892).
    showLoanFields() {
      const loanFields = document.getElementById("loanFields");
      if (loanFields) loanFields.hidden = !document.getElementById("accountTypeLoan")?.checked;
    },

    fillLoanFields(loan) {
      document.getElementById("loanRate").value = loan?.annual_rate ?? "";
      document.getElementById("loanPayment").value = loan?.payment_forecast_id ?? "";
      document.getElementById("loanEscrow").value = loan?.escrow_monthly ?? "";
      document.getElementById("loanMaturity").value = loan?.maturity_month ?? "";
      document.getElementById("loanTermYears").value = loan?.term_years ?? "";
      const paysFor = document.getElementById("loanPaysFor");
      if (paysFor) paysFor.value = loan?.pays_for_asset_id ?? "";
    },

    // Skip Needs Review and the default category (#2686); Create passes {} for neither.
    fillImportFields(account) {
      const select = document.getElementById("accountDefaultCategory");
      document.getElementById("accountAutoReconcile").checked = account.auto_reconcile === true;
      window.SelectSearchController?.filter(select, "");
      select.value = account.default_category_id ?? "";
    },

    showNewBankFields() {
      document.getElementById("newBankFields").hidden = document.getElementById("bankSelect").value !== "new";
    },

    accountPayload(form) {
      const formData = new FormData(form);
      const data = {
        name: formData.get("name"),
        account_type: formData.get("account_type"),
        auto_reconcile: formData.get("auto_reconcile") === "true",
        default_category_id: formData.get("default_category_id") ?? "",
      };
      if (data.account_type === "loan") {
        data.annual_rate = formData.get("annual_rate");
        data.payment_forecast_id = formData.get("payment_forecast_id");
        data.escrow_monthly = formData.get("escrow_monthly");
        data.maturity_month = formData.get("maturity_month");
        data.term_years = formData.get("term_years");
        data.pays_for_asset_id = formData.get("pays_for_asset_id");
      }
      if (!this.isEditMode) Object.assign(data, this.bankChoice());
      return data;
    },

    bankChoice() {
      const selected = document.getElementById("bankSelect").value;
      if (selected !== "new") return selected ? { bank_id: selected } : {};
      const bankName = document.getElementById("bankName").value.trim();
      return bankName ? { bank_name: bankName, bank_url: document.getElementById("bankUrl").value.trim() } : {};
    },

    async saveAccount(form) {
      const accountId = document.getElementById("accountId").value;
      try {
        await window.fetchJson(accountId ? `/api/accounts/${accountId}` : "/api/accounts", {
          method: accountId ? "PUT" : "POST",
          body: JSON.stringify(this.accountPayload(form)),
        });
        this.hideDialog("accountModal");
        await this.reloadAccountsPage();
      } catch (error) {
        this.showModalError("accountModal", error.message);
      }
    },

    // ========== CLOSE / REOPEN (#1888) ==========

    bindCloseDialog() {
      const dialog = document.getElementById("closeAccountModal");
      if (!dialog || dialog.dataset.bound === "true") return;
      dialog.dataset.bound = "true";
      const close = () => this.closeDialog("closeAccountModal");
      this.bindOverlay(dialog, close);
      dialog.addEventListener("click", (event) => {
        if (event.target.closest('[data-action="cancel-close-account"]')) close();
      });
      document.getElementById("closeAccountForm").addEventListener("submit", (event) => {
        event.preventDefault();
        this.submitClose(event.target);
      });
    },

    openCloseDialog(row, opener) {
      const dialog = document.getElementById("closeAccountModal");
      const form = document.getElementById("closeAccountForm");
      if (!dialog || !form) return;
      form.elements.account_id.value = row.dataset.accountId;
      form.elements.closed_on.value = form.elements.closed_on.dataset.today;
      form.querySelector('[data-testid="close-account-name"]').textContent = row.dataset.accountName;
      this.setBalanceAcknowledged(form, false);
      this.openDialog(dialog, opener, () => this.closeDialog("closeAccountModal"));
      form.elements.closed_on.focus();
    },

    async submitClose(form) {
      const id = Number(form.elements.account_id.value);
      const name = form.querySelector('[data-testid="close-account-name"]').textContent;
      const submit = document.querySelector('[data-testid="close-account-submit"]');
      if (submit) submit.disabled = true;
      try {
        await window.fetchJson(`/api/accounts/${id}/close`, {
          method: "POST",
          body: JSON.stringify({ closed_on: form.elements.closed_on.value, acknowledge_balance: form.dataset.balanceAcknowledged === "true" }),
        });
        this.hideDialog("closeAccountModal");
        await this.reloadAccountsPage();
        this.offerReopenUndo(id, name);
      } catch (error) {
        this.showModalError("closeAccountModal", error.message);
        if (error.status === 409) this.setBalanceAcknowledged(form, true);
      } finally {
        if (submit) submit.disabled = false;
      }
    },

    // After the balance warning the same button reads "Close anyway", so the second click is the confirmation (#2090).
    setBalanceAcknowledged(form, acknowledged) {
      form.dataset.balanceAcknowledged = String(acknowledged);
      const submit = document.querySelector('[data-testid="close-account-submit"]');
      if (submit) submit.textContent = acknowledged ? "Close anyway" : "Close account";
    },

    offerReopenUndo(id, name) {
      const anchor = document.getElementById("account-results") || document.querySelector('[data-testid="account-answer"]');
      if (!anchor || !window.UndoNotice) return;
      window.UndoNotice.show({ anchor, message: `${name} closed.`, focus: true, onUndo: () => this.reopenAccount(id, name) });
    },

    async reopenAccount(id, name) {
      try {
        await window.fetchJson(`/api/accounts/${id}/reopen`, { method: "POST" });
        await this.reloadAccountsPage();
        this.showPageMessage(`${name} reopened.`, "success");
      } catch (error) {
        this.showPageError(`Couldn't reopen ${name}: ${error.message}`);
      }
    },

    // ========== DELETE ==========

    bindDeleteDialog() {
      const dialog = document.getElementById("deleteAccountModal");
      if (!dialog || dialog.dataset.bound === "true") return;
      dialog.dataset.bound = "true";
      const close = () => this.closeDialog("deleteAccountModal");
      this.bindOverlay(dialog, close);
      dialog.addEventListener("click", (event) => {
        if (event.target.closest('[data-action="cancel-delete-account"]')) close();
      });
      document.getElementById("deleteAccountForm").addEventListener("submit", (event) => {
        event.preventDefault();
        this.submitDelete(event.target);
      });
    },

    // Delete can't be undone, so it asks first, naming the account (UX.md › Destructive or bulk action).
    openDeleteDialog(row, opener) {
      const dialog = document.getElementById("deleteAccountModal");
      const form = document.getElementById("deleteAccountForm");
      if (!dialog || !form) return;
      form.elements.account_id.value = row.dataset.accountId;
      form.querySelector('[data-testid="delete-account-name"]').textContent = row.dataset.accountName;
      this.openDialog(dialog, opener, () => this.closeDialog("deleteAccountModal"));
      dialog.querySelector('.btn[data-action="cancel-delete-account"]')?.focus();
    },

    async submitDelete(form) {
      const name = form.querySelector('[data-testid="delete-account-name"]').textContent;
      try {
        await window.fetchJson(`/api/accounts/${form.elements.account_id.value}`, { method: "DELETE" });
        this.hideDialog("deleteAccountModal");
        if (this.isAccountPage()) await this.leaveForList();
        else await this.reloadAccountsPage();
        this.showPageMessage(`${name} deleted.`, "success");
      } catch (error) {
        this.showModalError("deleteAccountModal", `Couldn't delete ${name}: ${error.message}`);
      }
    },

    // ========== ROWS THAT NAME A MISSING ACCOUNT (#1779), SEED ==========

    async createUnlinkedAccount(button) {
      button.disabled = true;
      try {
        await window.fetchJson("/api/accounts", { method: "POST", body: JSON.stringify({ name: button.dataset.name, account_type: "cash" }) });
        await this.reloadAccountsPage();
      } catch (error) {
        // A stale notice row would fail the same way again, so show the page as it is now.
        await Promise.resolve(this.reloadAccountsPage()).catch(() => {
          button.disabled = false;
        });
        this.showPageError(`Couldn't create the account: ${error.message}`);
      }
    },

    async seedAccounts() {
      try {
        const result = await window.fetchJson("/api/accounts/seed", { method: "POST", body: JSON.stringify({ defaultType: "cash" }) });
        await this.reloadAccountsPage();
        this.offerSeedUndo(result.data);
      } catch (error) {
        this.showPageError(error.message);
      }
    },

    offerSeedUndo(seed) {
      const ids = seed?.seededIds || [];
      const anchor = document.getElementById("accounts-bar") || this.root();
      if (ids.length === 0 || !anchor || !window.UndoNotice) {
        if (seed?.message) this.showPageMessage(seed.message, "success");
        return;
      }
      window.UndoNotice.show({ anchor, message: seed.message + ".", focus: true, onUndo: () => this.unseedAccounts(ids) });
    },

    async unseedAccounts(ids) {
      try {
        await window.fetchJson("/api/accounts/seed/undo", { method: "POST", body: JSON.stringify({ ids }) });
        await this.reloadAccountsPage();
      } catch (error) {
        this.showPageError(`Couldn't undo the seed: ${error.message}`);
      }
    },

    // ========== STATEMENTS, ON AN ACCOUNT'S PAGE (#2470) ==========

    bindStatementDialog() {
      const dialog = document.getElementById("statementModal");
      if (!dialog || dialog.dataset.bound === "true") return;
      dialog.dataset.bound = "true";
      const close = () => this.closeDialog("statementModal");
      this.bindOverlay(dialog, close);
      dialog.addEventListener("click", (event) => {
        if (event.target.closest('[data-action="cancel-statement"]')) close();
      });
      const form = document.getElementById("statementForm");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        this.submitStatement(form);
      });
      form.elements.statement_date.addEventListener("input", () => this.showStatementDateWords(form));
    },

    openStatementDialog(opener) {
      const form = document.getElementById("statementForm");
      if (!form) return;
      const accountId = form.elements.account_id.value;
      form.reset();
      form.elements.account_id.value = accountId;
      this.showStatementDateWords(form);
      this.openDialog(document.getElementById("statementModal"), opener, () => this.closeDialog("statementModal"));
      form.elements.statement_date.focus();
    },

    // "Wed, Dec 2, 2026" under the picker, so the day reads in words before it's saved.
    showStatementDateWords(form) {
      const words = document.querySelector('[data-testid="statement-date-words"]');
      if (!words) return;
      const value = form.elements.statement_date.value;
      if (!value) {
        words.textContent = "";
        return;
      }
      const [year, month, day] = value.split("-").map(Number);
      words.textContent = new Date(year, month - 1, day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    },

    statementPayload(form) {
      const data = new FormData(form);
      return {
        account_id: Number.parseInt(data.get("account_id"), 10),
        statement_date: data.get("statement_date"),
        balance: Number.parseFloat(data.get("balance")),
        notes: data.get("notes"),
      };
    },

    async submitStatement(form) {
      const submit = document.querySelector('[data-testid="statement-submit"]');
      if (submit) submit.disabled = true;
      try {
        await window.fetchJson("/api/statement-balances", { method: "POST", body: JSON.stringify(this.statementPayload(form)) });
        this.hideDialog("statementModal");
        this.opener = null;
        await this.reloadAccountsPage();
        document.querySelector('[data-action="statement-add"]')?.focus();
      } catch (error) {
        this.showModalError("statementModal", error.message);
      } finally {
        if (submit) submit.disabled = false;
      }
    },

    async deleteStatement(item) {
      if (!item || item.dataset.pending === "true") return;
      item.dataset.pending = "true";
      const statement = JSON.parse(item.dataset.statement);
      try {
        await window.fetchJson(`/api/statement-balances/${item.dataset.statementId}`, { method: "DELETE" });
        await this.reloadAccountsPage();
        this.offerStatementUndo(statement);
      } catch (error) {
        delete item.dataset.pending;
        this.showPageError(`Couldn't delete the statement: ${error.message}`);
      }
    },

    offerStatementUndo(statement) {
      const anchor = document.getElementById("account-statements");
      if (!anchor || !window.UndoNotice) return;
      window.UndoNotice.show({ anchor, message: "Statement deleted.", focus: true, onUndo: () => this.restoreStatement(statement) });
    },

    async restoreStatement(statement) {
      try {
        await window.fetchJson("/api/statement-balances", { method: "POST", body: JSON.stringify(statement) });
        await this.reloadAccountsPage();
      } catch (error) {
        this.showPageError(`Couldn't restore the statement: ${error.message}`);
      }
    },
  };

  window.AccountsController = AccountsController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => AccountsController.init());
  } else {
    AccountsController.init();
  }
  document.addEventListener("htmx:afterSwap", () => AccountsController.init());
})();
