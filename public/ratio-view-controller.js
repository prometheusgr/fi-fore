/** RatioViewController - the Ratio card's Targets, Scorecard, Gap and Columns tabs (#2201, #2381) */
const RatioViewController = {
  url: "/api/home/ratio/view",

  init() {
    document.querySelectorAll('[data-controller="ratio-view"]').forEach((root) => this.bind(root));
  },

  // Idempotent: a swapped-in card is a new node without data-bound, so it binds once.
  bind(root) {
    if (root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    root.addEventListener("click", (event) => {
      const button = event.target.closest('[data-action="show-ratio-view"]');
      if (!button || !root.contains(button)) return;
      this.show(root, button.dataset.view);
      this.save(button.dataset.view);
    });
    root.addEventListener("keydown", (event) => this.onKeydown(root, event));
  },

  // Arrows, Home and End move along the tabs; Enter or Space picks the focused one.
  onKeydown(root, event) {
    if (!event.target.closest('[role="tab"]')) return;
    const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
    const at = tabs.indexOf(event.target.closest('[role="tab"]'));
    const moves = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    tabs[(moves[event.key] + tabs.length) % tabs.length].focus();
  },

  show(root, view) {
    root.dataset.ratioView = view;
    root.querySelectorAll('[data-action="show-ratio-view"]').forEach((tab) => {
      const on = tab.dataset.view === view;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      tab.classList.toggle("active", on);
    });
    root.querySelectorAll("[data-view-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.viewPanel !== view;
    });
  },

  // A failed save keeps the view for this visit; the next visit opens on the last saved one.
  save(view) {
    window.fetchJson(this.url, { method: "PUT", body: JSON.stringify({ view }) }).catch((error) => {
      console.warn("Could not save the ratio view:", error);
    });
  },
};

window.RatioViewController = RatioViewController;
document.addEventListener("DOMContentLoaded", () => RatioViewController.init());
document.addEventListener("htmx:afterSwap", () => RatioViewController.init());
