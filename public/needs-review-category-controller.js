/** Needs Review's No plan item yet, by category (#2557): open and close a category, show its hidden rows, set its budget */

// Days and Reconciliation re-run their script tags after an htmx swap; keep the first controller.
(function () {
  if (window.NeedsReviewCategoryController) {
    window.NeedsReviewCategoryController.init();
    return;
  }

  const BLOCK = '[data-testid="review-category"]';

  const NeedsReviewCategoryController = {
    documentEventsBound: false,
    month: null,
    // Categories the user closed or widened; a re-render of Needs review keeps them so.
    closed: new Set(),
    widened: new Set(),

    init() {
      this.bindDocumentEvents();
      const month = document.querySelector(".reconciliation-container")?.dataset.reconMonth ?? null;
      if (month !== this.month) {
        this.month = month;
        this.closed.clear();
        this.widened.clear();
      }
      document.querySelectorAll(BLOCK).forEach((block) => this.applyState(block));
    },

    bindDocumentEvents() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("click", (e) => this.handleClick(e));
    },

    handleClick(e) {
      const button = e.target instanceof Element ? e.target.closest(`${BLOCK} [data-action]`) : null;
      if (!button) return;
      switch (button.dataset.action) {
        case "toggle-review-category":
          this.toggle(button.closest(BLOCK));
          break;
        case "show-more-review-category":
          this.showMore(button.closest(BLOCK));
          break;
        case "review-set-budget":
          window.CategoryViewController?.openBudget(button);
          break;
        default:
          return;
      }
      e.preventDefault();
    },

    toggle(block) {
      const category = block.dataset.category;
      if (this.closed.has(category)) this.closed.delete(category);
      else this.closed.add(category);
      this.applyState(block);
      if (this.closed.has(category)) this.untickRows(block);
    },

    // A closed category's rows can't be seen, so Mark as Reviewed must not act on them (#2618).
    untickRows(block) {
      block.querySelectorAll(".transaction-checkbox:checked").forEach((cb) => {
        cb.checked = false;
      });
      window.updateBulkSelectionInfo?.();
    },

    showMore(block) {
      this.widened.add(block.dataset.category);
      const firstHidden = block.querySelector('[data-testid="txn-row"][hidden]');
      this.applyState(block);
      // The link is gone; the first row it revealed takes focus instead.
      firstHidden?.querySelector("input, button")?.focus();
    },

    applyState(block) {
      const category = block.dataset.category;
      const open = !this.closed.has(category);
      block.querySelector('[data-action="toggle-review-category"]')?.setAttribute("aria-expanded", String(open));
      const body = block.querySelector(".review-category-body");
      if (body) body.hidden = !open;
      if (!this.widened.has(category)) return;
      block.querySelectorAll('[data-testid="txn-row"][hidden]').forEach((row) => {
        row.hidden = false;
      });
      block.querySelector('[data-action="show-more-review-category"]')?.remove();
    },
  };

  window.NeedsReviewCategoryController = NeedsReviewCategoryController;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => NeedsReviewCategoryController.init());
  } else {
    NeedsReviewCategoryController.init();
  }
  document.addEventListener("htmx:afterSwap", () => NeedsReviewCategoryController.init());
})();
