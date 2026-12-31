// Live Connections: SimpleFIN errors inline, New account fields shown on load.
(function () {
  // HTMX re-runs this script each time the page is swapped in; keep one controller.
  if (window.LiveConnectionsController) {
    window.LiveConnectionsController.init();
    return;
  }

  const LiveConnectionsController = {
    // Idempotent: a re-init after an HTMX swap must not double-bind the container.
    init() {
      const root = document.querySelector('[data-controller="live-connections"]');
      if (!root) return;
      // A row that opens on New account shows its fields at once, not just after a change (#793).
      root.querySelectorAll('[data-action="pick-account"]').forEach((select) => this.toggleNewAccount(select));
      if (root.dataset.bound === "true") return;
      root.dataset.bound = "true";

      root.addEventListener("htmx:sendError", (event) => this.showUnreachable(root, event));
      root.addEventListener("change", (event) => {
        if (event.target.matches('[data-action="pick-account"]')) this.toggleNewAccount(event.target);
      });
    },

    // No response at all (fi-fore's server down): htmx swaps nothing, so say so where errors go.
    showUnreachable(root, event) {
      const target = this.errorSlotFor(root, event.detail.elt);
      if (!target) return;
      const alert = document.createElement("div");
      alert.className = "alert alert-error";
      alert.textContent = "Couldn't reach fi-fore. Check that it's running, then try again.";
      target.replaceChildren(alert);
    },

    errorSlotFor(root, elt) {
      const host = elt.closest("[data-error-target]");
      return host && root.querySelector(host.dataset.errorTarget);
    },

    toggleNewAccount(select) {
      const fields = select.closest("td").querySelector(".simplefin-new-account");
      if (fields) fields.hidden = select.value !== "new";
    },
  };

  window.LiveConnectionsController = LiveConnectionsController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => LiveConnectionsController.init());
  } else {
    LiveConnectionsController.init();
  }
  document.addEventListener("htmx:afterSwap", () => LiveConnectionsController.init());
})();
