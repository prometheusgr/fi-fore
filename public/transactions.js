/** Global JavaScript functions for the Transactions view */

// Global state management using namespace pattern to avoid redeclaration errors
window.TransactionState = window.TransactionState || {
  currentSortBy: "date",
  currentSortOrder: "DESC",
  currentViewMode: "flat"
};

/** Initialize transaction state for a page load */
function initTransactionState(page, sortBy, sortOrder, viewMode) {
  window.TransactionState.currentSortBy = sortBy;
  window.TransactionState.currentSortOrder = sortOrder;
  window.TransactionState.currentViewMode = viewMode;
}

/** Load a specific page of transactions */
function loadTransactionsPage(page) {
  window.applyFilters(page);
}

/** Confirm transaction deletion */
function confirmDeleteTransaction(id, description, date) {
  window.transactionToDelete = id;
  const descSpan = document.getElementById("delete-transaction-description");
  const dateSpan = document.getElementById("delete-transaction-date");
  const modal = document.getElementById("delete-modal");
  const errorDiv = document.getElementById("delete-error");

  if (descSpan) descSpan.textContent = description;
  if (dateSpan) dateSpan.textContent = date;
  if (modal) modal.style.display = "flex";
  if (errorDiv) errorDiv.style.display = "none";
}

function closeDeleteModal() {
  const modal = document.getElementById("delete-modal");
  if (modal) modal.style.display = "none";
  window.transactionToDelete = null;
}

async function executeDeleteTransaction() {
  if (!window.transactionToDelete) return;

  try {
    const response = await fetch(
      "/api/transactions/" + window.transactionToDelete,
      {
        method: "DELETE",
      },
    );

    const result = await response.json();

    if (result.success) {
      const row = document.querySelector(
        `#transactions-data [data-testid="txn-row"][data-transaction-id="${window.transactionToDelete}"]`,
      );
      if (row) {
        row.remove();
      }

      closeDeleteModal();

      setTimeout(() => {
        window.TransactionFiltersController.reload();
      }, 300);
    } else {
      const errorDiv = document.getElementById("delete-error");
      if (errorDiv) {
        errorDiv.textContent = result.message || "Failed to delete transaction";
        errorDiv.style.display = "block";
      }
    }
  } catch (error) {
    console.error("Error deleting transaction:", error);
    const errorDiv = document.getElementById("delete-error");
    if (errorDiv) {
      errorDiv.textContent = "Network error. Please try again.";
      errorDiv.style.display = "block";
    }
  }
}

if (typeof window.transactionToDelete === "undefined") {
  window.transactionToDelete = null;
}

// Legacy globals kept for the rows controller's window.confirmDeleteTransaction call.
window.closeDeleteModal = closeDeleteModal;

(function () {
  let bound = false;
  function bindDeleteModal() {
    const modal = document.getElementById("delete-modal");
    if (!modal || bound) return;
    bound = true;

    modal.addEventListener("click", function (event) {
      const action = event.target.closest("[data-action]");
      if (action) {
        switch (action.dataset.action) {
          case "delete-close":
            return closeDeleteModal();
          case "delete-confirm":
            return executeDeleteTransaction();
        }
      }
      if (event.target === modal) closeDeleteModal();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && modal.style.display === "flex") {
        closeDeleteModal();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", bindDeleteModal);
  document.addEventListener("htmx:afterSwap", bindDeleteModal);
})();
