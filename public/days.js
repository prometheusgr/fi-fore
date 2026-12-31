// Days tabs (#2336): htmx switches the tabs; this opens the tab an old #section link meant.
(function () {
  if (window.DaysTabsController) {
    window.DaysTabsController.init();
    return;
  }

  const BAR = '[data-controller="days-tabs"]';
  const HASH_TABS = {
    "#cash-position": "cash",
    "#filters": "cash",
    "#needs-review": "review",
    "#ratio": "ratio",
    "#categories": "categories",
  };

  function tabForHash(hash) {
    return /^#item-[\w-]+$/.test(hash) ? "categories" : HASH_TABS[hash];
  }

  const DaysTabsController = {
    // Idempotent: a swapped-in bar is a new node and binds once.
    init() {
      const bar = document.querySelector(BAR);
      if (!bar || bar.dataset.bound === "true") return;
      bar.dataset.bound = "true";
      this.followSectionHash(bar);
    },

    followSectionHash(bar) {
      const hash = window.location.hash;
      const link = bar.querySelector(`[data-tab="${tabForHash(hash)}"]`);
      if (!link || link.getAttribute("aria-current") === "page") return;
      // A Categories row link keeps its #item- hash for category-view-controller.js to land on.
      const url = link.getAttribute("href") + (hash.startsWith("#item-") ? hash : "");
      window.history.replaceState(window.history.state, "", url);
      if (window.htmx && document.getElementById("main")) {
        window.htmx.ajax("GET", url, { target: "#main", swap: "innerHTML" });
      } else {
        window.location.replace(url);
      }
    },
  };

  window.DaysTabsController = DaysTabsController;
  document.addEventListener("DOMContentLoaded", () => DaysTabsController.init());
  document.addEventListener("htmx:afterSwap", () => DaysTabsController.init());
  document.addEventListener("htmx:historyRestore", () => DaysTabsController.init());
  DaysTabsController.init();
})();
