/** Reconciliation controller: all client-side interactivity for the Days, */

// ============================================
// Reconciliation Controller Lifecycle
// ============================================

/** Centralized initialization and state restoration for reconciliation view */
// Loaded once by index.html; the guard keeps one controller if a stray re-run happens.
var ReconciliationController = window.ReconciliationController || {
  isInitialized: false,
  documentEventsBound: false,
  initCount: 0,
  saveNeedsReviewAnchor(target) {
    saveNeedsReviewAnchor(target);
  },

  /** Initialize or re-initialize the reconciliation view after any update */
  init() {
    this.initCount++;

    // Always restore state after initialization
    setTimeout(() => {
      restoreViewPosition();
    }, 50);

    updateBulkSelectionInfo();

    this.isInitialized = true;
  },

  // Binds once across script re-runs; on document since the script can run in <head> before <body> exists.
  bindDocumentEvents() {
    if (this.documentEventsBound) return;
    this.documentEventsBound = true;

    // Applying or undoing a rule moves rows; Needs Review answers, in place where the page has a Categories section.
    document.addEventListener("category-rules:rows-changed", function (e) {
      if (!document.querySelector(".needs-review-section")) return;
      e.detail.pending = (async () => {
        const inPlace = window.CategoryViewController
          ? await window.CategoryViewController.refreshInPlace()
          : null;
        return inPlace === null ? ReconciliationController.reloadView() : inPlace;
      })();
    });

    document.addEventListener("htmx:sendError", showReviewedUnreachable);
    document.addEventListener("click", handleRowAction);
    document.addEventListener("click", handleSelectionClick);
    document.addEventListener("keydown", handleSelectionKeydown);
    document.addEventListener("change", handleChangeAction);
    window.addEventListener("resize", updateBulkBarOffset);
    // Undo belongs to the reload that showed it; keep it out of the Back-button snapshot.
    document.addEventListener("htmx:beforeHistorySave", () => {
      document
        .querySelectorAll(
          '[data-testid="undo-notice"], [data-testid="match-moved-notice"]',
        )
        .forEach((el) => el.remove());
    });

    // index.html loads this in <head>; the else branch covers a late load.
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        this.init();
        initJumpToNav();
      });
    } else {
      this.init();
      initJumpToNav();
    }

    const reinitialize = function () {
      ReconciliationController.init();

      cleanupJumpToNav();
      // Re-initialize jump-to nav after a short delay to ensure DOM is ready
      setTimeout(initJumpToNav, 100);
    };
    document.addEventListener("htmx:afterSwap", function (evt) {
      if (evt.detail.target.id === "main") reinitialize();
    });
    // Back/Forward restores swap without afterSwap, and the page no longer re-runs this script.
    document.addEventListener("htmx:historyRestore", reinitialize);
  },

  /** Request a view reload/swap via HTMX or full page navigation */
  reloadView(urlOverride = null) {
    // A section that re-renders itself in place (category-view-controller.js) cancels this.
    const reload = new CustomEvent("reconciliation:reload", {
      cancelable: true,
      detail: {},
    });
    if (!urlOverride && !document.dispatchEvent(reload)) {
      // Wait for the in-place swap; true means fresh rows landed, as an htmx swap would.
      return Promise.resolve(reload.detail.pending).then(
        (swapped) => swapped === true,
        () => false,
      );
    }

    const currentUrl = urlOverride || getCurrentReconciliationUrl();

    // Save state before any navigation
    saveViewPosition();

    // Use HTMX if available, fallback to full page navigation
    const main = document.getElementById("main");
    if (typeof htmx === "undefined" || !htmx || !htmx.ajax || !main) {
      window.location.href = currentUrl;
      return Promise.resolve(false);
    }
    // htmx.ajax resolves on error responses and before a queued request is sent, so
    // settle on the request's own outcome; source: main tells it apart from nav swaps.
    return new Promise((resolve) => {
      const done = (swapped) => {
        main.removeEventListener("htmx:afterRequest", settle);
        main.removeEventListener("htmx:onLoadError", settle);
        resolve(swapped);
      };
      const settle = (e) => {
        if (e.detail.elt !== main) return;
        done(e.type === "htmx:afterRequest" && e.detail.successful === true);
      };
      main.addEventListener("htmx:afterRequest", settle);
      main.addEventListener("htmx:onLoadError", settle);
      htmx
        .ajax("GET", currentUrl, { source: main, target: main, swap: "innerHTML" })
        .catch(() => done(false));
    });
  },
};

// Needs Review lists its plan lines and transactions on the shared row (#2046).
const NEEDS_REVIEW_ROW = '[data-testid="txn-row"][data-surface="needs-review"]';

function anchorForecastRow(forecastId, occurrenceMonth) {
  const occurrence = occurrenceMonth
    ? '[data-occurrence-month="' + occurrenceMonth + '"]'
    : ":not([data-occurrence-month])";
  const checkbox = document.querySelector(
    '#needs-review-section .forecast-checkbox[data-forecast-id="' +
      forecastId +
      '"]' +
      occurrence,
  );
  saveNeedsReviewAnchor(checkbox ? checkbox.closest(NEEDS_REVIEW_ROW) : null);
}

/** All Needs Review rows in document order, used as scroll anchors */
function getNeedsReviewRows() {
  const section = document.getElementById("needs-review-section");
  if (!section) return [];
  return Array.from(
    section.querySelectorAll(NEEDS_REVIEW_ROW),
  );
}

function needsReviewRowKey(row) {
  if (!row) return null;
  const forecastCheckbox = row.querySelector(".forecast-checkbox");
  if (forecastCheckbox && forecastCheckbox.dataset.forecastId) {
    return "f:" + forecastCheckbox.dataset.forecastId;
  }
  const transactionCheckbox = row.querySelector(".transaction-checkbox");
  if (transactionCheckbox && transactionCheckbox.dataset.transactionId) {
    return "t:" + transactionCheckbox.dataset.transactionId;
  }
  return null;
}

function findNeedsReviewRow(key) {
  if (!key) return null;
  const parts = key.split(":");
  if (parts.length !== 2) return null;
  const selector =
    parts[0] === "f"
      ? '#needs-review-section .forecast-checkbox[data-forecast-id="' + parts[1] + '"]'
      : '#needs-review-section .transaction-checkbox[data-transaction-id="' + parts[1] + '"]';
  const checkbox = document.querySelector(selector);
  return checkbox ? checkbox.closest(NEEDS_REVIEW_ROW) : null;
}

/** The row of a matched pair that is nearest the viewport centre */
function nearestViewportRow(ids) {
  const rows = [];
  for (const id of ids) {
    if (!Number.isFinite(id)) continue;
    const checkbox = document.querySelector(
      '#needs-review-section .forecast-checkbox[data-forecast-id="' +
        id +
        '"], #needs-review-section .transaction-checkbox[data-transaction-id="' +
        id +
        '"]',
    );
    const row = checkbox ? checkbox.closest(NEEDS_REVIEW_ROW) : null;
    if (row) rows.push(row);
  }
  if (rows.length === 0) return null;
  const centre = window.innerHeight / 2;
  const distance = (row) => {
    const rect = row.getBoundingClientRect();
    return Math.abs(rect.top + rect.height / 2 - centre);
  };
  const visible = rows.filter((row) => {
    const rect = row.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight;
  });
  return (visible.length > 0 ? visible : rows).sort(
    (a, b) => distance(a) - distance(b),
  )[0];
}

/**
 * Anchor the viewport on a Needs Review row (its id plus its offset from the
 * top of the viewport) instead of a raw scroll offset. `target` may be a row,
 * an element inside a row, or an array of them; the anchor is the row that
 * follows the last acted-on row, falling back to the nearest surviving row.
 */
function saveNeedsReviewAnchor(target) {
  const rows = getNeedsReviewRows();
  let actedRows = [];
  if (Array.isArray(target)) {
    actedRows = target
      .map((el) => (el && typeof el.closest === "function" ? el.closest(NEEDS_REVIEW_ROW) : null))
      .filter(Boolean);
  } else if (target && typeof target.closest === "function") {
    const row = target.closest(NEEDS_REVIEW_ROW);
    if (row) actedRows = [row];
  }

  let maxIndex = -1;
  for (const row of actedRows) {
    const index = rows.indexOf(row);
    if (index > maxIndex) maxIndex = index;
  }

  let anchorRow = null;
  if (maxIndex >= 0) {
    if (maxIndex + 1 < rows.length) {
      anchorRow = rows[maxIndex + 1];
    } else {
      for (let i = maxIndex - 1; i >= 0; i -= 1) {
        if (!actedRows.includes(rows[i])) {
          anchorRow = rows[i];
          break;
        }
      }
    }
  }
  if (!anchorRow) {
    anchorRow =
      rows.find((row) => row.getBoundingClientRect().top >= 0) ||
      rows[0] ||
      null;
  }

  const key = needsReviewRowKey(anchorRow);
  if (key) {
    sessionStorage.setItem("reconAnchorRow", key);
    sessionStorage.setItem(
      "reconAnchorOffset",
      String(Math.round(anchorRow.getBoundingClientRect().top)),
    );
    sessionStorage.setItem("reconAnchorIndex", String(rows.indexOf(anchorRow)));
  } else {
    sessionStorage.removeItem("reconAnchorRow");
    sessionStorage.removeItem("reconAnchorOffset");
    sessionStorage.removeItem("reconAnchorIndex");
  }
}

/** Save scroll position and focused section to sessionStorage */
function saveViewPosition() {
  sessionStorage.setItem("reconScrollPosition", window.scrollY.toString());

  // Save whether the user was looking at Needs Review
  const needsReviewSection = document.querySelector(".needs-review-section");
  if (needsReviewSection) {
    const rect = needsReviewSection.getBoundingClientRect();
    const isInView = rect.top < window.innerHeight && rect.bottom > 0;
    sessionStorage.setItem(
      "reconFocusedSection",
      isInView ? "needs-review" : "elsewhere",
    );
  }

  // Keep a row anchor for the restore step when an action did not set one.
  if (!sessionStorage.getItem("reconAnchorRow")) {
    saveNeedsReviewAnchor(null);
  }
}

/** Restore scroll position and focused section from sessionStorage */
function restoreViewPosition() {
  const anchorKey = sessionStorage.getItem("reconAnchorRow");
  const anchorOffset = sessionStorage.getItem("reconAnchorOffset");
  const anchorIndex = sessionStorage.getItem("reconAnchorIndex");
  const savedScroll = sessionStorage.getItem("reconScrollPosition");
  const savedSection = sessionStorage.getItem("reconFocusedSection");

  let restored = false;
  if (anchorKey || anchorIndex !== null) {
    let row = findNeedsReviewRow(anchorKey);
    if (!row) {
      const rows = getNeedsReviewRows();
      if (rows.length > 0) {
        const index = Math.min(
          Math.max(0, parseInt(anchorIndex || "0", 10)),
          rows.length - 1,
        );
        row = rows[index];
      }
    }
    if (row) {
      const offset = anchorOffset ? parseInt(anchorOffset, 10) : 0;
      const target = row.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({ top: Math.max(0, target), behavior: "auto" });
      restored = true;
    }
  }

  if (!restored && savedSection === "needs-review") {
    const needsReviewSection = document.querySelector(".needs-review-section");
    if (needsReviewSection) {
      const target =
        needsReviewSection.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: Math.max(0, target), behavior: "auto" });
      restored = true;
    }
  }

  if (!restored && savedScroll) {
    window.scrollTo({ top: parseInt(savedScroll, 10), behavior: "auto" });
  }

  // Clean up
  sessionStorage.removeItem("reconScrollPosition");
  sessionStorage.removeItem("reconFocusedSection");
  sessionStorage.removeItem("reconAnchorRow");
  sessionStorage.removeItem("reconAnchorOffset");
  sessionStorage.removeItem("reconAnchorIndex");
}

/** Get current month from reconciliation container */
function getCurrentMonth() {
  const container = document.querySelector(".reconciliation-container");
  if (container) {
    return container.getAttribute("data-recon-month");
  }
  return window.LocalDate.currentMonth();
}

/** Get current reconciliation URL from data attributes */
function getCurrentReconciliationUrl() {
  // Check if we're in the Days view
  const isDaysView = document.querySelector(".days-view") !== null;

  const container = document.querySelector(".reconciliation-container");
  if (container) {
    const month = container.getAttribute("data-recon-month");
    const accountTypesQuery = container.getAttribute(
      "data-recon-account-types",
    );

    if (isDaysView) {
      // For days view, reload the /days page with month parameter and account types
      const params = new URLSearchParams();
      if (month) {
        params.set("month", month);
      }
      // accountTypesQuery format: "accountTypes=cash&accountTypes=credit"
      if (accountTypesQuery) {
        // Parse and re-add account types
        const typeValues = new URLSearchParams(accountTypesQuery);
        typeValues.forEach((value, key) => {
          if (key === "accountTypes") {
            params.append(key, value);
          }
        });
      }
      const tab = container.getAttribute("data-days-tab");
      if (tab) params.set("tab", tab);
      const query = params.toString() ? "?" + params.toString() : "";
      return "/days" + query;
    } else {
      // For reconciliation view, use the API endpoint
      const query = accountTypesQuery ? "?" + accountTypesQuery : "";
      return "/api/reconciliation/" + month + query;
    }
  }

  // A page outside reconciliation that offers Find Match (the Forecast page, #1297) names its own reload.
  const page = document.querySelector("#main [data-reload-url]");
  if (page) return page.dataset.reloadUrl;

  if (isDaysView) {
    return "/days";
  }
  return "/api/reconciliation";
}

/** Handle creating a match */
function createMatch(
  forecastId,
  transactionId,
  notes = "",
  updateForecastMonth = false,
  forecastMonth = null,
  updateAccountType = false,
  reloadView = true,
  onSuccess = null,
  anchorRow = null,
  occurrenceMonth = null,
  replaceExisting = false,
) {
  // Save state immediately before any async operations
  saveViewPosition();

  // Anchor the acted-on row, not the modal's pick, so the row after it keeps its place.
  const actedRow =
    anchorRow || nearestViewportRow([forecastId, transactionId]);
  saveNeedsReviewAnchor(actedRow);

  return fetchJson("/api/reconciliation/data/match", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      forecastItemId: forecastId,
      transactionId: transactionId,
      notes,
      updateForecastMonth,
      forecastMonth,
      updateAccountType,
      occurrenceMonth: occurrenceMonth || undefined,
      replaceExisting,
    }),
  })
    .then(async (result) => {
      const movedFrom = result && result.data && result.data.movedFrom;

      // A moved match changes two rows, so the inline fast path cannot stand in for a reload.
      if (movedFrom) {
        const swapped = await ReconciliationController.reloadView();
        if (swapped) {
          showMatchMovedNotice(movedFrom, transactionId);
        } else {
          showPageError(
            "Match moved, but the view didn't refresh. Reload the page to see it.",
          );
        }
        return true;
      }

      if (typeof onSuccess === "function") {
        try {
          onSuccess();
        } catch (err) {
          console.error("Inline success handler error:", err);
        }
      }

      if (!reloadView) {
        return true;
      }

      // Use centralized controller reload
      ReconciliationController.reloadView();
      return true;
    })
    .catch((err) => {
      console.error("Error creating match:", err);
      showPageError("Couldn't create match: " + err.message);
      return false;
    });
}

// The edit that moved the match is undone by matching the transaction back:
// the service then drops the newer match and the notice offers its own Undo.
async function undoMatchMove(
  forecastId,
  transactionId,
  matchNotes,
  forecastMonth,
  occurrenceMonth,
) {
  await createMatch(
    forecastId,
    transactionId,
    matchNotes || "",
    false,
    forecastMonth || null,
    false,
    true,
    null,
    null,
    occurrenceMonth || null,
  );
}

function showMatchMovedNotice(movedFrom, transactionId) {
  const section = document.getElementById("needs-review-section");
  if (!section) {
    showPageError(`Moved from ${movedFrom.title || movedFrom.notes || movedFrom.category}.`);
    return;
  }

  const notice = document.createElement("div");
  notice.className = "alert alert-info";
  notice.setAttribute("role", "status");
  notice.dataset.testid = "match-moved-notice";
  notice.append(`Moved from ${movedFrom.title || movedFrom.notes || movedFrom.category}. `);

  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "btn btn-secondary";
  undo.textContent = "Undo";
  undo.dataset.action = "undo-match-move";
  undo.dataset.forecastId = String(movedFrom.forecastItemId);
  undo.dataset.transactionId = String(transactionId);
  undo.dataset.matchNotes = movedFrom.matchNotes || "";
  undo.dataset.forecastMonth = movedFrom.forecastMonth || "";
  undo.dataset.occurrenceMonth = movedFrom.occurrenceMonth || "";
  notice.append(undo);

  section.querySelector(":scope > .section-header").after(notice);
  undo.focus();
}

// Row actions this controller owns; feature controllers bring their own maps (#1643).
var ROW_ACTIONS = {
  "show-delay-options": (data) => showDelayOptions(Number(data.forecastId), data.occurrenceMonth, data.month),
  "confirm-delay": (data) => confirmDelay(Number(data.forecastId), data.month, data.occurrenceMonth),
  "cancel-delay": (data) => cancelDelaySelection(Number(data.forecastId), data.occurrenceMonth),
  "show-cancel-options": (data) => showCancelOptions(Number(data.forecastId), data.frequency, data.occurrenceMonth),
  "confirm-cancel": (data) => confirmCancel(Number(data.forecastId), data.month, data.occurrenceMonth),
  "cancel-cancel": (data) => cancelCancelSelection(Number(data.forecastId), data.occurrenceMonth),
  "mark-as-transfer": (_data, button) => openTransferPicker(button),
  "save-transfer": (_data, button) => saveTransfer(button),
  "cancel-transfer": (_data, button) => closeTransferPicker(button),
  "unmark-transfer": (_data, button) => unmarkTransfer(button),
  "pair-transfer": (_data, button) => pairSuggestedTransfer(button, "pair"),
  "dismiss-transfer": (_data, button) => pairSuggestedTransfer(button, "dismiss"),
  "pair-all-transfers": (_data, button) => pairAllTransfers(button),
  "accept-suggested-matches": (data, button) => acceptSuggestedMatches(button, data.month),
  "update-plan": (data) => openPlanUpdate(Number(data.forecastId), Number(data.amount), data.month),
  "edit-forecast-category": (_data, button) => openForecastCategoryPicker(button),
  "save-forecast-category": (_data, button) => saveForecastCategory(button),
  "cancel-forecast-category": (_data, button) => closeForecastCategoryPicker(button),
  "select-all-forecasts": () => toggleSelectAllForecasts(true),
  "select-all-transactions": () => toggleSelectAllTransactions(true),
  "clear-review-selection": () => clearNeedsReviewSelections(),
  "edit-category-notes": (data) => editCategoryNotes(data.notesId, data.category, data.month),
  "save-category-notes": (data) => saveCategoryNotes(data.notesId, data.category, data.month),
  "cancel-category-notes": (data) => cancelEditCategoryNotes(data.notesId),
  "create-forecast": (data) => window.createForecastFromTransaction(JSON.parse(data.transaction)),
  "remove-match": (data) => removeMatch(Number(data.matchId)),
  "undo-match-move": (data) => undoMatchMove(
    Number(data.forecastId),
    Number(data.transactionId),
    data.matchNotes,
    data.forecastMonth,
    data.occurrenceMonth,
  ),
  "mark-reviewed": (data) => markSelectedAsReviewed(data.month),
  "mark-row-reviewed": (data) => markRowReviewed(data),
  "unmark-reviewed": (data) => unmarkReviewed(
    data.forecastId ? [forecastOccurrence(data, data.month)] : [],
    data.transactionId ? [Number(data.transactionId)] : [],
    data.month,
    () => landOnReturnedRow(data),
    undefined,
    data.forecastId ? "f:" + data.forecastId : "t:" + data.transactionId,
  ),
};

function handleRowAction(e) {
  // Containers like forms also carry data-action; only these elements act on click.
  const button =
    e.target.closest &&
    e.target.closest('button[data-action], [data-action="edit-category-notes"]');
  if (!button) return;
  const data = button.dataset;

  const run = ROW_ACTIONS[data.action] || window.MatchDialogController?.actions[data.action];
  if (!run) return;
  run(data, button);
  e.preventDefault();
}

/** Delegated change events: Needs Review checkboxes, account type filter. */
function handleChangeAction(e) {
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (target.matches(".forecast-checkbox, .transaction-checkbox")) {
    setSelectionAnchor(target);
    updateBulkSelectionInfo();
  } else {
    const form = target.closest('form[data-action="filter-account-types"]');
    if (form) reloadForAccountTypes(form);
  }
}

function reloadForAccountTypes(form) {
  const params = new URLSearchParams();
  const isDaysView = window.location.pathname.startsWith("/days");
  if (isDaysView) {
    params.set("month", new URLSearchParams(window.location.search).get("month") || form.dataset.month);
    const tab = document.querySelector(".reconciliation-container")?.dataset.daysTab;
    if (tab) params.set("tab", tab);
  }
  form.querySelectorAll('input[name="accountTypes"]:checked').forEach((cb) => {
    params.append("accountTypes", cb.value);
  });
  const query = params.toString() ? "?" + params.toString() : "";
  const url = (isDaysView ? "/days" : "/api/reconciliation/" + encodeURIComponent(form.dataset.month)) + query;
  if (typeof htmx !== "undefined" && htmx && htmx.ajax) {
    htmx.ajax("GET", url, { target: "#main" });
  } else {
    window.location.href = url;
  }
}

/** Handle removing a match */
function removeMatch(matchId) {
  if (!confirm("Remove this match?")) return;

  // Save state immediately before any async operations
  saveViewPosition();
  saveNeedsReviewAnchor(null);

  return fetchJson("/api/reconciliation/data/match/" + matchId, {
    method: "DELETE",
  })
    .then(() => ReconciliationController.reloadView())
    .catch((err) => showPageError("Couldn't remove match: " + err.message));
}

/** Edit category notes */
function editCategoryNotes(categoryId, category, month) {
  const displayDiv = document.getElementById("notes-display-" + categoryId);
  const editDiv = document.getElementById("notes-edit-" + categoryId);

  if (displayDiv && editDiv) {
    displayDiv.style.display = "none";
    editDiv.style.display = "flex";

    const textarea = document.getElementById("notes-textarea-" + categoryId);
    if (textarea) {
      textarea.focus();
    }
  }
}

/** Cancel editing category notes */
function cancelEditCategoryNotes(categoryId) {
  const displayDiv = document.getElementById("notes-display-" + categoryId);
  const editDiv = document.getElementById("notes-edit-" + categoryId);

  if (displayDiv && editDiv) {
    displayDiv.style.display = "flex";
    editDiv.style.display = "none";

    // Reset textarea to original value
    const textarea = document.getElementById("notes-textarea-" + categoryId);
    const originalNotes = textarea?.getAttribute("data-original-notes") || "";
    if (textarea) {
      textarea.value = originalNotes;
    }
  }
}

/** Save category notes */
async function saveCategoryNotes(categoryId, category, month) {
  const textarea = document.getElementById("notes-textarea-" + categoryId);
  if (!textarea) return;

  const notes = textarea.value;
  const displayDiv = document.getElementById("notes-display-" + categoryId);
  const editDiv = document.getElementById("notes-edit-" + categoryId);
  clearInlineError(editDiv);

  try {
    await fetchJson("/api/reconciliation/data/" + month + "/category-notes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: category, notes: notes }),
    });
  } catch (error) {
    console.error("Error saving notes:", error);
    showInlineError(editDiv, "Couldn't save notes: " + error.message);
    return;
  }

  // Update the display element itself
  if (displayDiv) {
    displayDiv.textContent = notes || "Click to add notes...";
    displayDiv.classList.remove("has-notes", "empty");
    displayDiv.classList.add(notes ? "has-notes" : "empty");
  }

  if (displayDiv && editDiv) {
    displayDiv.style.display = "flex";
    editDiv.style.display = "none";
  }

  // Update the original notes data attribute
  textarea.setAttribute("data-original-notes", notes);
}

// ============================================
// Forecast Delay Functions
// ============================================

// Ids of a delayed-in row's controls carry its occurrence; the month's own row keeps the bare id (#1006).
function forecastRowKey(forecastId, occurrenceMonth) {
  return occurrenceMonth ? forecastId + "-" + occurrenceMonth : String(forecastId);
}

// Built on first use, not rendered per row, so a big Needs Review list stays small (#592).
function buildDelayDiv(forecastId, month, occurrenceMonth, key) {
  const delayDiv = document.createElement("div");
  delayDiv.id = "delay-edit-f-" + key;
  delayDiv.className = "delay-edit";
  delayDiv.style.display = "none";
  delayDiv.innerHTML = `
    <div class="delay-form">
      <label>Delay to:</label>
      <input type="month" class="delay-month-input">
      <label>Reason:</label>
      <input type="text" class="delay-reason-input" placeholder="Why is this delayed?">
      <div class="delay-actions">
        <button type="button" class="btn btn-primary btn-confirm-delay"
                data-action="confirm-delay">✓ Delay</button>
        <button type="button" class="btn btn-secondary btn-cancel-delay"
                data-action="cancel-delay">✗ Cancel</button>
      </div>
    </div>
  `;
  const next = window.LocalDate.addMonths(month, 1);
  const monthInput = delayDiv.querySelector(".delay-month-input");
  monthInput.id = "delay-month-" + key;
  monthInput.min = next;
  monthInput.value = next;
  delayDiv.querySelector(".delay-reason-input").id = "delay-reason-" + key;
  delayDiv.querySelectorAll("button[data-action]").forEach((button) => {
    button.dataset.forecastId = forecastId;
    if (occurrenceMonth) button.dataset.occurrenceMonth = occurrenceMonth;
  });
  delayDiv.querySelector('[data-action="confirm-delay"]').dataset.month = month;
  return delayDiv;
}

/** Show delay options for a forecast */
function showDelayOptions(forecastId, occurrenceMonth, month) {
  const key = forecastRowKey(forecastId, occurrenceMonth);
  // Anchor before the inline form grows the row and shifts the list (#489).
  anchorForecastRow(forecastId, occurrenceMonth);

  // Hide the display div and show the delay edit div
  const displayDiv = document.getElementById("match-display-f-" + key);
  let delayDiv = document.getElementById("delay-edit-f-" + key);
  if (!delayDiv && displayDiv && month) {
    delayDiv = buildDelayDiv(forecastId, month, occurrenceMonth, key);
    displayDiv.parentElement.parentElement.appendChild(delayDiv);
  }
  const matchDiv = document.getElementById("match-edit-f-" + key);

  if (displayDiv) displayDiv.style.display = "none";
  if (matchDiv) matchDiv.style.display = "none";
  if (delayDiv) delayDiv.style.display = "block";

  // Focus the month input
  const monthInput = document.getElementById("delay-month-" + key);
  if (monthInput) {
    setTimeout(() => monthInput.focus(), 100);
  }

  return false;
}

// The menu item that opened a form hid with its row actions; its Other button takes focus back (#2356).
function focusOtherMenu(displayDiv) {
  displayDiv?.querySelector('[data-action="row-menu-toggle"]')?.focus();
}

/** Cancel delay selection */
function cancelDelaySelection(forecastId, occurrenceMonth) {
  const key = forecastRowKey(forecastId, occurrenceMonth);
  const displayDiv = document.getElementById("match-display-f-" + key);
  const delayDiv = document.getElementById("delay-edit-f-" + key);

  if (displayDiv) displayDiv.style.display = "flex";
  if (delayDiv) delayDiv.style.display = "none";
  focusOtherMenu(displayDiv);

  // Clear the reason input
  const reasonInput = document.getElementById("delay-reason-" + key);
  if (reasonInput) reasonInput.value = "";

  return false;
}

/** Confirm and execute the delay */
async function confirmDelay(forecastId, fromMonth, occurrenceMonth) {
  const key = forecastRowKey(forecastId, occurrenceMonth);
  const monthInput = document.getElementById("delay-month-" + key);
  const reasonInput = document.getElementById("delay-reason-" + key);
  const delayDiv = document.getElementById("delay-edit-f-" + key);
  clearInlineError(delayDiv);

  if (!monthInput || !monthInput.value) {
    showInlineError(delayDiv, "Select a target month.");
    return false;
  }

  const toMonth = monthInput.value;
  const reason = reasonInput ? reasonInput.value : "";

  // Validate that toMonth is after fromMonth
  if (toMonth <= fromMonth) {
    showInlineError(delayDiv, "Target month must be after " + fromMonth + ".");
    return false;
  }

  // showDelayOptions already anchored the row before the form expanded.
  const hadAnchor = Boolean(sessionStorage.getItem("reconAnchorRow"));
  saveViewPosition();
  if (!hadAnchor) anchorForecastRow(forecastId, occurrenceMonth);

  try {
    await fetchJson("/api/forecast/items/" + forecastId + "/delay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromMonth: fromMonth,
        toMonth: toMonth,
        reason: reason,
        occurrenceMonth: occurrenceMonth,
      }),
    });
    ReconciliationController.reloadView();
  } catch (error) {
    console.error("Error delaying forecast:", error);
    showInlineError(delayDiv, "Couldn't delay plan item: " + error.message);
  }

  return false;
}

// ============================================
// Forecast Cancellation Functions
// ============================================

/** Show cancel options for a forecast */
function showCancelOptions(forecastId, frequency, occurrenceMonth) {
  const key = forecastRowKey(forecastId, occurrenceMonth);
  anchorForecastRow(forecastId, occurrenceMonth);

  // Hide the display div and show the cancel edit div
  const displayDiv = document.getElementById("match-display-f-" + key);
  const delayDiv = document.getElementById("delay-edit-f-" + key);
  const matchDiv = document.getElementById("match-edit-f-" + key);
  let cancelDiv = document.getElementById("cancel-edit-f-" + key);

  // Create the cancel div if it doesn't exist
  if (!cancelDiv) {
    cancelDiv = document.createElement("div");
    cancelDiv.id = "cancel-edit-f-" + key;
    cancelDiv.className = "cancel-edit";
    cancelDiv.style.display = "none";

    const currentMonth = getCurrentMonth();
    // A delayed-in occurrence is cancelled alone; ending the forecast stays on its own row.
    const singleScope = frequency === "once" || Boolean(occurrenceMonth);

    cancelDiv.innerHTML = `
      <div class="cancel-form">
        <label>Cancel this forecast:</label>
        <div class="cancel-scope-options">
          <label>
            <input type="radio" value="this-month" checked>
            ${occurrenceMonth ? "This one only" : "This month only"}
          </label>
          ${
            !singleScope
              ? `
          <label>
            <input type="radio" value="all-future">
            All future months
          </label>
          `
              : ""
          }
        </div>
        <label>Reason (optional):</label>
        <input type="text"
               class="cancel-reason-input"
               placeholder="Why are you cancelling this plan item?">
        <div class="cancel-actions">
          <button type="button"
                  class="btn btn-confirm-cancel"
                  data-action="confirm-cancel"
                  data-forecast-id="${forecastId}">
            Confirm Cancel
          </button>
          <button type="button"
                  class="btn btn-secondary btn-cancel-cancel"
                  data-action="cancel-cancel"
                  data-forecast-id="${forecastId}">
            Cancel
          </button>
        </div>
      </div>
    `;
    // Set as a property, not interpolated, so the month never reaches HTML unescaped.
    cancelDiv.querySelector('[data-action="confirm-cancel"]').dataset.month = currentMonth;
    cancelDiv.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.name = "cancel-scope-" + key;
    });
    cancelDiv.querySelector(".cancel-reason-input").id = "cancel-reason-" + key;
    if (occurrenceMonth) {
      cancelDiv.querySelectorAll("button[data-action]").forEach((button) => {
        button.dataset.occurrenceMonth = occurrenceMonth;
      });
    }

    // The delay and match divs are siblings of the container, so insert into its td.
    const parentTd = displayDiv.parentElement.parentElement;
    if (delayDiv) {
      parentTd.insertBefore(cancelDiv, delayDiv.nextSibling);
    } else if (matchDiv) {
      parentTd.insertBefore(cancelDiv, matchDiv.nextSibling);
    } else {
      parentTd.appendChild(cancelDiv);
    }
  }

  if (displayDiv) displayDiv.style.display = "none";
  if (matchDiv) matchDiv.style.display = "none";
  if (delayDiv) delayDiv.style.display = "none";
  cancelDiv.style.display = "block";

  // Focus the reason input
  const reasonInput = document.getElementById("cancel-reason-" + key);
  if (reasonInput) {
    setTimeout(() => reasonInput.focus(), 100);
  }

  return false;
}

/** Cancel the cancel selection */
function cancelCancelSelection(forecastId, occurrenceMonth) {
  const key = forecastRowKey(forecastId, occurrenceMonth);
  const displayDiv = document.getElementById("match-display-f-" + key);
  const cancelDiv = document.getElementById("cancel-edit-f-" + key);

  if (displayDiv) displayDiv.style.display = "flex";
  if (cancelDiv) cancelDiv.style.display = "none";
  focusOtherMenu(displayDiv);

  // Clear the reason input
  const reasonInput = document.getElementById("cancel-reason-" + key);
  if (reasonInput) reasonInput.value = "";

  // Reset radio buttons
  const thisMonthRadio = document.querySelector(
    `input[name="cancel-scope-${key}"][value="this-month"]`,
  );
  if (thisMonthRadio) thisMonthRadio.checked = true;

  return false;
}

/** Confirm and execute the cancellation */
async function confirmCancel(forecastId, month, occurrenceMonth) {
  const key = forecastRowKey(forecastId, occurrenceMonth);
  const reasonInput = document.getElementById("cancel-reason-" + key);
  const scopeRadio = document.querySelector(
    `input[name="cancel-scope-${key}"]:checked`,
  );
  const cancelDiv = document.getElementById("cancel-edit-f-" + key);
  clearInlineError(cancelDiv);

  if (!scopeRadio) {
    showInlineError(cancelDiv, "Select what to cancel.");
    return false;
  }

  const isPermanent = scopeRadio.value === "all-future";
  const reason = reasonInput ? reasonInput.value : "";

  // Confirm the action
  const confirmMessage = isPermanent
    ? "Are you sure you want to cancel this plan item for all future months?"
    : occurrenceMonth
      ? "Are you sure you want to cancel this delayed plan item only? This month's own stays planned."
      : "Are you sure you want to cancel this plan item for this month only?";

  if (!confirm(confirmMessage)) {
    return false;
  }

  // Save state before the operation; showCancelOptions already anchored the row.
  const hadAnchor = Boolean(sessionStorage.getItem("reconAnchorRow"));
  saveViewPosition();
  if (!hadAnchor) anchorForecastRow(forecastId, occurrenceMonth);

  try {
    await fetchJson("/api/forecast/items/" + forecastId + "/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        month: month,
        isPermanent: isPermanent,
        reason: reason,
        occurrenceMonth: occurrenceMonth,
      }),
    });
    ReconciliationController.reloadView();
  } catch (error) {
    console.error("Error cancelling forecast:", error);
    showInlineError(cancelDiv, "Couldn't cancel plan item: " + error.message);
  }

  return false;
}

// ============================================
// Categories section: change a plan line's category
// ============================================

const CATEGORY_LIST_URL = "/api/categories/list";
// Fetched when a picker opens, reused for the rest of the page.
let _categoryList = null;

async function loadCategoryList() {
  if (_categoryList) return _categoryList;
  const result = await fetchJson(CATEGORY_LIST_URL);
  _categoryList = Array.isArray(result.data) ? result.data : [];
  return _categoryList;
}

// Labelled by path and indented with no-break spaces, so parent and child read apart in the select.
function categoryOptions(categories) {
  const byParent = new Map();
  const seen = new Set();
  categories.forEach((category) => {
    const parentId = category.parent_id === null ? null : Number(category.parent_id);
    if (!byParent.has(parentId)) byParent.set(parentId, []);
    byParent.get(parentId).push(category);
  });

  const options = [];
  const walk = (parentId, names) => {
    (byParent.get(parentId) || []).forEach((category) => {
      if (seen.has(category.id)) return;
      seen.add(category.id);
      const path = [...names, category.name];
      options.push({
        id: category.id,
        name: category.name,
        label: "\u00a0\u00a0".repeat(names.length) + path.join(" / "),
        path: path.join(" > "),
        unused: category.charges === 0,
      });
      walk(category.id, path);
    });
  };
  walk(null, []);
  // A category whose parent is gone still belongs in the list.
  categories.forEach((category) => {
    if (seen.has(category.id)) return;
    options.push({ id: category.id, name: category.name, label: category.name });
  });
  return options;
}

/** Every category, indented; the row's current one stays selected. */
function fillCategoryOptions(select, categories, current) {
  select.replaceChildren();
  const options = categoryOptions(categories);
  const names = new Set(options.map((option) => option.name));
  if (current && !names.has(current)) {
    select.add(new Option(current, current));
  }
  options.forEach((option) => {
    const element = new Option(option.label, option.name);
    if (option.path) element.dataset.path = option.path;
    if (option.unused) element.className = "category-unused";
    select.add(element);
  });
  if (current) select.value = current;
}

function categoryPickerButton(className, action, testid, label, text) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.action = action;
  button.dataset.testid = testid;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.textContent = text;
  return button;
}

const ACCOUNT_LIST_URL = "/api/transfers/accounts";

async function loadAccountList() {
  const result = await fetchJson(ACCOUNT_LIST_URL);
  return result.data && Array.isArray(result.data.accounts) ? result.data.accounts : [];
}

function transferPickerButton(className, action, testid, label, text) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.action = action;
  button.dataset.testid = testid;
  button.setAttribute("aria-label", label);
  button.textContent = text;
  return button;
}

function showTransferError(picker, message) {
  picker.querySelector('[data-testid="transfer-error"]')?.remove();
  const alert = document.createElement("div");
  alert.className = "alert alert-error";
  alert.setAttribute("role", "alert");
  alert.dataset.testid = "transfer-error";
  alert.textContent = message;
  picker.append(alert);
}

/** The one question: which other account; from Other it opens after the menu, a row button hides while it is open */
async function openTransferPicker(button) {
  const anchor = button.closest(".row-menu") || button;
  const host = anchor.parentElement;
  if (!host || host.querySelector(".transfer-picker")) return;

  const picker = document.createElement("div");
  picker.className = "transfer-picker";
  picker.dataset.transactionId = button.dataset.transactionId;

  const select = document.createElement("select");
  select.className = "transfer-account-select";
  select.dataset.testid = "transfer-account-select";
  select.setAttribute("aria-label", "Other account");
  select.disabled = true;

  const actions = document.createElement("div");
  actions.className = "transfer-picker-actions";
  actions.append(
    transferPickerButton("btn btn-primary btn-sm", "save-transfer", "transfer-save", "Mark as transfer", "Mark"),
    transferPickerButton("btn btn-secondary btn-sm", "cancel-transfer", "transfer-cancel", "Cancel", "Cancel"),
  );
  picker.append(select, actions);
  if (anchor === button) button.hidden = true;
  anchor.after(picker);

  try {
    const own = (button.dataset.account || "").trim().toLowerCase();
    const others = (await loadAccountList()).filter(
      (account) => String(account.name).trim().toLowerCase() !== own,
    );
    select.replaceChildren(
      new Option("Other account…", ""),
      ...others.map((account) => new Option(account.name, String(account.id))),
    );
    if (others.length === 0) {
      showTransferError(picker, "Add a second account to mark a transfer.");
    }
  } catch (error) {
    console.error("Error loading accounts:", error);
    showTransferError(picker, "Couldn't load accounts: " + error.message);
  } finally {
    select.disabled = false;
    select.focus();
  }
}

function closeTransferPicker(button) {
  const picker = button.closest(".transfer-picker");
  if (!picker) return;
  const original = picker.parentElement.querySelector('[data-action="mark-as-transfer"]');
  picker.remove();
  if (!original) return;
  original.hidden = false;
  const menuToggle = original.closest(".row-menu")?.querySelector('[data-action="row-menu-toggle"]');
  (menuToggle || original).focus();
}

async function postTransfer(path, body) {
  return fetchJson("/api/transfers/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function saveTransfer(button) {
  const picker = button.closest(".transfer-picker");
  if (!picker) return;
  const select = picker.querySelector(".transfer-account-select");
  if (!select.value) {
    showTransferError(picker, "Pick the other account.");
    return;
  }

  saveViewPosition();
  button.disabled = true;
  try {
    await postTransfer("mark", {
      transaction_id: Number(picker.dataset.transactionId),
      other_account_id: Number(select.value),
    });
  } catch (error) {
    console.error("Error marking transfer:", error);
    showTransferError(picker, "Couldn't mark this as a transfer: " + error.message);
    button.disabled = false;
    return;
  }
  if (!(await ReconciliationController.reloadView())) {
    showTransferError(picker, "Marked, but the view didn't refresh. Reload the page to see it.");
  }
}

async function unmarkTransfer(button) {
  const row = button.closest("tr, .txn-row");
  button.disabled = true;
  saveViewPosition();
  try {
    await postTransfer("unmark", { transaction_id: Number(button.dataset.transactionId) });
  } catch (error) {
    console.error("Error unmarking transfer:", error);
    button.disabled = false;
    if (row) {
      row.querySelector('[data-testid="transfer-unmark-error"]')?.remove();
      const alert = document.createElement("div");
      alert.className = "alert alert-error";
      alert.setAttribute("role", "alert");
      alert.dataset.testid = "transfer-unmark-error";
      alert.textContent = "Couldn't unmark this transfer: " + error.message;
      (button.closest(".row-menu") || button).after(alert);
    }
    return;
  }
  await ReconciliationController.reloadView();
}

function showSuggestionError(host, message) {
  host.querySelector('[data-testid="transfer-suggestion-error"]')?.remove();
  const alert = document.createElement("div");
  alert.className = "alert alert-error";
  alert.setAttribute("role", "alert");
  alert.dataset.testid = "transfer-suggestion-error";
  alert.textContent = message;
  host.append(alert);
}

async function postSuggestionAction(button, path, body, failure) {
  const host = button.closest('[data-testid="txn-row"], [data-testid="review-group-transfer"]');
  host?.querySelectorAll("button").forEach((b) => (b.disabled = true));
  saveViewPosition();
  try {
    await postTransfer(path, body);
  } catch (error) {
    console.error("Error updating transfer suggestion:", error);
    host?.querySelectorAll("button").forEach((b) => (b.disabled = false));
    if (host) showSuggestionError(host, failure + error.message);
    return;
  }
  await ReconciliationController.reloadView();
}

/** Off its plan amount: the Update plan dialog, leading with the charge from its month, nothing saved until Save */
async function openPlanUpdate(forecastId, amount, month) {
  clearNeedsReviewError();
  try {
    const result = await fetchJson("/api/forecast/items/" + encodeURIComponent(forecastId));
    const item = result.data.item;
    window.ForecastFormController.openUpdate(item, {
      label: item.title || item.notes || item.category,
      from: month,
      charge: amount,
      onUpdated: (change, words) => planUpdated(change, words),
    });
  } catch (error) {
    console.error("Error loading the plan item:", error);
    showNeedsReviewError("Couldn't open the plan item: " + error.message);
  }
}

async function planUpdated(change, { id, label, amount, month }) {
  await ReconciliationController.reloadView();
  const header = document.querySelector("#needs-review-section > .section-header");
  if (!header) return;
  window.UndoNotice.show({
    anchor: header,
    message: `${label} is ${window.FormatMoney.format(amount)} from ${window.LocalDate.monthLabel(month)}.`,
    onUndo: () => undoPlanUpdate(id, change),
    focus: true,
  });
}

async function undoPlanUpdate(id, change) {
  clearNeedsReviewError();
  try {
    await fetchJson(`/api/forecast/items/${encodeURIComponent(id)}/change-from/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    });
    await ReconciliationController.reloadView();
  } catch (error) {
    console.error("Error undoing the plan update:", error);
    showNeedsReviewError("Couldn't undo the plan update: " + error.message);
  }
}

function pairSuggestedTransfer(button, path) {
  const failure = path === "pair" ? "Couldn't pair these: " : "Couldn't dismiss this suggestion: ";
  return postSuggestionAction(
    button,
    path,
    {
      first_transaction_id: Number(button.dataset.firstId),
      second_transaction_id: Number(button.dataset.secondId),
    },
    failure,
  );
}

function pairAllTransfers(button) {
  return postSuggestionAction(button, "pair-all", {}, "Couldn't pair these: ");
}

// Days, Categories section: change a forecast's category from its line (#1353).
function forecastScopeField(forecastId) {
  const fieldset = document.createElement("fieldset");
  fieldset.className = "forecast-category-scope";
  const legend = document.createElement("legend");
  legend.textContent = "Change category for";
  fieldset.append(legend);
  [
    ["series", "Whole series (this and every other month)"],
    ["occurrence", "This month only"],
  ].forEach(([value, text], index) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = `forecast-category-scope-${forecastId}`;
    input.value = value;
    input.checked = index === 0;
    label.append(input, ` ${text}`);
    fieldset.append(label);
  });
  return fieldset;
}

function buildForecastCategoryPicker(button) {
  const { forecastId, month, recurring } = button.dataset;
  const picker = document.createElement("div");
  picker.className = "forecast-category-picker";
  picker.dataset.testid = "forecast-category-picker";
  picker.dataset.forecastId = forecastId;
  picker.dataset.month = month;

  const select = document.createElement("select");
  select.className = "transaction-category-select";
  select.dataset.testid = "forecast-category-select";
  select.dataset.searchable = "list";
  select.setAttribute("aria-label", "Category");

  const actions = document.createElement("div");
  actions.className = "transaction-category-actions";
  actions.append(
    categoryPickerButton("btn btn-primary btn-sm", "save-forecast-category", "forecast-category-save", "Save category", "✓"),
    categoryPickerButton("btn btn-secondary btn-sm", "cancel-forecast-category", "forecast-category-cancel", "Cancel", "✕"),
  );

  picker.append(select);
  if (recurring === "true") picker.append(forecastScopeField(forecastId));
  picker.append(actions);
  return picker;
}

function showForecastCategoryError(picker, message) {
  clearForecastCategoryError(picker);
  const alert = document.createElement("div");
  alert.className = "alert alert-error";
  alert.setAttribute("role", "alert");
  alert.dataset.testid = "forecast-category-error";
  alert.textContent = message;
  picker.append(alert);
}

function clearForecastCategoryError(picker) {
  picker.querySelector('[data-testid="forecast-category-error"]')?.remove();
}

async function openForecastCategoryPicker(button) {
  const line = button.closest(".category-item");
  if (!line) return;
  const open = line.querySelector(".forecast-category-picker");
  if (open) {
    open.querySelector(".transaction-category-select").focus();
    return;
  }
  const picker = buildForecastCategoryPicker(button);
  line.append(picker);
  window.SelectSearchController?.init();
  const select = picker.querySelector(".transaction-category-select");
  select.disabled = true;
  try {
    const categories = await loadCategoryList();
    fillCategoryOptions(select, categories, button.dataset.category || "");
  } catch (error) {
    console.error("Error loading categories:", error);
    showForecastCategoryError(picker, "Couldn't load categories: " + error.message);
  } finally {
    select.disabled = false;
    (picker.querySelector(".select-search") ?? select).focus();
  }
}

function forecastCategoryButton(forecastId) {
  return document.querySelector(
    `.forecast-category-button[data-forecast-id="${CSS.escape(String(forecastId))}"]`,
  );
}

function closeForecastCategoryPicker(button) {
  const picker = button.closest(".forecast-category-picker");
  if (!picker) return;
  const original = forecastCategoryButton(picker.dataset.forecastId);
  picker.remove();
  if (original) original.focus();
}

async function saveForecastCategory(button) {
  const picker = button.closest(".forecast-category-picker");
  if (!picker) return;
  const category = picker.querySelector(".transaction-category-select").value;
  if (!category) {
    showForecastCategoryError(picker, "Pick a category.");
    return;
  }
  const scope = picker.querySelector('input[type="radio"]:checked')?.value ?? "series";

  clearForecastCategoryError(picker);
  button.disabled = true;
  let savedId;
  try {
    const result = await fetchJson(`/api/forecast/items/${picker.dataset.forecastId}/category`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, scope, month: picker.dataset.month }),
    });
    savedId = result.data.item.id;
  } catch (error) {
    console.error("Error changing forecast category:", error);
    showForecastCategoryError(picker, "Couldn't change category: " + error.message);
    button.disabled = false;
    return;
  }

  const refreshed = await window.CategoryViewController.refreshInPlace();
  if (!refreshed) {
    if (picker.isConnected) {
      showForecastCategoryError(picker, "Category saved, but the view didn't refresh. Reload the page to see it.");
    }
    return;
  }
  const moved = forecastCategoryButton(savedId);
  if (!moved) return;
  window.CategoryViewController.reveal(moved);
  moved.focus({ preventScroll: true });
}

// ============================================
// Bulk Reconciliation Functions
// ============================================

// The row a range selection grows from; kept by id so an HTMX swap can re-find it.
let selectionAnchor = null;

function setSelectionAnchor(checkbox) {
  if (!checkbox) {
    selectionAnchor = null;
    return;
  }
  selectionAnchor = checkbox.classList.contains("forecast-checkbox")
    ? { kind: "forecast", id: checkbox.dataset.forecastId }
    : { kind: "transaction", id: checkbox.dataset.transactionId };
}

function getSelectionAnchor() {
  if (!selectionAnchor) return null;
  const selector =
    selectionAnchor.kind === "forecast"
      ? `.forecast-checkbox[data-forecast-id="${selectionAnchor.id}"]`
      : `.transaction-checkbox[data-transaction-id="${selectionAnchor.id}"]`;
  return document.querySelector(selector);
}

/** Every checkbox of the same kind, in the order the user sees them. */
function selectionCheckboxes(checkbox) {
  const selector = checkbox.classList.contains("forecast-checkbox")
    ? ".forecast-checkbox"
    : ".transaction-checkbox";
  return Array.from(document.querySelectorAll(selector));
}

/** Rows in a collapsed group are hidden, so the keyboard skips them. */
function visibleSelectionCheckboxes(checkbox) {
  return selectionCheckboxes(checkbox).filter((box) => box.offsetParent !== null);
}

/** Check every row between two rows, in either direction. */
function extendSelection(from, to) {
  if (!from || !to) return;
  const checkboxes = selectionCheckboxes(to);
  const start = checkboxes.indexOf(from);
  const end = checkboxes.indexOf(to);
  if (start === -1 || end === -1) return;
  const [low, high] = start <= end ? [start, end] : [end, start];
  for (let i = low; i <= high; i++) {
    checkboxes[i].checked = true;
  }
}

/** Shift-click: select the range between the anchor and the clicked row. */
function handleSelectionClick(e) {
  const target = e.target;
  if (!(target instanceof Element)) return;
  const checkbox = target.closest(
    ".transaction-checkbox, .forecast-checkbox",
  );
  if (!checkbox) return;

  const anchor = e.shiftKey ? getSelectionAnchor() : null;
  if (!anchor) {
    setSelectionAnchor(checkbox);
    return;
  }
  // The range decides what is checked, so it overwrites the browser's own toggle.
  extendSelection(anchor, checkbox);
  setSelectionAnchor(checkbox);
  updateBulkSelectionInfo();
}

/** Arrow keys walk the rows; with Shift they extend the selection. */
function handleSelectionKeydown(e) {
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (!target.matches(".transaction-checkbox, .forecast-checkbox")) return;
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;

  const checkboxes = visibleSelectionCheckboxes(target);
  const index = checkboxes.indexOf(target);
  const next = checkboxes[index + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;

  e.preventDefault();
  next.focus();
  if (!e.shiftKey) return;

  const anchor = getSelectionAnchor() || target;
  extendSelection(anchor, next);
  setSelectionAnchor(next);
  updateBulkSelectionInfo();
}

/** The bar is pinned under the jump-to bar, so it needs its height. */
function stickyHeaderHeight() {
  const nav = document.querySelector(".jump-to-nav");
  if (!nav) return 0;
  let element = nav;
  while (element && element !== document.body) {
    if (window.getComputedStyle(element).position === "sticky") {
      return element.getBoundingClientRect().height;
    }
    element = element.parentElement;
  }
  return 0;
}

function updateBulkBarOffset() {
  const bar = document.querySelector('[data-testid="bulk-actions-bar"]');
  if (!bar) return;
  const height = stickyHeaderHeight() + "px";
  bar.style.setProperty("--bulk-bar-top", height);
  // The rule offer slot pins under the same header, above the bulk bar.
  document.documentElement.style.setProperty("--sticky-header-height", height);
}

/** The bar only costs screen height while something is selected. */
function updateBulkBarVisibility(totalSelected) {
  const bar = document.querySelector('[data-testid="bulk-actions-bar"]');
  if (!bar) return;
  bar.hidden = totalSelected === 0;
}

/** Toggle select all forecasts */
function toggleSelectAllForecasts(checked) {
  const checkboxes = document.querySelectorAll(".forecast-checkbox");
  checkboxes.forEach((cb) => (cb.checked = checked));
  updateBulkSelectionInfo();
}

/** Select all ticks only rows on screen (#2562); clearing unticks every row, shown or not */
function toggleSelectAllTransactions(checked) {
  const checkboxes = document.querySelectorAll(".transaction-checkbox");
  checkboxes.forEach((cb) => {
    if (!checked || !cb.closest("[hidden]")) cb.checked = checked;
  });
  updateBulkSelectionInfo();
}

/** Update bulk selection info display */
function updateBulkSelectionInfo() {
  const forecastCheckboxes = document.querySelectorAll(
    ".forecast-checkbox:checked",
  );
  const transactionCheckboxes = document.querySelectorAll(
    ".transaction-checkbox:checked",
  );
  const totalSelected =
    forecastCheckboxes.length + transactionCheckboxes.length;

  const inlineCount = document.getElementById("bulk-selection-count-inline");

  if (inlineCount) {
    inlineCount.textContent =
      totalSelected +
      " selected";
  }

  // Backward-compatible support for any views that still use the old info block.
  const infoDiv = document.getElementById("bulk-selection-info");
  const countSpan = document.getElementById("bulk-selection-count");

  if (infoDiv && countSpan) {
    if (totalSelected > 0) {
      countSpan.textContent =
        totalSelected +
        " item" +
        (totalSelected === 1 ? "" : "s") +
        " selected";
      infoDiv.style.display = "block";
    } else {
      infoDiv.style.display = "none";
    }
  }

  updateBulkBarVisibility(totalSelected);
  updateBulkBarOffset();
}

/** Clear all selections in the Needs Review section */
function clearNeedsReviewSelections() {
  toggleSelectAllForecasts(false);
  toggleSelectAllTransactions(false);
}

function inlineErrorFor(container, testid) {
  return container.querySelector(`:scope > [data-testid="${testid}"]`);
}

function showInlineError(container, message, testid = "reconciliation-error") {
  if (!container) {
    console.error(message);
    return;
  }
  let errorEl = inlineErrorFor(container, testid);
  if (!errorEl) {
    errorEl = document.createElement("div");
    errorEl.className = "alert alert-error";
    errorEl.setAttribute("role", "alert");
    errorEl.dataset.testid = testid;
    const header = container.querySelector(":scope > .section-header");
    if (header) header.after(errorEl);
    else container.prepend(errorEl);
  }
  errorEl.textContent = message;
}

function clearInlineError(container, testid = "reconciliation-error") {
  if (container) inlineErrorFor(container, testid)?.remove();
}

// A page outside reconciliation that runs these row actions (Transactions, #2428) reports at its top.
function rowActionPage() {
  return document.querySelector("#main [data-reload-url]");
}

// Page-level spot for errors from row actions; reloadView() replaces it on the next success.
function showPageError(message) {
  showInlineError(document.querySelector(".reconciliation-container") || rowActionPage(), message);
}

function showNeedsReviewError(message) {
  showInlineError(
    document.getElementById("needs-review-section") || rowActionPage(),
    message,
    "needs-review-error",
  );
}

function clearNeedsReviewError() {
  clearInlineError(
    document.getElementById("needs-review-section"),
    "needs-review-error",
  );
}

/** Mark selected items as reviewed */
async function markSelectedAsReviewed(month) {
  const forecastCheckboxes = document.querySelectorAll(
    ".forecast-checkbox:checked",
  );
  const transactionCheckboxes = document.querySelectorAll(
    ".transaction-checkbox:checked",
  );

  const forecastOccurrences = Array.from(forecastCheckboxes).map((cb) =>
    forecastOccurrence(cb.dataset, month),
  );
  const transactionIds = Array.from(transactionCheckboxes).map((cb) =>
    parseInt(cb.dataset.transactionId),
  );

  if (forecastOccurrences.length === 0 && transactionIds.length === 0) {
    showNeedsReviewError("Select items to mark as reviewed.");
    return;
  }

  await markAsReviewed(forecastOccurrences, transactionIds, month);
}

/** Mark one row as reviewed, from the row's own action */
async function markRowReviewed(data) {
  const forecastOccurrences = data.forecastId ? [forecastOccurrence(data, data.month)] : [];
  const transactionIds = data.transactionId ? [Number(data.transactionId)] : [];

  if (forecastOccurrences.length === 0 && transactionIds.length === 0) return;

  await markAsReviewed(forecastOccurrences, transactionIds, data.month, data.undoAnchor);
}

// A row without data-occurrence-month is the month's own occurrence; a delayed-in one names where it was due (#1004).
function forecastOccurrence(dataset, month) {
  return {
    forecast_id: Number(dataset.forecastId),
    occurrence_month: dataset.occurrenceMonth || month,
  };
}

function forecastCheckboxFor({ forecast_id, occurrence_month }, month) {
  const occurrence =
    occurrence_month === month
      ? ":not([data-occurrence-month])"
      : `[data-occurrence-month="${occurrence_month}"]`;
  return document.querySelector(
    `.forecast-checkbox[data-forecast-id="${forecast_id}"]${occurrence}`,
  );
}

/** Mark items as reviewed and offer the Undo; undoAnchor names the section the action came from, if not Needs Review */
async function markAsReviewed(forecastOccurrences, transactionIds, month, undoAnchor) {
  clearNeedsReviewError();

  // Save state before the operation
  saveViewPosition();
  // Keep the place: the rows that are about to leave are where the user was working.
  const reviewedRows = undoAnchor
    ? null
    : [
        ...forecastOccurrences.map((occurrence) => forecastCheckboxFor(occurrence, month)),
        ...transactionIds.map((id) =>
          document.querySelector(`.transaction-checkbox[data-transaction-id="${id}"]`),
        ),
      ].filter(Boolean);
  saveNeedsReviewAnchor(reviewedRows);

  try {
    const result = await fetchJson("/api/reconciliation/data/bulk-mark-reviewed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        forecast_occurrences: forecastOccurrences,
        transaction_ids: transactionIds,
        month,
      }),
    });
    if (await ReconciliationController.reloadView()) {
      const { changed_forecast_occurrences, changed_transaction_ids } = result.data;
      // Undo only what this request reviewed, never rows already reviewed elsewhere.
      if (changed_forecast_occurrences.length + changed_transaction_ids.length > 0) {
        showReviewUndoNotice(result.data.message, changed_forecast_occurrences, changed_transaction_ids, month, undoAnchor);
      }
    } else {
      showReviewError(result.data.message + ", but the view didn't refresh. Reload the page to see it.", undoAnchor);
    }
  } catch (error) {
    console.error("Error marking items as reviewed:", error);
    showReviewError("Couldn't mark items as reviewed: " + error.message, undoAnchor);
  }
}

// An action from another section reports beside that section, not in Needs Review further down.
function showReviewError(message, undoAnchor) {
  const section = undoAnchor && document.getElementById(undoAnchor);
  if (section) showInlineError(section, message, "needs-review-error");
  else showNeedsReviewError(message);
}

function showReviewUndoNotice(message, forecastOccurrences, transactionIds, month, undoAnchor) {
  const anchor = undoAnchor
    ? document.getElementById(undoAnchor)
    : document.querySelector("#needs-review-section > .section-header");
  if (!anchor) return;
  window.UndoNotice.show({
    anchor,
    message,
    onUndo: () => unmarkReviewed(forecastOccurrences, transactionIds, month, undefined, undoAnchor),
    // The #main swap dropped focus to <body>; keep the way back one keypress away.
    focus: true,
  });
}

const REVIEWED_ITEMS = '[data-testid="reviewed-items"]';

function showReviewedUnreachable(event) {
  const body = event.target.closest?.(REVIEWED_ITEMS)?.querySelector(".reviewed-items-body");
  if (!body) return;
  const alert = document.createElement("div");
  alert.className = "alert alert-error";
  alert.setAttribute("role", "alert");
  alert.textContent = "Couldn't reach fi-fore to load the reviewed items. Reload to try again.";
  body.replaceChildren(alert);
}

// A returned row can sit far above the Reviewed list, so the reload lands on it instead (#1480).
const RETURNED_ROW_OFFSET_RATIO = 1 / 3;

function returnedRowCheckbox(data) {
  if (!data.forecastId) {
    return document.querySelector(
      '#needs-review-section .transaction-checkbox[data-transaction-id="' + data.transactionId + '"]',
    );
  }
  const occurrence = data.occurrenceMonth
    ? '[data-occurrence-month="' + data.occurrenceMonth + '"]'
    : ":not([data-occurrence-month])";
  // An accepted off-amount line returns to its group's Update plan, a plan item with a suggested match to its Accept (#1481, #2338).
  const id = '[data-forecast-id="' + data.forecastId + '"]';
  return document.querySelector(
    "#needs-review-section .forecast-checkbox" + id + occurrence + ", " +
      '#needs-review-section [data-testid="off-amount-update"]' + id + ", " +
      '#needs-review-section [data-testid="review-group-suggested"] .btn-confirm-inline' + id + occurrence,
  );
}

function landOnReturnedRow(data) {
  const checkbox = returnedRowCheckbox(data);
  if (checkbox) {
    checkbox.focus({ preventScroll: true });
    return;
  }
  showReturnedElsewhereNotice();
}

// The row isn't in this view (another month or account type shows it); say so rather than leave nothing.
function showReturnedElsewhereNotice() {
  const header = document.querySelector("#needs-review-section > .section-header");
  if (!header) return;
  const notice = document.createElement("div");
  notice.className = "alert alert-info";
  notice.setAttribute("role", "status");
  notice.dataset.testid = "returned-elsewhere";
  notice.textContent = "Returned to Needs Review, but it isn't shown in this view. Check the account types selected.";
  header.after(notice);
}

/** Undo a review: the items return to Needs Review */
async function unmarkReviewed(forecastOccurrences, transactionIds, month, afterReload, undoAnchor, landingKey) {
  clearNeedsReviewError();
  saveViewPosition();
  saveNeedsReviewAnchor(null);
  if (landingKey) {
    sessionStorage.setItem("reconAnchorRow", landingKey);
    sessionStorage.setItem("reconAnchorOffset", String(Math.round(window.innerHeight * RETURNED_ROW_OFFSET_RATIO)));
  }
  try {
    await fetchJson("/api/reconciliation/data/bulk-unmark-reviewed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        forecast_occurrences: forecastOccurrences,
        transaction_ids: transactionIds,
        month,
      }),
    });
    if (!(await ReconciliationController.reloadView())) {
      showReviewError("Items returned to Needs Review, but the view didn't refresh. Reload the page to see them.", undoAnchor);
    } else if (afterReload) {
      afterReload();
    }
  } catch (error) {
    console.error("Error undoing review:", error);
    showReviewError("Couldn't return items to Needs Review: " + error.message, undoAnchor);
  }
}

// fetchJson writes bypass the htmx hook the account summary listens to, so a bulk link announces itself.
function announceBalancesChanged() {
  if (window.htmx) window.htmx.trigger(document.body, "fifore:balances-changed");
}

function shownSuggestedPairs(month) {
  return [...document.querySelectorAll('#needs-review-section .btn-confirm-inline[data-suggested="true"]')].map(
    (b) => ({
      forecast_id: Number(b.dataset.forecastId),
      occurrence_month: b.dataset.occurrenceMonth || month,
      transaction_id: Number(b.dataset.transactionId),
    }),
  );
}

/** Accept all (#506): links the Suggested rows in one request, then offers Undo */
async function acceptSuggestedMatches(button, month) {
  clearNeedsReviewError();
  button.disabled = true;
  saveViewPosition();
  saveNeedsReviewAnchor(null);
  const accountTypes = document.querySelector(".reconciliation-container")?.getAttribute("data-recon-account-types");
  try {
    const result = await fetchJson(
      `/api/reconciliation/data/${encodeURIComponent(month)}/accept-suggestions${accountTypes ? "?" + accountTypes : ""}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suggestions: shownSuggestedPairs(month) }),
      },
    );
    const { message, match_ids: matchIds } = result.data;
    if (matchIds.length > 0) announceBalancesChanged();
    const reloaded = await ReconciliationController.reloadView();
    if (!reloaded) button.disabled = false;
    if (matchIds.length === 0) {
      showNeedsReviewError("Nothing linked: these suggestions changed since the page loaded. Check the rows again.");
    } else if (!reloaded) {
      showNeedsReviewError(message + ", but the view didn't refresh. Reload the page to see it.");
    } else {
      showAcceptUndoNotice(message, matchIds);
    }
  } catch (error) {
    console.error("Error accepting suggested matches:", error);
    button.disabled = false;
    showNeedsReviewError("Couldn't accept the suggested matches: " + error.message);
  }
}

function showAcceptUndoNotice(message, matchIds) {
  const header = document.querySelector("#needs-review-section > .section-header");
  if (!header) return;
  window.UndoNotice.show({
    anchor: header,
    message,
    onUndo: () => undoAcceptedSuggestions(matchIds),
    focus: true,
  });
}

async function undoAcceptedSuggestions(matchIds) {
  clearNeedsReviewError();
  saveViewPosition();
  saveNeedsReviewAnchor(null);
  try {
    await fetchJson("/api/reconciliation/data/undo-accept-suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ match_ids: matchIds }),
    });
    announceBalancesChanged();
    if (!(await ReconciliationController.reloadView())) {
      showNeedsReviewError("Matches unlinked, but the view didn't refresh. Reload the page to see them.");
    }
  } catch (error) {
    console.error("Error undoing accepted matches:", error);
    showNeedsReviewError("Couldn't unlink the accepted matches: " + error.message);
  }
}

/** Initialize jump-to navigation with scroll spy */
function initJumpToNav() {
  const jumpToLinks = document.querySelectorAll(".jump-to-link");
  if (jumpToLinks.length === 0) return;

  // Add click handlers for smooth scroll
  jumpToLinks.forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const targetId = link.getAttribute("href").substring(1); // Remove #
      const targetElement = document.getElementById(targetId);
      if (targetElement) {
        targetElement.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  // Set up IntersectionObserver for active state
  const observerOptions = {
    root: null,
    rootMargin: "-80px 0px -50% 0px", // Account for sticky header
    threshold: 0,
  };

  const sections = Array.from(jumpToLinks).map((link) => {
    const targetId = link.getAttribute("href").substring(1);
    return {
      element: document.getElementById(targetId),
      link: link,
    };
  });

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        // Find the corresponding link and activate it
        const activeSection = sections.find((s) => s.element === entry.target);
        if (activeSection) {
          // Remove active class from all links
          jumpToLinks.forEach((l) => l.classList.remove("active"));
          // Add active class to current link
          activeSection.link.classList.add("active");
        }
      }
    });
  }, observerOptions);

  // Observe all sections that exist
  sections.forEach((section) => {
    if (section.element) {
      observer.observe(section.element);
    }
  });

  // Store observer reference for cleanup
  window.reconJumpToObserver = observer;
}

/** Cleanup jump-to navigation observer */
function cleanupJumpToNav() {
  if (window.reconJumpToObserver) {
    window.reconJumpToObserver.disconnect();
    window.reconJumpToObserver = null;
  }
}

/** Expose functions globally for use in inline event handlers */
window.showDelayOptions = showDelayOptions;
window.showCancelOptions = showCancelOptions;

ReconciliationController.bindDocumentEvents();
