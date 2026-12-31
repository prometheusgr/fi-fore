/** Category rules: the offer where a category changes by hand (docs/CATEGORY_RULES_SPEC.md); rules live on Categories (#2479), merchants are sorted there (#2480) */

// The view's script tag re-runs on every #main swap; keep the first controller.
(function () {
  if (window.CategoryRulesController) {
    window.CategoryRulesController.init();
    return;
  }

  // Long enough to read and click Undo (CATEGORY_RULES_SPEC.md › Configuration).
  const NOTICE_MS = 10000;
  // Short enough to feel live, long enough that typing a word sends one request, not one per key.
  const PREVIEW_DEBOUNCE_MS = 250;
  const EMPTY_PATTERN_REASON = "Enter text to match.";
  const BAR = '[data-testid="rule-offer-bar"]';
  const NOTICE = '[data-testid="rule-notice"]';
  const PATTERN_FIELD = '[data-testid="rule-offer-pattern"]';
  // The no-category line (#769) above Transactions' list follows its count.
  const MERCHANT_LINE = '[data-testid="uncategorized-merchants-line"]';

  const CategoryRulesController = {
    documentEventsBound: false,
    noticeTimer: null,
    carried: [],
    carriedFocus: null,
    slotObserver: null,
    previewTimer: null,
    previewSeq: 0,

    init() {
      this.observeSlot();
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("click", (event) => {
        const target = event.target;
        const action = target.closest("[data-action]");
        if (action) {
          this.handleAction(action.dataset.action, action);
        }
      });
      document.addEventListener("input", (event) => {
        const target = event.target;
        if (target.matches && target.matches(PATTERN_FIELD)) {
          this.schedulePreview(target.closest(BAR));
        }
      });
      document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        if (event.target.closest(BAR)) this.dismissOffer();
      });
      // Any screen that saves a hand edit announces it here; the offer follows (CATEGORY_RULES_SPEC.md › Flow).
      document.addEventListener("transaction:category-saved", (event) => {
        this.dismissOffer();
        this.loadOffer(event.detail.transactionId);
      });
      // A page with no category section can't re-render it, so the budget just set refreshes what this page lists.
      document.addEventListener("category-budget:saved", () => {
        if (!document.querySelector('[data-controller="category-edit"]')) this.refreshRows("Budget set");
      });
      document.addEventListener("htmx:beforeSwap", (event) => this.carryAcrossReload(event));
      document.addEventListener("htmx:afterSwap", (event) => this.carryAcrossReload(event));
      document.addEventListener("mouseover", (event) => this.holdNotice(event, true));
      document.addEventListener("mouseout", (event) => this.holdNotice(event, false));
      document.addEventListener("focusin", (event) => this.holdNotice(event, true));
      document.addEventListener("focusout", (event) => this.holdNotice(event, false));
    },

    handleAction(action, element) {
      switch (action) {
        case "rule-notice-set-budget":
          window.CategoryViewController?.openBudget(element);
          break;
        case "rule-offer-always":
          this.saveRule(element.closest(BAR));
          break;
        case "rule-offer-update":
          this.updateRule(element.closest(BAR));
          break;
        case "rule-offer-once":
          this.dismissOffer();
          break;
        case "rule-offer-pattern-full":
          this.useFullDescription(element.closest(BAR));
          break;
        case "rule-undo":
          this.undoRule(element);
          break;
      }
    },

    slot() {
      return document.getElementById("rule-offer-slot");
    },

    // Needs Review reloads #main: carry the slot's contents into the fresh slot.
    carryAcrossReload(event) {
      if (event.type === "htmx:beforeSwap") {
        // Only a reload of this page keeps the offer; navigating elsewhere leaves it behind.
        const target = event.detail.target;
        const path = event.detail.pathInfo?.requestPath?.split("?")[0];
        const reload = target?.id === "main" && path === window.location.pathname;
        this.carried = reload ? Array.from(this.slot()?.children ?? []) : [];
        // Moving a node blurs it; a user typing in the pattern field keeps their place.
        this.carriedFocus = this.carried.find((node) => node.contains(document.activeElement))
          ? document.activeElement
          : null;
        return;
      }
      const fresh = this.slot();
      if (fresh && this.carried.length) fresh.append(...this.carried);
      this.carriedFocus?.focus();
      this.carried = [];
      this.carriedFocus = null;
    },

    // Whatever else pins below the slot (the bulk bar) needs to know how much room it takes.
    observeSlot() {
      this.slotObserver?.disconnect();
      const slot = this.slot();
      if (!slot) return;
      this.slotObserver = new ResizeObserver(() => {
        document.documentElement.style.setProperty(
          "--rule-offer-height",
          slot.getBoundingClientRect().height + "px",
        );
      });
      this.slotObserver.observe(slot);
    },

    // The offer is a follow-up, never a gate: if it can't load, the edit still stands.
    async loadOffer(id) {
      try {
        const response = await fetch("/api/category-rules/offer?transactionId=" + id);
        if (!response.ok) return;
        const html = await response.text();
        this.keepPlace(id, () => {
          this.dismissOffer();
          if (html) this.slot()?.insertAdjacentHTML("afterbegin", html);
        });
      } catch (error) {
        console.error("Error loading the category rule offer:", error);
      }
    },

    // The bar takes room above the list: the edited row stays where it was on screen.
    keepPlace(id, change) {
      const anchor = document.querySelector('#needs-review-section [data-testid="txn-row"][data-transaction-id="' + id + '"]');
      const before = anchor?.getBoundingClientRect().top;
      change();
      if (!anchor?.isConnected) return;
      const shift = anchor.getBoundingClientRect().top - before;
      this.makeRoomToScroll(window.scrollY + shift);
      window.scrollBy(0, shift);
    },

    // A short page can't scroll far enough to undo the shift; extra height until the bar goes lets it.
    makeRoomToScroll(targetY) {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      if (targetY > room) document.body.style.minHeight = window.innerHeight + targetY + "px";
    },

    patternOf(bar) {
      return bar.querySelector(PATTERN_FIELD).value.trim();
    },

    useFullDescription(bar) {
      if (!bar) return;
      const field = bar.querySelector(PATTERN_FIELD);
      field.value = bar.dataset.description;
      field.focus();
      this.previewNow(bar);
    },

    // Each keystroke invalidates any request in flight; only the latest pattern may update the bar.
    schedulePreview(bar) {
      if (!bar) return;
      clearTimeout(this.previewTimer);
      this.previewSeq++;
      if (!this.patternOf(bar)) {
        this.showEmptyPattern(bar);
        return;
      }
      this.previewTimer = setTimeout(() => this.loadPreview(bar), PREVIEW_DEBOUNCE_MS);
    },

    previewNow(bar) {
      clearTimeout(this.previewTimer);
      this.previewSeq++;
      if (!this.patternOf(bar)) this.showEmptyPattern(bar);
      else this.loadPreview(bar);
    },

    async loadPreview(bar) {
      const seq = ++this.previewSeq;
      const params = new URLSearchParams({
        transactionId: bar.dataset.transactionId,
        pattern: this.patternOf(bar),
      });
      try {
        const result = await fetchJson("/api/category-rules/preview?" + params);
        if (seq !== this.previewSeq || !bar.isConnected) return;
        bar.querySelector(".rule-offer-heading").textContent = result.data.heading;
        bar.querySelector(".rule-offer-preview").innerHTML = result.data.html;
        this.setBlocked(bar, !result.data.coversEdited);
      } catch (error) {
        console.error("Error previewing the category rule:", error);
        if (seq !== this.previewSeq || !bar.isConnected) return;
        // A count for an older pattern would mislead; saving still reports its own errors.
        bar.querySelector(".rule-offer-preview").replaceChildren();
        this.setBlocked(bar, false);
      }
    },

    showEmptyPattern(bar) {
      const reason = document.createElement("p");
      reason.className = "rule-offer-reason";
      reason.dataset.testid = "rule-offer-disabled-reason";
      reason.textContent = EMPTY_PATTERN_REASON;
      bar.querySelector(".rule-offer-preview").replaceChildren(reason);
      this.setBlocked(bar, true);
    },

    setBlocked(bar, blocked) {
      bar.dataset.blocked = String(blocked);
      this.syncButtons(bar);
    },

    dismissOffer() {
      this.slot()?.querySelector(BAR)?.remove();
      document.body.style.minHeight = "";
    },

    async saveRule(bar) {
      if (!bar || bar.dataset.blocked === "true") return;
      const error = bar.querySelector('[data-testid="rule-offer-error"]');
      error.hidden = true;
      this.setBusy(bar, true);
      try {
        const result = await fetchJson("/api/category-rules", {
          method: "POST",
          body: JSON.stringify({
            pattern: this.patternOf(bar),
            categoryId: Number(bar.dataset.categoryId),
          }),
        });
        bar.remove();
        this.showNotice(result.data.noticeHtml);
        await this.refreshRows("Rule saved");
      } catch (err) {
        this.setBusy(bar, false);
        error.textContent = "Couldn't save the rule: " + err.message;
        error.hidden = false;
      }
    },

    // Change-your-rule offer (#772): the rule's category becomes the row's pick.
    async updateRule(bar) {
      if (!bar || bar.dataset.ruleId === undefined) return;
      const error = bar.querySelector('[data-testid="rule-offer-error"]');
      error.hidden = true;
      this.setBusy(bar, true);
      try {
        const result = await fetchJson("/api/category-rules/" + bar.dataset.ruleId, {
          method: "PATCH",
          body: JSON.stringify({
            pattern: bar.dataset.pattern,
            categoryId: Number(bar.dataset.categoryId),
            rows: "move",
          }),
        });
        bar.remove();
        this.showNotice(result.data.noticeHtml);
        await this.refreshRows("Rule updated");
      } catch (err) {
        this.setBusy(bar, false);
        error.textContent = "Couldn't update the rule: " + err.message;
        error.hidden = false;
      }
    },

    async undoRule(button) {
      button.disabled = true;
      // Undo restores the rule's previous definition instead of deleting it (#770).
      const hasSnapshot =
        button.dataset.pattern !== undefined && button.dataset.categoryId !== undefined;
      try {
        const result = await fetchJson("/api/category-rules/" + button.dataset.ruleId + "/undo", {
          method: "POST",
          ...(hasSnapshot
            ? {
                body: JSON.stringify({
                  pattern: button.dataset.pattern,
                  categoryId: Number(button.dataset.categoryId),
                }),
              }
            : {}),
        });
        this.showNotice(result.data.noticeHtml);
        await this.refreshRows("Rule undone");
      } catch (err) {
        button.disabled = false;
        this.showError("rule-undo-error", "Couldn't undo the rule: " + err.message);
      }
    },

    setBusy(bar, busy) {
      bar.classList.toggle("htmx-request", busy);
      this.syncButtons(bar);
    },

    // The primary stays off while the pattern is empty or misses the row just edited.
    syncButtons(bar) {
      const busy = bar.classList.contains("htmx-request");
      bar.querySelectorAll("button").forEach((button) => {
        const primary =
          button.dataset.action === "rule-offer-always" ||
          button.dataset.action === "rule-offer-update";
        button.disabled = busy || (primary && bar.dataset.blocked === "true");
      });
    },

    // Rows move between groups and pick up badges, so the server re-renders the list.
    async refreshRows(done) {
      // A screen that reloads itself (Needs Review) takes the swap over and says when it landed.
      const rowsChanged = new CustomEvent("category-rules:rows-changed", { detail: {} });
      document.dispatchEvent(rowsChanged);
      if (rowsChanged.detail.pending) {
        if (!(await rowsChanged.detail.pending)) this.showRefreshError(done);
        return;
      }
      try {
        const response = await fetch(window.location.pathname + window.location.search);
        if (!response.ok) throw new Error("HTTP " + response.status);
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const fresh = page.getElementById("transactions-data");
        const current = document.getElementById("transactions-data");
        if (!fresh || !current) throw new Error("Transaction list not found");
        current.replaceWith(fresh);
        this.syncMerchantsLine(page);
      } catch (error) {
        console.error("Error refreshing transactions:", error);
        this.showRefreshError(done);
      }
    },

    // The line sits outside #transactions-data, but the re-fetched page knows its new count.
    syncMerchantsLine(page) {
      const current = document.querySelector(MERCHANT_LINE);
      const fresh = page.querySelector(MERCHANT_LINE);
      if (!current && !fresh) return;
      if (current) {
        if (fresh) current.replaceWith(fresh);
        else current.remove();
        return;
      }
      // Rows were categorized some other way; the server says the line is back.
      this.slot()?.before(fresh);
    },

    showRefreshError(done) {
      this.showError("rule-refresh-error", done + ", but the list didn't refresh. Reload the page to see it.");
    },

    showNotice(html) {
      const slot = this.slot();
      if (!slot) return;
      slot.querySelectorAll(NOTICE + ', [data-testid="rule-undo-error"]').forEach((el) => el.remove());
      slot.insertAdjacentHTML("beforeend", html);
      // The bar the user clicked is gone; keep the way back one keypress away.
      slot.querySelector('[data-testid="rule-notice-undo"]')?.focus();
      this.startNoticeTimer();
    },

    showError(testid, message) {
      const slot = this.slot();
      if (!slot) return;
      slot.querySelector('[data-testid="' + testid + '"]')?.remove();
      const alert = document.createElement("div");
      alert.className = "alert alert-error";
      alert.setAttribute("role", "alert");
      alert.dataset.testid = testid;
      alert.textContent = message;
      slot.append(alert);
    },

    startNoticeTimer() {
      clearTimeout(this.noticeTimer);
      this.noticeTimer = setTimeout(() => {
        this.slot()?.querySelector(NOTICE)?.remove();
      }, NOTICE_MS);
    },

    holdNotice(event, holding) {
      const notice = event.target.closest && event.target.closest(NOTICE);
      if (!notice) return;
      // Moving between the notice's own children is not leaving it.
      if (!holding && event.relatedTarget && notice.contains(event.relatedTarget)) return;
      if (holding) clearTimeout(this.noticeTimer);
      else this.startNoticeTimer();
    },
  };
  window.CategoryRulesController = CategoryRulesController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => CategoryRulesController.init());
  } else {
    CategoryRulesController.init();
  }
  document.addEventListener("htmx:afterSwap", () => CategoryRulesController.init());
})();
