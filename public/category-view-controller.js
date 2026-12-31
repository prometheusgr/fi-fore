/** Categories section controller (docs/CATEGORY_VIEW_SPEC.md) */

// The view's script tag re-runs on every #main swap; keep the first controller.
(function () {
  if (window.CategoryViewController) {
    window.CategoryViewController.init();
    return;
  }

  const CATEGORY_VIEW = '[data-testid="category-view"]';
  // Clicks inside these continue an action started in a row (match / create forecast).
  const ACTION_MODALS = "#match-modal, #forecast-modal";
  // The controls that cancel those modals; any other click inside them keeps the action going.
  const MODAL_DISMISS = '[data-action="close-match-modal"], [data-action="close-forecast-modal"]';
  const BUDGET_MODAL = "#category-budget-modal";

  const CategoryViewController = {
    documentEventsBound: false,
    month: null,
    expanded: new Set(),
    // Top-level category group whose row action is in flight, or null.
    pendingGroupId: null,
    // The #item- hash already landed on, so a re-render doesn't scroll back to it.
    linkedHash: null,
    // Items whose Mark reviewed request is in flight.
    pendingReviews: new Set(),
    // The budget button that opened the modal; focus returns there on close.
    budgetOpener: null,

    init() {
      this.bindDocumentEvents();
      const root = document.querySelector(CATEGORY_VIEW);
      // Expanded state lasts across re-renders of one month, not across visits.
      if (!root) {
        this.month = null;
        this.expanded.clear();
        document.querySelector(BUDGET_MODAL)?.remove();
        return;
      }
      if (root.dataset.month !== this.month) {
        this.month = root.dataset.month;
        this.expanded.clear();
      }
      this.applyExpanded(root);
      this.revealLinked();
    },

    // A link to /days?month=…#item-<key> (Cash Status's gap to the plan, #1288) opens the row's category and lands on it once.
    revealLinked() {
      const hash = window.location.hash;
      const match = /^#item-([\w-]+)$/.exec(hash);
      if (!match || this.linkedHash === hash) return;
      const root = document.querySelector(CATEGORY_VIEW);
      const item = root?.querySelector(`[data-item="${CSS.escape(match[1])}"]`);
      if (!item) return;
      this.linkedHash = hash;
      root.querySelectorAll("[data-linked]").forEach((el) => el.removeAttribute("data-linked"));
      this.reveal(item);
      item.dataset.linked = "true";
      item.tabIndex = -1;
      item.scrollIntoView({ block: "center" });
      item.focus({ preventScroll: true });
    },

    bindDocumentEvents() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;

      document.addEventListener("click", (e) => this.trackActionSource(e), true);
      document.addEventListener("click", (e) => this.handleClick(e));
      document.addEventListener("keydown", (e) => this.clearPendingOnEscape(e));
      // reconciliation-controller.js fires this before swapping all of #main; re-render just this section instead.
      document.addEventListener("reconciliation:reload", (e) => {
        if (this.pendingGroupId === null || !document.querySelector(CATEGORY_VIEW)) return;
        e.preventDefault();
        // Hand back the swap so the caller can wait for it before showing a confirmation.
        e.detail.pending = this.refresh(this.pendingGroupId);
      });
      document.addEventListener("htmx:responseError", (e) => this.handleRefreshError(e));
      document.addEventListener("htmx:sendError", (e) => this.handleRefreshError(e));
      document.addEventListener("click", (e) => this.handleBudgetModalClick(e));
      window.addEventListener("hashchange", () => this.revealLinked());
      document.addEventListener("submit", (e) => this.handleBudgetSubmit(e));
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && document.querySelector(BUDGET_MODAL)) this.closeBudgetModal();
      });
      // A category saved on a shared row moves its amount between categories here (#2127).
      document.addEventListener("transaction:updated", (e) => {
        if (e.detail?.field === "category" && !e.detail.viewRefreshed) this.refreshTotals();
      });
    },

    /** Just this section: the row that changed was already swapped in place. */
    refreshTotals() {
      const root = document.querySelector(CATEGORY_VIEW);
      if (!root) return Promise.resolve();
      const url = new URL(root.dataset.refreshUrl, window.location.origin);
      url.searchParams.set("view", document.querySelector(".days-view") ? "days" : "reconciliation");
      url.searchParams.set("only", "categories");
      return htmx.ajax("GET", url.toString(), { source: root, target: root, swap: "outerHTML" });
    },

    /** Item-line buttons that end in reconciliation-controller.js reloadView(): match, unmatch, create forecast. */
    trackActionSource(e) {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const modal = target.closest(ACTION_MODALS);
      if (modal) {
        // A cancelled modal's pending reload would swallow the next unrelated one (#399); the overlay is the modal itself.
        if (target === modal || target.closest(MODAL_DISMISS)) this.pendingGroupId = null;
        return;
      }
      const button = target.closest(`${CATEGORY_VIEW} .category-item-actions button`);
      const reloads = button && button.dataset.action !== "category-mark-reviewed";
      this.pendingGroupId = reloads ? button.closest(".category-group").dataset.categoryId : null;
    },

    /** A modal that is open swallows the Escape key; its action is not a reload then. */
    clearPendingOnEscape(e) {
      if (e.key !== "Escape" || !this.modalOpen()) return;
      this.pendingGroupId = null;
    },

    modalOpen() {
      const match = document.getElementById("match-modal");
      const forecast = document.getElementById("forecast-modal");
      return (
        (match && match.classList.contains("active")) ||
        (forecast && forecast.classList.contains("active"))
      );
    },

    handleClick(e) {
      const button = e.target.closest && e.target.closest(`${CATEGORY_VIEW} button[data-action]`);
      if (!button) return;
      switch (button.dataset.action) {
        case "toggle-category":
          this.toggle(button.closest('[data-testid="category-row"]'));
          break;
        case "category-mark-reviewed":
          this.markReviewed(button);
          break;
        case "set-category-budget":
        case "edit-category-budget":
          this.openBudget(button);
          break;
        case "remove-category-budget":
          this.removeBudget(button);
          break;
        default:
          return;
      }
      e.preventDefault();
    },

    toggle(row) {
      const id = row.dataset.categoryId;
      if (this.expanded.has(id)) this.expanded.delete(id);
      else this.expanded.add(id);
      this.applyExpanded(row.closest(CATEGORY_VIEW));
    },

    /** Expand the category (and its parents) holding an element, so a moved item is on screen. */
    reveal(element) {
      const root = document.querySelector(CATEGORY_VIEW);
      let id = element.closest(".category-detail-row, .category-budget-row")?.dataset.parentId;
      if (!root || !id) return;
      while (id) {
        this.expanded.add(id);
        id = root.querySelector(`.category-row[data-category-id="${CSS.escape(id)}"]`)?.dataset.parentId;
      }
      this.applyExpanded(root);
    },

    /** A row shows when its parent row is shown and expanded; rows come parent-first. */
    applyExpanded(root) {
      root.querySelectorAll(".category-group").forEach((group) => {
        const shown = new Set();
        group.querySelectorAll("tr").forEach((tr) => {
          const parentId = tr.dataset.parentId;
          const visible = !parentId || (shown.has(parentId) && this.expanded.has(parentId));
          tr.hidden = !visible;
          if (tr.dataset.testid === "category-row") {
            if (visible) shown.add(tr.dataset.categoryId);
            const toggle = tr.querySelector('[data-action="toggle-category"]');
            if (toggle) {
              toggle.setAttribute("aria-expanded", String(this.expanded.has(tr.dataset.categoryId)));
            }
          }
        });
      });
    },

    async markReviewed(button) {
      const groupId = button.closest(".category-group").dataset.categoryId;
      const { transactionId, forecastId, occurrenceMonth } = button.dataset;
      const occurrence = occurrenceMonth || this.month;
      const key = transactionId ? `t${transactionId}` : `f${forecastId}-${occurrence}`;
      if (this.pendingReviews.has(key)) return;
      this.pendingReviews.add(key);
      // A second click while the request is in flight would review twice (#399).
      button.disabled = true;
      try {
        const response = await fetch("/api/reconciliation/data/bulk-mark-reviewed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transaction_ids: transactionId ? [Number(transactionId)] : [],
            forecast_occurrences: forecastId
              ? [{ forecast_id: Number(forecastId), occurrence_month: occurrence }]
              : [],
            month: this.month,
          }),
        });
        if (!response.ok) throw new Error(`status ${response.status}`);
        this.refresh(groupId);
      } catch (error) {
        console.error("[CategoryViewController] Mark reviewed failed:", error);
        this.showError(groupId);
      } finally {
        this.pendingReviews.delete(key);
        button.disabled = false;
      }
    },

    /** The account types the section shows, so a seed or re-open count matches its Spent column. */
    accountTypeParams(params) {
      const root = document.querySelector(CATEGORY_VIEW);
      if (!root) return params;
      const url = new URL(root.dataset.refreshUrl, window.location.origin);
      url.searchParams.getAll("accountTypes").forEach((type) => params.append("accountTypes", type));
      return params;
    },

    /** Any button with data-category (and data-forecast-id to edit) can open it, inside the section or not. */
    async openBudget(button) {
      const groupId = button.closest(".category-group")?.dataset.categoryId ?? null;
      const month = button.dataset.month || this.month;
      const params = this.accountTypeParams(
        new URLSearchParams({ month, category: button.dataset.category }),
      );
      if (button.dataset.action === "edit-category-budget") {
        params.set("forecast_id", button.dataset.forecastId);
      }
      button.disabled = true;
      try {
        const response = await fetch(`/api/category-budget/form?${params}`);
        if (!response.ok) throw new Error(`status ${response.status}`);
        this.showBudgetModal(await response.text(), groupId, button);
      } catch (error) {
        console.error("[CategoryViewController] Opening the budget failed:", error);
        this.showError(groupId);
      } finally {
        button.disabled = false;
      }
    },

    showBudgetModal(html, groupId, opener) {
      document.querySelector(BUDGET_MODAL)?.remove();
      document.body.insertAdjacentHTML("beforeend", html);
      const modal = document.querySelector(BUDGET_MODAL);
      if (groupId !== null) modal.dataset.groupId = groupId;
      modal.classList.add("active");
      this.budgetOpener = opener;
      const amount = modal.querySelector('[name="amount"]');
      amount.focus();
      amount.select();
    },

    closeBudgetModal() {
      document.querySelector(BUDGET_MODAL)?.remove();
      // An opener in an overflow menu is hidden by now; its menu's button takes focus back.
      const menuButton = this.budgetOpener?.closest("[data-overflow-menu]")?.querySelector('[aria-haspopup="menu"]');
      const opener = menuButton ?? this.budgetOpener;
      if (opener?.isConnected) opener.focus();
      this.budgetOpener = null;
    },

    handleBudgetModalClick(e) {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const closes =
        target.matches(BUDGET_MODAL) ||
        target.closest(`${BUDGET_MODAL} [data-action="close-category-budget"]`);
      if (closes) this.closeBudgetModal();
    },

    handleBudgetSubmit(e) {
      const form = e.target.closest && e.target.closest('[data-action="submit-category-budget"]');
      if (!form) return;
      e.preventDefault();
      this.saveBudget(form);
    },

    async saveBudget(form) {
      const modal = form.closest(BUDGET_MODAL);
      const save = modal.querySelector('[data-testid="category-budget-save"]');
      if (save.disabled) return;
      const fields = form.elements;
      const amount = Number(fields.amount.value);
      if (!fields.amount.value || !(amount > 0)) {
        this.showBudgetError(form, "Enter an amount above zero.");
        return;
      }
      const forecastId = form.dataset.forecastId;
      save.disabled = true;
      let saved = false;
      try {
        await window.fetchJson(
          forecastId ? `/api/category-budget/${forecastId}` : "/api/category-budget",
          {
            method: forecastId ? "PUT" : "POST",
            body: JSON.stringify({
              month: form.dataset.month,
              category: fields.category.value,
              amount,
              frequency: fields.frequency.value,
              notes: fields.notes.value,
              parent_budget: fields.parent_budget?.value,
              accountTypes: this.accountTypeParams(new URLSearchParams()).getAll("accountTypes"),
            }),
          },
        );
        saved = true;
      } catch (error) {
        console.error("[CategoryViewController] Saving the budget failed:", error);
        const verb = forecastId ? "save" : "set";
        // A 400 says what to change, such as a parent budget lowered to nothing (#2556).
        this.showBudgetError(form, error.status === 400 ? error.message : `Couldn't ${verb} the budget. Try again.`);
      } finally {
        save.disabled = false;
      }
      if (!saved) return;
      this.closeBudgetModal();
      if (!document.querySelector(CATEGORY_VIEW)) {
        document.dispatchEvent(new CustomEvent("category-budget:saved"));
        return;
      }
      // A failed re-render shows its own error in the section (handleRefreshError).
      await this.refresh(modal.dataset.groupId ?? null);
    },

    showBudgetError(form, message) {
      const alert = form.querySelector('[data-testid="category-budget-error"]');
      alert.textContent = message;
      alert.hidden = false;
    },

    async removeBudget(button) {
      const groupId = button.closest(".category-group")?.dataset.categoryId ?? null;
      const { categoryId, forecastId } = button.dataset;
      const params = this.accountTypeParams(new URLSearchParams({ month: this.month }));
      button.disabled = true;
      let removed;
      try {
        const response = await fetch(`/api/category-budget/${forecastId}?${params}`, {
          method: "DELETE",
        });
        if (!response.ok) throw new Error(`status ${response.status}`);
        removed = (await response.json()).data;
      } catch (error) {
        console.error("[CategoryViewController] Removing the budget failed:", error);
        this.showError(groupId);
        button.disabled = false;
        return;
      }
      await this.refresh(groupId);
      this.offerUndoRemove(removed, groupId, categoryId);
    },

    offerUndoRemove({ item, reopened, giveBack }, groupId, categoryId) {
      const root = document.querySelector(CATEGORY_VIEW);
      if (!root) return;
      const anchor =
        root.querySelector(
          `.category-budget-row[data-parent-id="${CSS.escape(categoryId)}"] [data-testid="category-budget-line"]`,
        ) || root.querySelector(".section-header");
      const review =
        typeof reopened === "number" && reopened > 0
          ? ` ${reopened} ${reopened === 1 ? "charge needs" : "charges need"} review again.`
          : "";
      window.UndoNotice.show({
        anchor,
        message: `Removed the ${item.category} budget.${review}`,
        onUndo: () => this.restoreBudget(item, groupId),
        action: giveBack && {
          label: `Raise ${giveBack.name} by ${this.money(giveBack.amount)}`,
          onClick: () => this.giveBudgetBack(item, giveBack, groupId, anchor),
        },
      });
    },

    /** The parent's Change from, upward (the create side's "Lower it"); one Undo reverses both steps (#2563). */
    async giveBudgetBack(item, giveBack, groupId, anchor) {
      let change;
      try {
        const response = await fetch(`/api/forecast/items/${giveBack.forecastId}/change-from`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ month: giveBack.from, amount: 0 - giveBack.raisedTo }),
        });
        if (!response.ok) throw new Error(`status ${response.status}`);
        change = (await response.json()).data;
      } catch (error) {
        console.error("[CategoryViewController] Raising the parent budget failed:", error);
        this.showError(groupId);
        return;
      }
      await this.refresh(groupId);
      const month = window.LocalDate.monthLabel(giveBack.from, "long");
      window.UndoNotice.show({
        anchor: document.body.contains(anchor) ? anchor : document.querySelector(`${CATEGORY_VIEW} .section-header`),
        message: `Removed the ${item.category} budget and raised ${giveBack.name} to ${this.money(giveBack.raisedTo)}/mo from ${month}.`,
        onUndo: () => this.undoGiveBack(item, giveBack, change, groupId),
      });
    },

    async undoGiveBack(item, giveBack, change, groupId) {
      try {
        const response = await fetch(`/api/forecast/items/${giveBack.forecastId}/change-from/undo`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ historyId: change.historyId, previousAmount: change.previousAmount }),
        });
        if (!response.ok) throw new Error(`status ${response.status}`);
      } catch (error) {
        console.error("[CategoryViewController] Undoing the raised parent budget failed:", error);
        this.showError(groupId);
        return;
      }
      await this.restoreBudget(item, groupId);
    },

    money(amount) {
      return `$${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    },

    async restoreBudget(item, groupId) {
      try {
        const response = await fetch(`/api/category-budget/${encodeURIComponent(item.id)}/restore`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ month: this.month }),
        });
        if (response.status === 409) {
          this.showError(groupId, (await response.json()).error.message);
          return;
        }
        if (!response.ok) throw new Error(`status ${response.status}`);
        await this.refresh(groupId);
      } catch (error) {
        console.error("[CategoryViewController] Restoring the budget failed:", error);
        this.showError(groupId);
      }
    },

    /** One HTMX GET re-renders the whole section: an action can change two categories and the totals. */
    refresh(groupId) {
      this.pendingGroupId = null;
      const root = document.querySelector(CATEGORY_VIEW);
      if (!root) return;
      this.clearError();
      const url = new URL(root.dataset.refreshUrl, window.location.origin);
      url.searchParams.set(
        "view",
        document.querySelector(".days-view") ? "days" : "reconciliation",
      );
      // The sibling sections come back out-of-band, so their state is restored by hand.
      const checkedItems = this.checkedItemIds();
      const reviewedItemsOpen = this.reviewedItemsOpen();
      const settled = this.nextSettle();
      return htmx
        .ajax("GET", url.toString(), {
          source: this.group(groupId) || root,
          target: root,
          swap: "outerHTML",
        })
        .then(() => (document.querySelector(CATEGORY_VIEW) === root ? null : settled))
        .then(() => {
          this.restoreCheckedItems(checkedItems);
          this.restoreReviewedItemsOpen(reviewedItemsOpen);
        });
    },

    /** htmx.ajax resolves before the swap settles, and settling resets class attributes the restore just set. */
    nextSettle(selector = CATEGORY_VIEW) {
      return new Promise((resolve) => {
        const onSettle = (e) => {
          if (!e.target.matches?.(selector)) return;
          document.removeEventListener("htmx:afterSettle", onSettle);
          resolve();
        };
        document.addEventListener("htmx:afterSettle", onSettle);
      });
    },

    /** Re-render what a category change touches without swapping #main; null on a page with no category view. */
    async refreshInPlace() {
      if (!document.querySelector(CATEGORY_VIEW)) return this.refreshNeedsReviewAlone();
      await this.refresh(null);
      return !document.querySelector(`${CATEGORY_VIEW} [data-testid="category-error"]`);
    },

    // Days shows Needs review on its own tab (#2336), so it re-renders without Categories.
    async refreshNeedsReviewAlone() {
      const section = document.querySelector(".days-view #needs-review-section");
      const container = document.querySelector(".reconciliation-container");
      if (!section || !container) return null;
      const query = container.dataset.reconAccountTypes;
      const url = `/api/needs-review/${encodeURIComponent(container.dataset.reconMonth)}${query ? `?${query}` : ""}`;
      const checkedItems = this.checkedItemIds();
      const reviewedItemsOpen = this.reviewedItemsOpen();
      const settled = this.nextSettle("#needs-review-section");
      await htmx.ajax("GET", url, { source: section, target: section, swap: "outerHTML" });
      if (document.getElementById("needs-review-section") === section) return false;
      await settled;
      this.restoreCheckedItems(checkedItems);
      this.restoreReviewedItemsOpen(reviewedItemsOpen);
      return true;
    },

    /** Whether the user had the "Show reviewed" list open. */
    reviewedItemsOpen() {
      return Boolean(
        document.querySelector('[data-testid="reviewed-items"]')?.open,
      );
    },

    restoreReviewedItemsOpen(open) {
      if (!open) return;
      const details = document.querySelector('[data-testid="reviewed-items"]');
      if (details) details.open = true;
    },

    /** Needs Review items the user had ticked. */
    checkedItemIds() {
      return [
        ...document.querySelectorAll(
          "#needs-review-section input[type=checkbox]:checked",
        ),
      ].map((box) => ({
        attribute: box.hasAttribute("data-forecast-id")
          ? "data-forecast-id"
          : "data-transaction-id",
        id: box.dataset.forecastId || box.dataset.transactionId,
      }));
    },

    restoreCheckedItems(items) {
      for (const item of items) {
        if (!item.id) continue;
        const box = document.querySelector(
          `#needs-review-section input[type=checkbox][${item.attribute}="${item.id}"]`,
        );
        if (box) box.checked = true;
      }
      if (typeof window.updateBulkSelectionInfo === "function") {
        window.updateBulkSelectionInfo();
      }
    },

    handleRefreshError(e) {
      const elt = e.detail && e.detail.elt;
      const group = elt && elt.closest && elt.closest(`${CATEGORY_VIEW} .category-group`);
      if (!group && !(elt && elt.matches && elt.matches(CATEGORY_VIEW))) return;
      e.preventDefault();
      this.showError(group ? group.dataset.categoryId : null);
    },

    group(groupId) {
      if (groupId === null) return null;
      return [...document.querySelectorAll(`${CATEGORY_VIEW} .category-group`)].find(
        (g) => g.dataset.categoryId === groupId,
      );
    },

    showError(groupId, message) {
      const root = document.querySelector(CATEGORY_VIEW);
      if (!root) return;
      this.clearError();
      const group = this.group(groupId);
      const name = group ? group.dataset.categoryName : "categories";
      const alert = document.createElement("div");
      alert.className = "alert alert-error";
      alert.setAttribute("role", "alert");
      alert.dataset.testid = "category-error";
      alert.textContent = message || `Couldn't update ${name}. Try again.`;
      if (group) {
        const row = document.createElement("tr");
        row.className = "category-error-row";
        const cell = document.createElement("td");
        cell.colSpan = root.querySelector("thead tr").cells.length;
        cell.appendChild(alert);
        row.appendChild(cell);
        group.prepend(row);
      } else {
        root.prepend(alert);
      }
    },

    clearError() {
      document
        .querySelectorAll(`${CATEGORY_VIEW} .category-error-row, ${CATEGORY_VIEW} [data-testid="category-error"]`)
        .forEach((el) => el.remove());
    },
  };
  window.CategoryViewController = CategoryViewController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => CategoryViewController.init());
  } else {
    CategoryViewController.init();
  }
  document.addEventListener("htmx:afterSwap", () => CategoryViewController.init());
})();
