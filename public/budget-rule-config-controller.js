/** Budget Rule Config Controller: the account defaults; buckets are set on Categories (#2477) */
(function () {
  if (window.BudgetRuleConfigController) {
    window.BudgetRuleConfigController.init();
    return;
  }

  const BudgetRuleConfigController = {
    documentEventsBound: false,

    init() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      // Separate attribute so a change control never shadows a click action on an ancestor.
      document.addEventListener("change", (event) => {
        const control = event.target.closest("[data-change-action]");
        const handler = control && this.changeActions[control.dataset.changeAction];
        if (handler) handler.call(this, control, event);
      });
    },

    changeActions: {
      "update-account-default"(select) {
        this.updateAccountDefault(select.dataset.accountId, select.value).catch((err) =>
          console.error("Update account default failed:", err),
        );
      },
    },

    async updateAccountDefault(accountId, ruleCategoryId) {
      const response = await fetch(`/budget-rules/accounts/${accountId}/default-rule-category`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ruleCategoryId: ruleCategoryId || null }),
      });
      if (!response.ok) {
        const error = await response.json();
        alert("Error updating account default: " + (error.error || "Unknown error"));
      }
    },
  };

  // Legacy global for anything still calling the old inline name.
  window.BudgetRuleConfigController = BudgetRuleConfigController;
  window.updateAccountDefault = (id, value) =>
    BudgetRuleConfigController.updateAccountDefault(id, value);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => BudgetRuleConfigController.init());
  } else {
    BudgetRuleConfigController.init();
  }
  document.addEventListener("htmx:afterSwap", () => BudgetRuleConfigController.init());
})();
