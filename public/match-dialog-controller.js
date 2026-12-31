/** MatchDialogController - the Find Match dialog and its alignment step, on Days, Needs Review and the Forecast page (#1643) */
/* global createMatch, showInlineError, clearInlineError */
(function () {
  if (window.MatchDialogController) {
    window.MatchDialogController.init();
    return;
  }

  var MATCH_RECORD_TYPES = {
    forecast: { type: "forecast", label: "Plan item", icon: "◇" },
    transaction: { type: "transaction", label: "Transaction", icon: "●" },
  };

  // Track current modal state
  var _matchModalState = {
    type: null, // 'forecast' or 'transaction'
    itemId: null, // the forecast_id or transaction_id
    occurrenceMonth: null, // set when the forecast is an occurrence delayed into month
    month: null,
    displayMonth: null, // month currently being browsed in the modal
    container: null, // the match control the modal was opened from (#395)
    sourceRow: null, // Needs Review row the modal was opened from (#489)
    opener: null, // focus returns here on close
    pendingMatch: null, // set while the alignment step waits for its answers (#1546)
  };

  /** Open the match modal and populate with fuzzy-sorted results */
  async function openMatchModal(
    type,
    itemId,
    month,
    sourceButton = null,
    occurrenceMonth = null,
  ) {
    const modal = document.getElementById("match-modal");
    const select = document.getElementById("match-modal-select");
    const title = modal?.querySelector(".modal-header h2");
    const monthLabel = document.getElementById("match-modal-month-label");

    if (!modal || !select) return false;
    showMatchModalPicker();

    _matchModalState = {
      type,
      itemId,
      occurrenceMonth: occurrenceMonth || null,
      month,
      displayMonth: month,
      container: sourceButton
        ? sourceButton.closest(".manual-match-container")
        : null,
      sourceRow: sourceButton ? sourceButton.closest('[data-testid="txn-row"], tr') : null,
      opener: sourceButton,
      pendingMatch: null,
    };

    if (title) title.textContent =
      type === "forecast"
        ? "Find Matching Transaction"
        : "Find matching plan item";

    const badge = document.getElementById("match-modal-record-type");
    if (badge) {
      badge.hidden = false;
      const record = MATCH_RECORD_TYPES[type === "forecast" ? "transaction" : "forecast"];
      badge.dataset.recordType = record.type;
      badge.textContent = record.icon + " " + record.label;
    }

    if (monthLabel) {
      monthLabel.textContent = window.LocalDate.monthLabel(month);
    }

    select.innerHTML = '<option value="">Loading...</option>';
    modal.classList.add("active");
    updateMatchModalNotes();

    await populateMatchModalForMonth(month);

    return false;
  }

  /** Populate the match modal with matches from a specific month */
  async function populateMatchModalForMonth(browseMonth) {
    const select = document.getElementById("match-modal-select");
    if (!select) return;

    const { type, itemId, month } = _matchModalState;

    try {
      const data = await fetchJson(
        "/api/reconciliation/data/" +
          browseMonth +
          "/available-matches?type=" +
          type +
          "&itemId=" +
          itemId +
          "&sourceMonth=" +
          month,
      );

      if (data.data && data.data.items) {
        select.innerHTML = "";

        // The server scores each candidate with scoreMatch, the same scorer as Needs Review suggestions (#1634).
        const scoredItems = data.data.items.map((item) => {
          const score = item.confidence || 0;
          if (type === "forecast") {
            return {
              id: item.transaction_id,
              label:
                item.date +
                ": " +
                item.description +
                " (" +
                window.FormatMoney.format(item.amount) +
                ")",
              score: score,
              stars: item.stars,
            };
          } else {
            let label =
              item.category + ": " + window.FormatMoney.format(item.forecasted_amount);
            const name = item.title || item.notes;
            if (name) {
              label += " - " + name.substring(0, 30);
            }
            const alreadyMatched = item.matched_date
              ? {
                  date: item.matched_date,
                  amount: item.matched_amount,
                  name: item.title || item.notes || item.category,
                }
              : null;
            if (alreadyMatched) label += " (already matched)";
            return {
              id: item.forecast_id,
              occurrenceMonth: item.delayed_from,
              alreadyMatched,
              label: item.delayed_from
                ? label + " (delayed from " + item.delayed_from + ")"
                : label,
              score: score,
              stars: item.stars,
            };
          }
        });

        // Best match first; forecasts already matched this month stay after the open ones.
        scoredItems.sort((a, b) => Boolean(a.alreadyMatched) - Boolean(b.alreadyMatched) || b.score - a.score);

        if (scoredItems.length === 0) {
          select.innerHTML =
            '<option value="">No matches available for ' +
            window.LocalDate.monthLabel(browseMonth) +
            "</option>";
        } else {
          scoredItems.forEach((item) => {
            const option = document.createElement("option");
            option.value = item.id;
            if (item.occurrenceMonth) {
              option.dataset.occurrenceMonth = item.occurrenceMonth;
            }
            if (item.alreadyMatched) {
              option.dataset.matchedName = item.alreadyMatched.name;
              option.dataset.matchedDate = item.alreadyMatched.date;
              option.dataset.matchedAmount = item.alreadyMatched.amount;
            }
            const scoreIndicator = item.stars ? item.stars + " " : "";
            const record = MATCH_RECORD_TYPES[type === "forecast" ? "transaction" : "forecast"];
            option.dataset.recordType = record.type;
            option.textContent = scoreIndicator + record.label + " · " + item.label;
            select.appendChild(option);
          });
          select.selectedIndex = 0;
        }

        setTimeout(() => select.focus(), 100);
      }
      updateMatchModalNotes();
    } catch (error) {
      console.error("Error fetching matches:", error);
      select.innerHTML = "";
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Couldn't load matches: " + error.message;
      select.appendChild(option);
    }
  }

  /** The forecast month a match made in the modal lands in */
  function matchModalForecastMonth() {
    const { type, month, displayMonth } = _matchModalState;
    return type === "forecast" ? month : displayMonth;
  }

  function shortDay(isoDate) {
    const [year, month, day] = isoDate.split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleString("en-US", { month: "short", day: "numeric" });
  }

  /** Show the month the match lands in and warn when the chosen forecast already has a match that month */
  function updateMatchModalNotes() {
    const line = document.getElementById("match-modal-forecast-month");
    const warning = document.getElementById("match-modal-warning");
    if (!line || !warning || !_matchModalState.type) return;

    line.textContent =
      "Matches the " + window.LocalDate.monthLabel(matchModalForecastMonth()) + " plan";

    const picked = document.getElementById("match-modal-select")
      ?.selectedOptions[0];
    if (!picked || !picked.dataset.matchedDate) {
      warning.hidden = true;
      warning.textContent = "";
      return;
    }
    const when = shortDay(picked.dataset.matchedDate);
    warning.textContent =
      "⚠ " +
      picked.dataset.matchedName +
      " already matched this month: " +
      window.FormatMoney.format(Number(picked.dataset.matchedAmount)) +
      " on " +
      when +
      ".";
    warning.hidden = false;
  }

  /** Navigate to a different month in the match modal */
  async function navigateMatchModalMonth(offset) {
    const monthLabel = document.getElementById("match-modal-month-label");
    const select = document.getElementById("match-modal-select");

    if (!_matchModalState.displayMonth) return;

    // Calculate new month
    const newMonth = window.LocalDate.addMonths(_matchModalState.displayMonth, offset);
    _matchModalState.displayMonth = newMonth;

    // Update label
    if (monthLabel) {
      monthLabel.textContent = window.LocalDate.monthLabel(newMonth);
    }
    updateMatchModalNotes();

    // Show loading state
    if (select) {
      select.innerHTML = '<option value="">Loading...</option>';
    }

    // Populate with new month
    await populateMatchModalForMonth(newMonth);
  }

  function isMatchModalOpen() {
    const modal = document.getElementById("match-modal");
    return !!modal && modal.classList.contains("active");
  }

  /** Close the match modal */
  function closeMatchModal() {
    const modal = document.getElementById("match-modal");
    if (modal) modal.classList.remove("active");
    showMatchModalPicker();
    const opener = _matchModalState.opener;
    _matchModalState = {
      type: null,
      itemId: null,
      occurrenceMonth: null,
      month: null,
      displayMonth: null,
      container: null,
      sourceRow: null,
      opener: null,
      pendingMatch: null,
    };
    // An opener in a row's Other menu hid with it; its Other button takes focus back (#2338).
    const target = opener?.closest(".row-menu")?.querySelector('[data-action="row-menu-toggle"]') || opener;
    if (target?.isConnected) target.focus();
  }

  function matchModalPart(selector) {
    return document.querySelector("#match-modal " + selector);
  }

  function showMatchModalPicker() {
    const picker = matchModalPart(".match-modal-picker");
    const step = matchModalPart('[data-testid="match-modal-alignment"]');
    const submit = matchModalPart('[data-testid="match-modal-submit"]');
    if (submit) submit.disabled = false;
    if (picker) picker.hidden = false;
    if (step) {
      step.hidden = true;
      step.replaceChildren();
    }
  }

  function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  function alignmentChoice(name, label, hint, checked = false) {
    const row = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.name = name;
    box.checked = checked;
    box.dataset.testid = "match-" + name;
    const text = document.createElement("span");
    text.textContent = label;
    const small = document.createElement("small");
    small.textContent = hint;
    text.append(small);
    row.append(box, text);
    return row;
  }

  /** The questions a match raises, from the check-alignment response; empty when none (#1546) */
  function alignmentChoices(data) {
    const choices = [];
    const replace = replaceChoice(data?.existingLinks);
    if (replace) choices.push(replace);
    if (data?.needsAlignment) {
      const to = window.LocalDate.monthLabel(data.transactionMonth, "long");
      const label = data.forecastMonth
        ? 'Move this plan item "' + data.forecastCategory + '" to ' + to
        : 'Set this plan item "' + data.forecastCategory + '" to ' + to;
      const hint = data.forecastMonth
        ? "It is set for " + window.LocalDate.monthLabel(data.forecastMonth, "long") + "; the transaction is from " + to + "."
        : "It has no month yet; the transaction is from " + to + ".";
      choices.push(alignmentChoice("align-month", label, hint));
    }
    const account = data?.accountTypeAlignment;
    if (account?.needsAlignment) {
      const to = capitalize(account.transactionAccountType);
      choices.push(
        alignmentChoice(
          "align-account-type",
          "Use " + to + ' for future "' + account.forecastCategory + '" occurrences',
          "It is set for " + capitalize(account.forecastAccountType) + " accounts; the transaction is " + to + ".",
        ),
      );
    }
    return choices;
  }

  /** Replace is the default: a second link is usually a wrong first one; unchecked keeps both as a split payment (#2681) */
  function replaceChoice(links) {
    if (!links?.length) return null;
    const when = (link) => shortDay(link.date) + ", " + window.FormatMoney.format(link.amount);
    const one = links.length === 1;
    const label = one ? "Replace " + links[0].description : "Replace the " + links.length + " linked transactions";
    const linked = one ? when(links[0]) : links.map((link) => link.description + ", " + when(link)).join("; ");
    const hint = "Already linked to this plan item: " + linked + ". Leave unchecked to keep both, as a split payment.";
    return alignmentChoice("replace-existing", label, hint, true);
  }

  function alignmentCheckBody(pending) {
    return JSON.stringify({
      forecastItemId: pending.forecastId,
      transactionId: pending.transactionId,
      occurrenceMonth: pending.occurrenceMonth || undefined,
      forecastMonth: pending.forecastMonth || undefined,
    });
  }

  function showAlignmentStep(choices) {
    const picker = matchModalPart(".match-modal-picker");
    const step = matchModalPart('[data-testid="match-modal-alignment"]');
    if (!step) return false;
    const legend = document.createElement("legend");
    legend.textContent = "Before matching, update the plan item?";
    step.replaceChildren(legend, ...choices);
    if (picker) picker.hidden = true;
    step.hidden = false;
    step.querySelector("input")?.focus();
    return true;
  }

  function alignmentAnswer(name) {
    return !!matchModalPart('[name="' + name + '"]')?.checked;
  }

  /** Confirm the match selection; a match that needs aligning asks first, inside the dialog */
  async function confirmModalMatch() {
    if (_matchModalState.pendingMatch) {
      return finishModalMatch(alignmentAnswer("align-month"), alignmentAnswer("align-account-type"), alignmentAnswer("replace-existing"));
    }

    const select = document.getElementById("match-modal-select");
    const modalBody = matchModalPart(".match-modal-body");
    if (!select || !select.value) {
      showInlineError(modalBody, "Select an item to match.");
      return;
    }
    clearInlineError(modalBody);

    const { type, itemId } = _matchModalState;
    const matchedItemId = parseInt(select.value);
    const pending =
      type === "forecast"
        ? { forecastId: itemId, transactionId: matchedItemId, occurrenceMonth: _matchModalState.occurrenceMonth }
        : { forecastId: matchedItemId, transactionId: itemId, occurrenceMonth: select.selectedOptions[0]?.dataset.occurrenceMonth };
    pending.forecastMonth = matchModalForecastMonth();

    const state = _matchModalState;
    const submit = matchModalPart('[data-testid="match-modal-submit"]');
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    let choices = [];
    try {
      const result = await fetchJson("/api/reconciliation/data/check-alignment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: alignmentCheckBody(pending),
      });
      choices = alignmentChoices(result.data);
    } catch (error) {
      // If the check fails, match without alignment updates.
      console.error("Error checking alignment:", error);
    }
    // Closed or reopened meanwhile: drop this pick; the button is the new dialog's.
    if (state !== _matchModalState) return;
    if (submit) submit.disabled = false;

    _matchModalState.pendingMatch = pending;
    if (choices.length === 0 || !showAlignmentStep(choices)) return finishModalMatch(false, false, false);
  }

  function finishModalMatch(updateMonth, updateAccountType, replaceExisting) {
    const { forecastId, transactionId, forecastMonth, occurrenceMonth, note } = _matchModalState.pendingMatch;
    const sourceRow = _matchModalState.sourceRow;
    closeMatchModal();
    return createMatch(
      forecastId,
      transactionId,
      note || "Manual match from UI",
      updateMonth,
      forecastMonth,
      updateAccountType,
      true,
      null,
      sourceRow,
      occurrenceMonth,
      replaceExisting,
    );
  }

  /** Confirm an inline match suggestion; a match that needs aligning asks in the Find Match dialog's step (#1579) */
  async function confirmInlineMatch(forecastId, transactionId, month, occurrenceMonth, opener = null) {
    const pending = {
      forecastId,
      transactionId,
      forecastMonth: month,
      occurrenceMonth: occurrenceMonth || null,
      note: "Confirmed inline suggestion",
    };
    let choices = [];
    try {
      const result = await fetchJson("/api/reconciliation/data/check-alignment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: alignmentCheckBody(pending),
      });
      choices = alignmentChoices(result.data);
    } catch (error) {
      // If the check fails, match without alignment updates.
      console.error("Error checking alignment:", error);
    }
    if (choices.length > 0 && openAlignmentDialog(pending, choices, opener)) return;
    await createMatch(forecastId, transactionId, pending.note, false, month, false, true, null, null, pending.occurrenceMonth);
  }

  function openAlignmentDialog(pending, choices, opener) {
    const modal = document.getElementById("match-modal");
    if (!modal) return false;
    closeMatchModal();
    _matchModalState.opener = opener;
    _matchModalState.pendingMatch = pending;
    const title = modal.querySelector(".modal-header h2");
    if (title) title.textContent = "Confirm Match";
    const badge = document.getElementById("match-modal-record-type");
    if (badge) badge.hidden = true;
    modal.classList.add("active");
    return showAlignmentStep(choices);
  }

  const MatchDialogController = {
    documentEventsBound: false,

    // handleRowAction in reconciliation-controller.js dispatches these.
    actions: {
      "open-match-modal": (data, button) =>
        openMatchModal(data.matchType, Number(data.itemId), data.month, button, data.occurrenceMonth),
      "close-match-modal": () => closeMatchModal(),
      "match-modal-month": (data) => navigateMatchModalMonth(Number(data.offset)),
      "confirm-modal-match": () => confirmModalMatch(),
      "confirm-inline-match": (data, button) =>
        confirmInlineMatch(Number(data.forecastId), Number(data.transactionId), data.month, data.occurrenceMonth, button),
    },

    init() {
      this.bindDocumentEvents();
    },

    // The dialog lives outside #main, so its listeners sit on document and bind once.
    bindDocumentEvents() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      // index.html loads this app-wide, so Escape must only act while the dialog is open.
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && isMatchModalOpen()) closeMatchModal();
      });
      document.addEventListener("click", (e) => {
        if (e.target && e.target.id === "match-modal") closeMatchModal();
      });
      document.addEventListener("change", (e) => {
        if (e.target && e.target.id === "match-modal-select") updateMatchModalNotes();
      });
      document.addEventListener("dblclick", (e) => {
        if (e.target && e.target.closest && e.target.closest("#match-modal-select")) confirmModalMatch();
      });
    },
  };

  window.MatchDialogController = MatchDialogController;
  window.openMatchModal = openMatchModal;
  window.closeMatchModal = closeMatchModal;
  window.navigateMatchModalMonth = navigateMatchModalMonth;
  window.confirmModalMatch = confirmModalMatch;
  window.confirmInlineMatch = confirmInlineMatch;

  MatchDialogController.init();
})();
