// Sidebar sync box (#2341, #2282): one-click SimpleFIN sync via POST /api/sync, or Electron import window on desktop.

// The result stays visible this long before the sidebar refreshes and replaces it.
var RESULT_DISPLAY_MS = 2000;

// Loaded once by the shell; a second run (a stray script tag) keeps the first controller.
(function () {
  if (window.SyncBoxController) {
    window.SyncBoxController.init();
    return;
  }

  const SyncBoxController = {
    init() {
      this.bindLaunchSync();
      document.querySelectorAll('[data-controller="sync-box"]').forEach((root) => this.bindEvents(root));
    },

    // Desktop only: the launch sync settles after the page loads, so the sidebar must re-fetch (#2370).
    bindLaunchSync() {
      const api = window.electronAPI;
      if (this.launchSyncBound || !api || !api.onLaunchSyncSettled) return;
      this.launchSyncBound = true;
      api.onLaunchSyncSettled(() => {
        if (window.htmx) window.htmx.trigger(document.body, "fifore:balances-changed");
      });
    },

    // Idempotent: a re-rendered panel brings a new box without data-bound.
    bindEvents(root) {
      if (root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      // Capture phase: runs before htmx's handler on the button, so Electron wins.
      root.addEventListener(
        "click",
        (event) => {
          if (event.target.closest('[data-action="sync-now"]')) this.syncNow(event, root);
        },
        true,
      );
    },

    async syncNow(event, root) {
      const hasHxGet = root.querySelector('[data-action="sync-now"][hx-get]');

      // Desktop: open the Electron import window (#2341), even when the button has hx-get.
      if (window.electronAPI && window.electronAPI.openImportWindow) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (root.dataset.state === "running") return;
        this.closeMoreMenu(root);
        this.setState(root, "running");
        try {
          await window.electronAPI.openImportWindow();
          this.setState(root, "ready");
        } catch {
          this.setState(root, "failed");
        }
        return;
      }

      // Import-only button (no SimpleFIN banks) keeps its htmx navigation.
      if (hasHxGet) return;

      // Browser/server: one-click in-place sync via API (#2282).
      event.preventDefault();
      event.stopImmediatePropagation();
      if (root.dataset.state === "running") return;
      this.closeMoreMenu(root);
      this.setState(root, "running");
      try {
        const result = await window.fetchJson("/api/sync", { method: "POST" });
        this.showResult(root, result.data);
        this.setState(root, "done");
        setTimeout(() => {
          if (window.htmx) window.htmx.trigger(document.body, "fifore:balances-changed");
        }, RESULT_DISPLAY_MS);
      } catch {
        this.setState(root, "failed");
      }
    },

    showResult(root, data) {
      const text = root.querySelector('[data-testid="sync-result-text"]');
      if (!text) return;
      if (data.held) {
        text.textContent = "SimpleFIN paused \u2014 try again later";
        return;
      }
      const n = data.imported || 0;
      text.textContent = n === 0 ? "Up to date" : n + " transaction" + (n === 1 ? "" : "s") + " imported";
    },

    // The window opens over the app, so the phone's More menu must not stay open behind it.
    closeMoreMenu(root) {
      const nav = window.NavController;
      if (root.closest(".nav-more-menu") && nav && nav.isMoreOpen()) nav.closeAllMore();
    },

    setState(root, state) {
      root.dataset.state = state;
      root.querySelectorAll("[data-sync-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.syncPanel !== state;
      });
      const button = root.querySelector('[data-testid="sync-now"]');
      if (!button) return;
      // A wait the server rendered (next sync in Nh) stays disabled; only running borrows the flag.
      if (state === "running") {
        button.dataset.wasDisabled = String(button.disabled);
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
      } else {
        button.disabled = button.dataset.wasDisabled === "true";
        button.removeAttribute("aria-busy");
      }
    },
  };
  window.SyncBoxController = SyncBoxController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => SyncBoxController.init());
  } else {
    SyncBoxController.init();
  }
  document.addEventListener("htmx:afterSwap", () => SyncBoxController.init());
})();
