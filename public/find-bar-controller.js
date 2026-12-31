/** Find bar for the desktop app */

(function () {
  const BAR_MARKUP = `
    <div class="find-bar" data-controller="find-bar" data-testid="find-bar" hidden>
      <input type="search" data-testid="find-input" placeholder="Find on page" aria-label="Find on page" />
      <span class="find-count" data-testid="find-count" aria-live="polite">0 of 0</span>
      <button type="button" data-action="find-prev" data-testid="find-prev" aria-label="Previous match">▲</button>
      <button type="button" data-action="find-next" data-testid="find-next" aria-label="Next match">▼</button>
      <button type="button" data-action="find-expand-groups" data-testid="find-expand-groups" class="find-expand" aria-label="Expand collapsed groups" hidden>Expand groups</button>
      <button type="button" data-action="find-close" data-testid="find-close" aria-label="Close find">✕</button>
    </div>`;

  const FindBarController = {
    bar: null,
    input: null,
    count: null,
    documentBound: false,
    listenersRegistered: false,
    lastQuery: "",

    init() {
      this.ensureBar();
      if (!this.bar) return;
      this.input = this.bar.querySelector('[data-testid="find-input"]');
      this.count = this.bar.querySelector('[data-testid="find-count"]');
      this.bindDocumentEvents();
      this.bindBarEvents();
      this.registerElectronListeners();
      this.updateExpandButton();
    },

    /** The desktop bridge is the gate: without it the browser's find stays. */
    desktopApi() {
      const api = window.electronAPI;
      return api && typeof api.findInPage === "function" ? api : null;
    },

    ensureBar() {
      this.bar = document.querySelector('[data-testid="find-bar"]');
      if (this.bar || !this.desktopApi()) return;
      const host = document.createElement("div");
      host.innerHTML = BAR_MARKUP;
      this.bar = host.firstElementChild;
      document.body.appendChild(this.bar);
    },

    bindDocumentEvents() {
      if (this.documentBound) return;
      this.documentBound = true;
      document.addEventListener("keydown", (event) => this.onKeydown(event), true);
      document.addEventListener("focusin", (event) => this.onFocusIn(event));
    },

    /** A body swap rebuilds the bar, so the guard sits on the element, not the module. */
    bindBarEvents() {
      if (this.bar.dataset.bound === "true") return;
      this.bar.dataset.bound = "true";
      this.bar.addEventListener("click", (event) => this.onClick(event));
      if (this.input) {
        this.input.addEventListener("input", () => this.onInput());
        this.input.addEventListener("keydown", (event) => this.onInputKeydown(event));
      }
    },

    /** Focus landing outside the bar means the user moved on to another field. */
    onFocusIn(event) {
      if (!this.bar || this.bar.hidden) return;
      const target = event.target instanceof Node ? event.target : null;
      if (target && !this.bar.contains(target)) this.close();
    },

    onKeydown(event) {
      const key = (event.key || "").toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "f") {
        if (!this.bar) return; // web mode: the browser keeps its own find.
        event.preventDefault();
        this.open();
        return;
      }
      if (!this.bar || this.bar.hidden) return;
      if (key === "escape") {
        event.preventDefault();
        this.close();
        return;
      }
      if (key === "f3") {
        event.preventDefault();
        if (event.shiftKey) this.findPrev();
        else this.findNext();
      }
    },

    onClick(event) {
      const target = event.target instanceof Element ? event.target : null;
      const trigger = target && target.closest("[data-action]");
      const action = trigger && trigger.getAttribute("data-action");
      if (!action) return;
      event.preventDefault();
      if (action === "find-prev") this.findPrev();
      else if (action === "find-next") this.findNext();
      else if (action === "find-close") this.close();
      else if (action === "find-expand-groups") this.expandGroups();
    },

    onInputKeydown(event) {
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.shiftKey) this.findPrev();
        else this.findNext();
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
    },

    open() {
      if (!this.bar) return;
      this.bar.hidden = false;
      this.updateExpandButton();
      if (this.input) {
        this.input.focus();
        this.input.select();
      }
      if (this.input && this.input.value) this.onInput();
    },

    /** Electron's findInPage drops focus to the page; refocus only when the user did not pick another field. */
    refocusInput() {
      if (!this.bar || this.bar.hidden || !this.input) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== this.input) return;
      if (active !== this.input) this.input.focus();
    },

    close() {
      if (!this.bar) return;
      this.clearHighlights();
      this.bar.hidden = true;
      if (this.input) this.input.value = "";
      this.lastQuery = "";
      this.updateCount({ matches: 0, activeMatchOrdinal: 0 });
    },

    onInput() {
      const query = this.input ? this.input.value : "";
      this.lastQuery = query;
      if (!query) {
        this.clearHighlights();
        this.updateCount({ matches: 0, activeMatchOrdinal: 0 });
        return;
      }
      this.findNext(false);
    },

    findNext(findNext = true) {
      const api = this.desktopApi();
      const query = (this.input && this.input.value) || this.lastQuery;
      if (!api || !query) return;
      api.findInPage(query, { forward: true, findNext });
    },

    findPrev() {
      const api = this.desktopApi();
      const query = (this.input && this.input.value) || this.lastQuery;
      if (!api || !query) return;
      api.findInPage(query, { forward: false, findNext: true });
    },

    clearHighlights() {
      const api = this.desktopApi();
      if (api && typeof api.stopFindInPage === "function") {
        api.stopFindInPage("clearSelection");
      }
    },

    updateCount(result) {
      if (!this.count) return;
      const reported = result && typeof result.matches === "number" ? result.matches : 0;
      const total = Math.max(0, reported - this.ownMatches());
      const current =
        total > 0 && result && typeof result.activeMatchOrdinal === "number"
          ? Math.min(result.activeMatchOrdinal, total)
          : 0;
      this.count.textContent = `${current} of ${total}`;
      const hasQuery = !!(this.input && this.input.value);
      this.bar.classList.toggle("no-match", hasQuery && total === 0);
    },

    /** The browser counts the query typed in the find input as a match of itself. */
    ownMatches() {
      const query = ((this.input && this.input.value) || "").toLowerCase();
      if (!query) return 0;
      return this.input.value.toLowerCase().split(query).length - 1;
    },

    registerElectronListeners() {
      if (this.listenersRegistered) return;
      const api = this.desktopApi();
      if (!api) return;
      if (typeof api.onFoundInPage === "function") {
        api.onFoundInPage((result) => {
          this.updateCount(result);
          this.refocusInput();
        });
      }
      if (typeof api.onFindOpen === "function") {
        api.onFindOpen(() => this.open());
      }
      this.listenersRegistered = true;
    },

    /** Collapsed groups hide text the search cannot see, so offer to open them. */
    hasCollapsedGroups() {
      const needsReview = document.querySelector("#needs-review-section table.collapsed");
      const category = document.querySelector(
        '[data-action="toggle-category"][aria-expanded="false"]',
      );
      return !!(needsReview || category);
    },

    updateExpandButton() {
      const button = this.bar.querySelector('[data-testid="find-expand-groups"]');
      if (!button) return;
      button.hidden = !this.hasCollapsedGroups();
    },

    expandGroups() {
      expandCollapsedGroups();
      this.updateExpandButton();
      if (this.input && this.input.value) this.onInput();
    },
  };

  /** Opens every collapsed group, so a search can reach the text inside them. */
  function expandCollapsedGroups() {
    for (let pass = 0; pass < 5; pass += 1) {
      const headers = [
        ...document.querySelectorAll('[data-action="toggle-review-group"]'),
      ].filter((header) => {
        const table = document.getElementById(header.dataset.groupId);
        return table && table.classList.contains("collapsed");
      });
      const toggles = [
        ...document.querySelectorAll('[data-action="toggle-category"]'),
      ].filter(
        (button) =>
          button.getAttribute("aria-expanded") === "false" &&
          button.offsetParent !== null,
      );
      if (headers.length === 0 && toggles.length === 0) return;
      headers.forEach((header) => header.click());
      toggles.forEach((button) => button.click());
    }
  }

  window.FindBarController = FindBarController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => FindBarController.init());
  } else {
    FindBarController.init();
  }
  document.addEventListener("htmx:afterSwap", () => FindBarController.init());
})();
