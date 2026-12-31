// Add account (#1294): a disclosure offering SimpleFIN first, then manual add.
(function () {
  // HTMX re-runs this script each time a page that loads it is swapped in; keep one controller.
  if (window.AddAccountController) {
    window.AddAccountController.init();
    return;
  }

  const AddAccountController = {
    // Idempotent: a re-init after an HTMX swap binds only roots it hasn't seen.
    init() {
      document.querySelectorAll('[data-controller="add-account"]').forEach((root) => this.bind(root));
      if (this.documentBound) return;
      this.documentBound = true;
      document.addEventListener("click", (event) => this.closeOthers(event.target));
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") this.closeOpen();
      });
    },

    bind(root) {
      if (root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("click", (event) => {
        if (event.target.closest('[data-action="toggle-add-account"]')) {
          this.setOpen(root, !this.isOpen(root));
        } else if (event.target.closest(".add-account-choices a, .add-account-choices button")) {
          this.setOpen(root, false);
        }
      });
    },

    toggleOf(root) {
      return root.querySelector('[data-action="toggle-add-account"]');
    },

    isOpen(root) {
      return this.toggleOf(root).getAttribute("aria-expanded") === "true";
    },

    setOpen(root, open) {
      this.toggleOf(root).setAttribute("aria-expanded", String(open));
      root.querySelector(".add-account-panel").hidden = !open;
    },

    closeOthers(target) {
      document.querySelectorAll('[data-controller="add-account"]').forEach((root) => {
        if (!root.contains(target) && this.isOpen(root)) this.setOpen(root, false);
      });
    },

    // Escape closes the open panel and returns focus to its toggle.
    closeOpen() {
      document.querySelectorAll('[data-controller="add-account"]').forEach((root) => {
        if (!this.isOpen(root)) return;
        this.setOpen(root, false);
        this.toggleOf(root).focus();
      });
    },
  };

  window.AddAccountController = AddAccountController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => AddAccountController.init());
  } else {
    AddAccountController.init();
  }
  document.addEventListener("htmx:afterSwap", () => AddAccountController.init());
})();
