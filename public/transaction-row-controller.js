/** Shared transaction row: inline field pickers and in-place row refresh (docs/TRANSACTION_ROW_SPEC.md) */

// Days and Reconciliation re-run their script tags after an htmx swap; keep the first controller.
(function () {
  if (window.TransactionRowController) {
    window.TransactionRowController.init();
    return;
  }

  const LIST = '[data-controller="transaction-row"]';
  const ROW = '[data-testid="txn-row"]';
  const PICKER = '[data-testid="txn-row-picker"]';
  const NEW_FORM = '[data-testid="txn-row-new-form"]';
  const SAVES = {
    category: (id, value) => ({ url: `/api/transactions/${id}/category`, body: { category: value } }),
    bucket: (id, value) => ({
      url: `/api/transactions/${id}/budget-category`,
      body: { ruleCategoryId: value ? Number(value) : null },
    }),
  };

  function rowUrl(row) {
    const query = new URLSearchParams({ surface: row.dataset.surface, month: row.dataset.month });
    return `/api/transaction-rows/${row.dataset.transactionId}?${query}`;
  }

  // Every charge of the category is the bucket picker's default scope (#2424).
  function bucketScope(picker) {
    return picker.querySelector('[data-testid="txn-row-scope"] input:checked')?.value ?? "charge";
  }

  function categoryRows(category) {
    return [...document.querySelectorAll(`${LIST} ${ROW}[data-kind="bank"][data-category="${CSS.escape(category)}"]`)];
  }

  function undoAnchor(row) {
    return document.querySelector("#needs-review-section > .section-header") ?? row?.closest(LIST) ?? row;
  }

  function chargesWords(count) {
    return `${count} ${count === 1 ? "charge" : "charges"}`;
  }

  function pencilFor(row, field) {
    return row.querySelector(`[data-action="txn-row-edit"][data-field="${field}"]`);
  }

  function errorAlert(message) {
    const alert = document.createElement("div");
    alert.className = "alert alert-error";
    alert.setAttribute("role", "alert");
    alert.dataset.testid = "txn-row-error";
    alert.textContent = message;
    return alert;
  }

  function showPickerError(picker, message) {
    picker.querySelector('[data-testid="txn-row-error"]')?.remove();
    picker.append(errorAlert(message));
  }

  async function fetchHtml(url) {
    let response;
    try {
      response = await fetch(url, { headers: { Accept: "text/html" } });
    } catch {
      throw new Error("couldn't reach the server");
    }
    if (!response.ok) {
      const error = new Error("server returned " + response.status);
      error.status = response.status;
      throw error;
    }
    return response.text();
  }

  // Needs Review groups rows by what fi-fore thinks happened, and an edit can move one: re-render the view in place (#489, #2338).
  async function refreshGroupedView() {
    const inPlace = window.CategoryViewController ? await window.CategoryViewController.refreshInPlace() : null;
    if (inPlace !== null) return inPlace;
    return window.ReconciliationController ? window.ReconciliationController.reloadView() : false;
  }

  function needsReviewPencil(transactionId, field) {
    const id = CSS.escape(String(transactionId));
    return document.querySelector(
      `${ROW}[data-surface="needs-review"][data-transaction-id="${id}"] [data-action="txn-row-edit"][data-field="${field}"]`,
    );
  }

  const TransactionRowController = {
    documentEventsBound: false,

    // Delegated from document: the Reviewed list arrives by htmx after the page loads (#1715).
    init() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("click", (event) => {
        const button = event.target.closest && event.target.closest(`${LIST} ${ROW} button[data-action]`);
        if (button) this.handleAction(button);
      });
      document.addEventListener("keydown", (event) => this.handleKeydown(event));
      document.addEventListener("change", (event) => {
        if (event.target.matches && event.target.matches(`${LIST} ${NEW_FORM} [data-testid="txn-row-new-parent"]`)) {
          this.nameBucketDefault(event.target.closest(NEW_FORM));
        }
      });
      document.addEventListener("transaction:updated", (event) => this.refreshOthers(event.detail));
    },

    handleAction(button) {
      const row = button.closest(ROW);
      switch (button.dataset.action) {
        case "txn-row-edit":
          return this.openPicker(row, button.dataset.field);
        case "txn-row-save":
          return this.save(row);
        case "txn-row-cancel":
          return this.closePicker(row);
        case "txn-row-new-category":
          return this.toggleNewForm(row, true);
        case "txn-row-new-cancel":
          return this.toggleNewForm(row, false);
        case "txn-row-new-add":
          return this.addCategory(row);
      }
    },

    handleKeydown(event) {
      const picker = event.target.closest && event.target.closest(`${LIST} ${PICKER}`);
      if (!picker) return;
      const row = picker.closest(ROW);
      const inNewForm = Boolean(event.target.closest(NEW_FORM));
      if (event.key === "Escape") {
        event.preventDefault();
        if (inNewForm) this.toggleNewForm(row, false);
        else this.closePicker(row);
      } else if (event.key === "Enter" && inNewForm && event.target.tagName === "INPUT") {
        event.preventDefault();
        this.addCategory(row);
      } else if (event.key === "Enter" && !inNewForm && this.isPickerField(event.target)) {
        event.preventDefault();
        this.save(row);
      }
    },

    // The filter box's own Enter handler has already chosen the first match, so Enter here saves it.
    isPickerField(target) {
      return target.tagName === "SELECT" || target.matches(".select-search, input[type='radio']");
    },

    async openPicker(row, field) {
      this.closePicker(row, { focus: false });
      const facts = row.querySelector('[data-testid="txn-row-facts"]');
      try {
        const html = await fetchHtml(`/api/transaction-rows/${row.dataset.transactionId}/picker?field=${field}`);
        facts.insertAdjacentHTML("afterend", html);
        const select = row.querySelector(`${PICKER} [data-testid="txn-row-select"]`);
        if (!select) return;
        select.dataset.original = select.value;
        window.SelectSearchController?.init();
        (row.querySelector(`${PICKER} .select-search`) ?? select).focus();
      } catch (error) {
        console.error("Error opening the picker:", error);
        const alert = errorAlert("Couldn't open the picker: " + error.message);
        alert.dataset.picker = "failed";
        facts.after(alert);
      }
    },

    closePicker(row, { focus = true } = {}) {
      const picker = row.querySelector(PICKER);
      row.querySelector('[data-picker="failed"]')?.remove();
      if (!picker) return;
      const field = picker.dataset.field;
      picker.remove();
      if (focus) pencilFor(row, field)?.focus();
    },

    // Under a parent the new category shares its bucket; at top level fi-fore picks one, assumed (#2424).
    nameBucketDefault(form) {
      const choice = form.querySelector('[data-testid="txn-row-new-bucket"] option[value=""]');
      if (!choice) return;
      const parent = form.querySelector('[data-testid="txn-row-new-parent"]');
      if (!parent.value) {
        choice.textContent = "Let fi-fore pick (assumed)";
        return;
      }
      const bucket = JSON.parse(form.dataset.parentBuckets || "{}")[parent.value];
      const parentName = parent.selectedOptions[0]?.dataset.path ?? parent.selectedOptions[0]?.textContent.trim();
      choice.textContent = `Same as ${parentName} (${bucket ?? "no bucket"})`;
    },

    toggleNewForm(row, open) {
      const picker = row.querySelector(PICKER);
      const form = picker?.querySelector(NEW_FORM);
      if (!form) return;
      form.hidden = !open;
      if (open) form.querySelector('[data-testid="txn-row-new-name"]').focus();
      else picker.querySelector('[data-testid="txn-row-select"]').focus();
    },

    // The new category joins the select, chosen, so Save applies it.
    async addCategory(row) {
      const picker = row.querySelector(PICKER);
      const form = picker?.querySelector(NEW_FORM);
      if (!form) return;
      const name = form.querySelector('[data-testid="txn-row-new-name"]').value.trim();
      if (!name) {
        showPickerError(picker, "Category name is required.");
        return;
      }
      const parentId = form.querySelector('[data-testid="txn-row-new-parent"]').value;
      const bucket = form.querySelector('[data-testid="txn-row-new-bucket"]');
      const add = form.querySelector('[data-testid="txn-row-new-add"]');
      add.disabled = true;
      try {
        await window.fetchJson("/api/categories/quick", {
          method: "POST",
          body: JSON.stringify({
            name,
            parentId: parentId || undefined,
            bucket: bucket ? (bucket.value ? Number(bucket.value) : "default") : undefined,
          }),
        });
      } catch (error) {
        console.error("Error creating category:", error);
        showPickerError(picker, "Couldn't create category: " + error.message);
        add.disabled = false;
        return;
      }
      picker.querySelector('[data-testid="txn-row-error"]')?.remove();
      const select = picker.querySelector('[data-testid="txn-row-select"]');
      select.add(new Option(name, name, true, true));
      add.disabled = false;
      this.toggleNewForm(row, false);
    },

    setBusy(picker, busy) {
      picker.querySelectorAll("button").forEach((button) => {
        button.disabled = busy;
      });
    },

    async save(row) {
      const picker = row.querySelector(PICKER);
      if (!picker || picker.dataset.saving === "true") return;
      const field = picker.dataset.field;
      const select = picker.querySelector('[data-testid="txn-row-select"]');
      if (field === "bucket" && select.value && bucketScope(picker) === "category") {
        await this.saveCategoryBucket(row, picker, select);
        return;
      }
      const { url, body } = SAVES[field](row.dataset.transactionId, select.value);
      picker.querySelector('[data-testid="txn-row-error"]')?.remove();
      picker.dataset.saving = "true";
      this.setBusy(picker, true);
      try {
        await window.fetchJson(url, { method: "PATCH", body: JSON.stringify(body) });
      } catch (error) {
        console.error("Error saving the row:", error);
        showPickerError(picker, `Couldn't change ${field}: ${error.message}`);
        // Nothing half-applied: the picker stays open on the value the row still has.
        select.value = select.dataset.original ?? select.value;
        picker.dataset.saving = "false";
        this.setBusy(picker, false);
        return;
      }
      if (row.dataset.surface === "needs-review") {
        await this.saveIntoGroupedView(row, picker, field);
        return;
      }
      const fresh = await this.refreshRow(row, field);
      this.announce(row.dataset.transactionId, field, { source: fresh });
    },

    async saveCategoryBucket(row, picker, select) {
      const transactionId = row.dataset.transactionId;
      const surface = row.dataset.surface;
      picker.querySelector('[data-testid="txn-row-error"]')?.remove();
      picker.dataset.saving = "true";
      this.setBusy(picker, true);
      let change;
      try {
        change = (await window.fetchJson(`/api/transaction-rows/${transactionId}/category-bucket`, {
          method: "PATCH",
          body: JSON.stringify({ ruleCategoryId: Number(select.value) }),
        })).data;
      } catch (error) {
        console.error("Error saving the category's bucket:", error);
        showPickerError(picker, `Couldn't change bucket: ${error.message}`);
        picker.dataset.saving = "false";
        this.setBusy(picker, false);
        return;
      }
      const anchor = await this.refreshCategoryRows(change.category, transactionId, surface);
      if (!anchor) {
        if (picker.isConnected) showPickerError(picker, "Bucket saved, but the view didn't refresh. Reload the page to see it.");
        return;
      }
      window.UndoNotice?.show({
        anchor,
        message: `${change.category} now counts toward ${change.bucket} · ${chargesWords(change.charges)}.`,
        onUndo: () => this.undoCategoryBucket(change, surface),
      });
    },

    async undoCategoryBucket(change, surface) {
      const transactionId = change.undo.transactionId;
      try {
        await window.fetchJson(`/api/transaction-rows/${transactionId}/category-bucket/undo`, {
          method: "POST",
          body: JSON.stringify({ undo: change.undo }),
        });
      } catch (error) {
        console.error("Error undoing the category's bucket:", error);
        const row = document.querySelector(`${LIST} ${ROW}[data-transaction-id="${CSS.escape(String(transactionId))}"]`);
        (row ?? document.body).append(errorAlert(`Couldn't undo: ${error.message}`));
        return;
      }
      await this.refreshCategoryRows(change.category, transactionId, surface);
    },

    // Needs Review re-renders once; elsewhere each row of the category swaps in place. Returns the Undo anchor, null if the refresh failed.
    async refreshCategoryRows(category, transactionId, surface) {
      const id = String(transactionId);
      if (surface === "needs-review") {
        if (!(await refreshGroupedView())) return null;
        needsReviewPencil(id, "bucket")?.focus({ preventScroll: true });
        return undoAnchor(document.querySelector(LIST));
      }
      const rows = categoryRows(category);
      const fresh = await Promise.all(rows.map((each) => this.refreshRow(each, each.dataset.transactionId === id ? "bucket" : undefined)));
      document.dispatchEvent(new CustomEvent("transaction:updated", { detail: { transactionId, field: "bucket", viewRefreshed: true } }));
      const edited = fresh.find((each) => each?.dataset.transactionId === id);
      return edited ? undoAnchor(edited) : null;
    },

    async saveIntoGroupedView(row, picker, field) {
      const transactionId = row.dataset.transactionId;
      const isCategory = field === "category";
      // The rule offer follows the edit and outlives the re-render (category-rules-controller.js).
      if (isCategory) document.dispatchEvent(new CustomEvent("transaction:category-saved", { detail: { transactionId } }));
      if (!(await refreshGroupedView())) {
        if (picker.isConnected) {
          showPickerError(picker, `${isCategory ? "Category" : "Bucket"} saved, but the view didn't refresh. Reload the page to see it.`);
        }
        return;
      }
      needsReviewPencil(transactionId, field)?.focus({ preventScroll: true });
      this.announce(transactionId, field, { viewRefreshed: true, categorySaved: isCategory });
    },

    announce(transactionId, field, { source = null, viewRefreshed = false, categorySaved = false } = {}) {
      if (field === "category" && !categorySaved) {
        // The rule offer follows a hand edit (category-rules-controller.js).
        document.dispatchEvent(new CustomEvent("transaction:category-saved", { detail: { transactionId } }));
      }
      document.dispatchEvent(
        new CustomEvent("transaction:updated", { detail: { transactionId, field, source, viewRefreshed } }),
      );
    },

    // The same row id keeps its place; focus lands on the pencil that opened the edit.
    async refreshRow(row, field) {
      try {
        const html = await fetchHtml(rowUrl(row));
        const template = document.createElement("template");
        template.innerHTML = html.trim();
        const fresh = template.content.firstElementChild;
        row.replaceWith(fresh);
        if (field) pencilFor(fresh, field)?.focus();
        return fresh;
      } catch (error) {
        if (error.status === 404) {
          row.remove();
          return null;
        }
        console.error("Error refreshing the row:", error);
        const alert = errorAlert("Saved, but the row didn't refresh. Reload the page to see it.");
        (row.querySelector(PICKER) || row).append(alert);
        return row;
      }
    },

    // Every other list on the page holding that transaction refetches its row.
    refreshOthers(detail) {
      if (!detail || detail.transactionId === undefined || detail.viewRefreshed) return;
      const id = CSS.escape(String(detail.transactionId));
      document
        .querySelectorAll(`${LIST} ${ROW}[data-kind="bank"][data-transaction-id="${id}"]`)
        .forEach((row) => {
          if (row !== detail.source) this.refreshRow(row);
        });
    },
  };

  window.TransactionRowController = TransactionRowController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => TransactionRowController.init());
  } else {
    TransactionRowController.init();
  }
  document.addEventListener("htmx:afterSwap", () => TransactionRowController.init());
})();
