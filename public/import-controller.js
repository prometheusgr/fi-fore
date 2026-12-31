/** Import Controller */
(function () {
  // The Import fragment re-runs this script on every swap-in; keep one controller.
  if (window.ImportController) {
    window.ImportController.init();
    return;
  }

  const ImportController = {
    documentEventsBound: false,

    // Delegated on document, so swapped-in Import markup needs no rebinding.
    init() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("htmx:afterSwap", (event) => this.afterSwap(event));
      document.addEventListener("htmx:beforeSwap", (event) => this.showErrorInline(event));
      document.addEventListener("click", (event) => {
        const control = event.target.closest("[data-action]");
        const handler = control && this.actions[control.dataset.action];
        if (handler) handler.call(this, control, event);
      });
      // Separate attribute so a control with a change action never shadows a click action on an ancestor.
      document.addEventListener("change", (event) => {
        const control = event.target.closest("[data-change-action]");
        const handler = control && this.changeActions[control.dataset.changeAction];
        if (handler) handler.call(this, control, event);
      });
      document.addEventListener("dragover", (event) => this.dragOver(event));
      document.addEventListener("dragleave", (event) => this.dragLeave(event));
      document.addEventListener("drop", (event) => this.drop(event));
    },

    // A new step starts at the top of the flow, with focus on its card for keyboard and screen reader users.
    afterSwap(event) {
      const flow = event.target;
      if (!flow || !flow.classList || !flow.classList.contains("import-flow")) return;
      const undo = flow.querySelector('[data-action="import-undo"]');
      const step = undo || flow.querySelector(".import-step");
      if (step && !undo && !step.hasAttribute("tabindex")) step.setAttribute("tabindex", "-1");
      if (step) step.focus({ preventScroll: true });
      requestAnimationFrame(() => flow.scrollIntoView({ block: "start" }));
    },

    // A step's own failed request shows its error on that step (htmx-errors.js swaps it); other panels keep theirs.
    showErrorInline(event) {
      const { xhr, target } = event.detail;
      if (!xhr || xhr.status < 400 || !target || !target.classList) return;
      if (!target.classList.contains("import-flow") && !target.classList.contains("import-error-slot")) return;
      const flow = target.closest(".import-flow");
      if (!flow) return;
      const step = flow.querySelector(".import-step") || flow;
      let slot = step.querySelector(".import-flow-error");
      if (!slot) {
        slot = document.createElement("div");
        slot.className = "import-flow-error";
        slot.dataset.testid = "import-flow-error";
        step.prepend(slot);
      }
      event.detail.errorSlot = slot;
    },

    dropZone(event) {
      return event.target.closest && event.target.closest(".import-drop");
    },

    dragOver(event) {
      const zone = this.dropZone(event);
      if (!zone) return;
      event.preventDefault();
      zone.classList.add("is-dragging");
    },

    dragLeave(event) {
      const zone = this.dropZone(event);
      if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("is-dragging");
    },

    // A dropped file goes through the same input and change event as Choose file.
    drop(event) {
      const zone = this.dropZone(event);
      if (!zone) return;
      event.preventDefault();
      zone.classList.remove("is-dragging");
      const input = zone.querySelector('input[type="file"]');
      const files = event.dataTransfer && event.dataTransfer.files;
      if (!input || !files || files.length === 0) return;
      input.files = files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },

    changeActions: {
      // Money columns right-align; the table lists which roles count as money.
      "import-align-money-column"(select) {
        const table = select.closest("table");
        if (!table) return;
        const isMoney = (table.dataset.moneyRoles || "").split(" ").includes(select.value);
        const column = Number(select.dataset.column) + 1;
        table
          .querySelectorAll(
            "thead th:nth-child(" + column + "), tbody td:nth-child(" + column + ")",
          )
          .forEach((cell) => cell.classList.toggle("amount", isMoney));
      },
      // Marked rows join Import's count; a folder's one Import counts every file's marks (#2476).
      "import-anyway"(box) {
        const check = box.closest(".import-folder-check") || box.closest(".import-preview");
        const button = check && check.querySelector('[data-testid="import-btn"], [data-testid="import-folder-import"]');
        if (!button) return;
        const marked = check.querySelectorAll('input[data-change-action="import-anyway"]:checked').length;
        const total = Number(button.dataset.newCount) + marked;
        const assign = Number(button.dataset.assignCount);
        const idle = button.dataset.doneLabel || "Assign " + assign;
        button.textContent = total > 0 ? "Import " + total : assign > 0 ? "Assign " + assign : idle;
        if (!button.dataset.doneLabel) button.form.hidden = total === 0 && assign === 0;
      },
      // "A new account…" shows its name and type; any account of yours hides them.
      "import-account-choice"(select) {
        const fields = select.closest("form") && select.closest("form").querySelector(".new-account-fields");
        if (!fields) return;
        const isNew = select.value === "new";
        fields.hidden = !isNew;
        if (isNew) {
          const name = fields.querySelector("input");
          if (name) name.focus();
        }
      },
    },

    actions: {
      "import-select-folder"() {
        this.selectBatchFolder().catch((err) => console.error("Folder picker failed:", err));
      },
      // Puts every role, the date format and the sign switch back to what detection found.
      "import-revert-detection"(control) {
        const editor = control.closest(".mapping-editor");
        if (!editor) return;
        editor.querySelectorAll(".column-role-select").forEach((select) => {
          select.value = select.dataset.detectedRole;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        const format = editor.querySelector("[data-detected-value]");
        if (format) format.value = format.dataset.detectedValue;
        const invert = editor.querySelector('input[name="invertSign"]');
        if (invert) invert.checked = invert.dataset.detected === "true";
      },
      "import-show"(control) {
        this.showRows(control);
      },
      "import-undo"(control) {
        const notice = control.closest(".import-notice") || control;
        control.disabled = true;
        this.undoImport(notice, control.dataset.importBatchId);
      },
      // Back to step 1: the bank browser shows again, the Import page loads afresh.
      "import-another"(control) {
        const flow = control.closest(".import-flow");
        if (!flow) return;
        if (flow.id === "mapping-result") {
          flow.innerHTML = "";
          const browser = document.querySelector(".bank-browser");
          if (browser) browser.style.display = "";
          if (window.BankBrowserController) window.BankBrowserController.resetSteps();
          return;
        }
        const url = flow.dataset.startUrl;
        if (url && window.htmx) window.htmx.ajax("GET", url, { target: "#main", swap: "innerHTML" });
      },
      // The Import window can't run the app's pages; the main window shows them (#509).
      "show-in-main-window"(control, event) {
        // Without the desktop bridge the link's own href navigates.
        if (!window.electronAPI || !window.electronAPI.showInMainWindow) return;
        event.preventDefault();
        const alertEl = document.querySelector('[data-testid="import-handoff-error"]');
        if (alertEl) alertEl.hidden = true;
        const failed = () => {
          if (alertEl) alertEl.hidden = false;
        };
        window.electronAPI
          .showInMainWindow(control.dataset.path)
          .then((result) => {
            if (!result || !result.ok) failed();
          })
          .catch((err) => {
            console.error("Show in main window failed:", err);
            failed();
          });
      },
    },

    // Show chips: one kind of row at a time; All shows every group.
    showRows(control) {
      const check = control.closest(".import-preview");
      if (!check) return;
      const show = control.dataset.show;
      check.querySelectorAll('[data-action="import-show"]').forEach((chip) => {
        chip.setAttribute("aria-pressed", String(chip === control));
      });
      check.querySelectorAll(".import-rows-group").forEach((group) => {
        let any = false;
        group.querySelectorAll("[data-row-status]").forEach((row) => {
          const shown = this.rowShown(row, show);
          row.hidden = !shown;
          any = any || shown;
        });
        group.hidden = !any;
      });
    },

    rowShown(row, show) {
      if (show === "all") return true;
      if (show === "needs-category") return row.dataset.needsCategory === "true";
      return row.dataset.rowStatus === show;
    },

    async undoImport(done, batchId) {
      try {
        const { data } = await window.fetchJson("/api/import-batches/" + encodeURIComponent(batchId) + "/undo", { method: "POST" });
        const alertEl = document.createElement("div");
        alertEl.className = "alert alert-info";
        alertEl.setAttribute("role", "status");
        alertEl.dataset.testid = "import-undone";
        alertEl.textContent = this.undoneMessage(data.removed, data.kept);
        done.replaceWith(alertEl);
      } catch (error) {
        const alertEl = document.createElement("div");
        alertEl.className = "alert alert-error";
        alertEl.setAttribute("role", "alert");
        alertEl.dataset.testid = "import-undo-error";
        alertEl.textContent = "Couldn't undo the import: " + error.message;
        done.after(alertEl);
      }
    },

    undoneMessage(removed, kept) {
      const rows = removed === 1 ? "the transaction" : "the " + removed + " transactions";
      const removedText = removed === 0 ? "Removed nothing." : "Removed " + rows + " this import added.";
      if (kept === 0) return removedText;
      return removedText + " Kept " + kept + " changed since the import.";
    },

    async selectBatchFolder() {
      if (!window.electronAPI || !window.electronAPI.showOpenDialog) {
        alert("Folder picker is only available in the desktop app.");
        return;
      }
      const result = await window.electronAPI.showOpenDialog({
        properties: ["openDirectory"],
        title: "Select Import Folder",
        purpose: "import-folder",
      });
      const input = document.getElementById("batch-folder-path");
      if (input && !result.canceled && result.filePaths && result.filePaths[0]) {
        input.value = result.filePaths[0];
      }
    },
  };

  window.ImportController = ImportController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => ImportController.init());
  } else {
    ImportController.init();
  }
  document.addEventListener("htmx:afterSwap", () => ImportController.init());
})();
