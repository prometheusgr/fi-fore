/** Categories (#2477): rows' pickers, + New category, Show and search, Delete and Merge into… with Undo, rules on their category (#2479), To sort and Make a rule (#2480), and the starter offer */
(function () {
  // Swapped-in content re-runs this script; keep one controller and re-init it.
  if (window.CategoryEditController) {
    window.CategoryEditController.init();
    return;
  }

  const SEARCH_DELAY_MS = 300;
  // Phones show the first two groups open; the rest fold to their headers (#2477).
  const OPEN_GROUPS_ON_PHONE = 2;
  const PHONE = "(max-width: 767px)";
  // Short enough to feel live, long enough that typing a word asks once, not once per key (CATEGORY_RULES_SPEC.md › Configuration).
  const EVIDENCE_DELAY_MS = 250;
  const EVIDENCE_PROMPT = "Type what the charges' descriptions contain.";
  const RULE_PATTERN = '[data-testid="category-rule-pattern"]';
  const RULE_CATEGORY = '[data-testid="category-rule-category"]';
  const TO_SORT_PICKER = '[data-testid="to-sort-picker"]';

  const CategoryEditController = {
    documentEventsBound: false,
    openedBucketFor: null,

    init() {
      this.bindContainer();
      this.foldGroupsOnPhone();
      this.openBucketFromLink();
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") this.closeStarterOffer();
      });
      document.addEventListener("click", (event) => {
        if (event.target.classList.contains("modal")) this.closeStarterOffer();
      });
    },

    root() {
      return document.querySelector('[data-controller="category-edit"]');
    },

    // Idempotent: a re-init after an HTMX swap must not double-bind the container.
    bindContainer() {
      const root = this.root();
      if (!root || root.dataset.bound === "true") return;
      root.dataset.bound = "true";
      root.addEventListener("click", (event) => {
        const control = event.target.closest("[data-action]");
        const handler = control && this.actions[control.dataset.action];
        if (!handler) return;
        if (control.getAttribute("aria-disabled") === "true") return;
        handler.call(this, control, event);
      });
      root.addEventListener("input", (event) => {
        if (event.target.matches('[data-action="categories-search"]')) this.searchSoon();
        if (event.target.matches(RULE_PATTERN)) this.evidenceSoon(event.target.closest('[data-testid="category-picker"]'));
      });
      root.addEventListener("change", (event) => {
        if (event.target.matches(RULE_CATEGORY)) this.evidenceSoon(event.target.closest('[data-testid="category-picker"]'));
      });
      root.addEventListener("submit", (event) => {
        if (!event.target.matches("#category-new-form")) return;
        event.preventDefault();
        this.addCategory(event.target);
      });
      root.addEventListener("keydown", (event) => {
        const picker = event.target.closest(`[data-testid="category-picker"], ${TO_SORT_PICKER}`);
        if (!picker) return;
        if (picker.matches(TO_SORT_PICKER)) {
          this.toSortKey(event, picker);
          return;
        }
        if (event.key === "Escape") {
          event.stopPropagation();
          this.closePicker(true);
        } else if (event.key === "Enter" && event.target.matches("input") && !this.picksRuleCategory(picker, event.target)) {
          event.preventDefault();
          this.savePicker();
        }
      });
    },

    actions: {
      "starter-offer-review"() {
        this.openStarterOffer();
      },
      "starter-offer-close"() {
        this.closeStarterOffer();
      },
      "starter-offer-keep"() {
        this.keepStarterOffer();
      },
      "starter-offer-apply"() {
        this.applyStarterOffer();
      },
      "starter-offer-toggle-line"() {
        this.syncStarterOffer();
      },
      "starter-offer-toggle-group"(control) {
        this.starterOfferChecks(control.closest(".starter-offer-group")).forEach((box) => {
          box.checked = control.checked;
        });
        this.syncStarterOffer();
      },
      "starter-offer-collapse"(control) {
        const lines = control.closest(".starter-offer-group").querySelector(".starter-offer-lines");
        lines.hidden = !lines.hidden;
        control.setAttribute("aria-expanded", String(!lines.hidden));
      },
      "categories-show"(control) {
        this.setShow(control.dataset.show);
      },
      "category-new"(control) {
        this.toggleNewForm(control.getAttribute("aria-expanded") !== "true");
      },
      "category-new-cancel"() {
        this.toggleNewForm(false);
      },
      "category-bucket-edit"(control) {
        this.openPicker(control, "bucket");
      },
      "category-rename"(control) {
        this.openPicker(control, "rename");
      },
      "category-move"(control) {
        this.openPicker(control, "move");
      },
      "category-merge"(control) {
        this.openPicker(control, "merge");
      },
      "category-rule-add"(control) {
        this.openPicker(control, "rule");
      },
      "category-rule-edit"(control) {
        this.openPicker(control, "rule", `&ruleId=${encodeURIComponent(control.dataset.ruleId)}`);
      },
      "category-rule-move"(control) {
        this.applyRuleEdit(control.closest('[data-testid="category-picker"]'), control.dataset.rows);
      },
      "category-rule-remove"(control) {
        this.removeRule(control.closest('[data-testid="category-picker"]'));
      },
      "category-picker-cancel"() {
        this.closePicker(true);
      },
      "category-picker-save"() {
        this.savePicker();
      },
      "category-delete"(control) {
        this.deleteCategory(this.rowOf(control));
      },
      "sync-categories"() {
        this.syncCategories();
      },
      "to-sort-choose"(control) {
        this.openToSort(control);
      },
      "to-sort-cancel"() {
        this.closePicker(true);
      },
      "to-sort-save"(control) {
        this.saveToSort(control.closest('[data-testid="to-sort-picker"]'));
      },
      "category-rule-make"(control) {
        this.makeRule(control);
      },
    },

    searchSoon() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => this.apply(), SEARCH_DELAY_MS);
    },

    apply() {
      const form = document.getElementById("category-search-form");
      if (form && window.htmx) window.htmx.trigger(form, "categories-apply");
    },

    setShow(show) {
      const form = document.getElementById("category-search-form");
      if (!form) return;
      form.elements.show.value = show;
      this.apply();
    },

    foldGroupsOnPhone() {
      const results = document.getElementById("category-results");
      if (!results || results.dataset.folded === "true") return;
      results.dataset.folded = "true";
      if (!window.matchMedia(PHONE).matches) return;
      results.querySelectorAll('[data-testid="category-group"]').forEach((group, index) => {
        if (index >= OPEN_GROUPS_ON_PHONE) group.open = false;
      });
    },

    // Landing from a Transactions charge with no bucket: that category's bucket picker opens once (#1308).
    openBucketFromLink() {
      const root = this.root();
      const id = root && root.dataset.openBucket;
      if (!id || this.openedBucketFor === root) return;
      this.openedBucketFor = root;
      const pencil = root.querySelector(`[data-category-id="${id}"] [data-action="category-bucket-edit"]`);
      if (!pencil) return;
      const group = pencil.closest("details");
      if (group) group.open = true;
      pencil.scrollIntoView({ block: "center" });
      this.openPicker(pencil, "bucket");
    },

    rowOf(control) {
      return control.closest("[data-category-id]");
    },

    toggleNewForm(open) {
      const form = document.getElementById("category-new-form");
      const button = document.querySelector('[data-action="category-new"]');
      if (!form || !button) return;
      form.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      this.showError(form.querySelector('[data-testid="category-new-error"]'), "");
      if (open) {
        this.nameBucketDefault(form);
        form.querySelector('[data-testid="category-new-name"]').focus();
      } else {
        form.reset();
        button.focus();
      }
    },

    // Under a parent, fi-fore's pick is the parent's bucket; the first option says which.
    nameBucketDefault(form) {
      const parent = form.querySelector('[data-testid="category-new-parent"]');
      const option = form.querySelector('[data-testid="category-new-bucket"] option[value="default"]');
      if (!parent || !option) return;
      const buckets = JSON.parse(form.dataset.parentBuckets || "{}");
      const bucket = parent.value ? buckets[parent.value] : null;
      option.textContent = bucket ? `Same as its parent (${bucket})` : "Let fi-fore pick (assumed)";
      if (!parent.dataset.bucketBound) {
        parent.dataset.bucketBound = "true";
        parent.addEventListener("change", () => this.nameBucketDefault(form));
      }
    },

    async addCategory(form) {
      const name = form.querySelector('[data-testid="category-new-name"]').value.trim();
      const error = form.querySelector('[data-testid="category-new-error"]');
      if (!name) {
        this.showError(error, "Give the category a name.");
        return;
      }
      const parentId = form.querySelector('[data-testid="category-new-parent"]').value || null;
      const bucketValue = form.querySelector('[data-testid="category-new-bucket"]').value;
      const bucket = bucketValue === "default" ? "default" : Number(bucketValue);
      let result;
      try {
        result = await window.fetchJson("/api/categories/quick", {
          method: "POST",
          body: JSON.stringify({ name, parentId: parentId ? Number(parentId) : null, bucket }),
        });
      } catch (err) {
        this.showError(error, `Couldn't add it: ${err.message}`);
        return;
      }
      await this.reload();
      this.undoNotice(`Added ${name}.`, () => this.remove(result.categoryId), result.categoryId);
    },

    async openPicker(control, field, query = "") {
      const row = this.rowOf(control);
      if (!row) return;
      this.closePicker(false);
      const slot = row.querySelector(":scope > .category-row-picker-slot");
      let html;
      try {
        const response = await fetch(`/api/categories/${row.dataset.categoryId}/picker?field=${field}${query}`);
        if (!response.ok) throw new Error(`server returned ${response.status}`);
        html = await response.text();
      } catch (err) {
        this.undoNotice(`Couldn't open it: ${err.message}`);
        return;
      }
      slot.innerHTML = html;
      this.openPickerState = { row, field, trigger: control.closest(".row-menu")?.querySelector('[data-action="row-menu-toggle"]') || control };
      window.SelectSearchController?.init();
      const input = slot.querySelector(`${RULE_PATTERN}, input.select-search, [data-testid="category-picker-input"], [data-testid="category-picker-select"]`);
      if (input) input.focus();
    },

    closePicker(returnFocus) {
      clearTimeout(this.evidenceTimer);
      this.evidenceSeq = (this.evidenceSeq || 0) + 1;
      const state = this.openPickerState;
      this.openPickerState = null;
      document.querySelectorAll(".category-row-picker-slot").forEach((slot) => slot.replaceChildren());
      if (returnFocus && state && state.trigger.isConnected) state.trigger.focus();
    },

    async savePicker() {
      const state = this.openPickerState;
      if (!state) return;
      const { row, field } = state;
      const picker = row.querySelector('[data-testid="category-picker"]');
      if (field === "rule") {
        await this.saveRule(picker);
        return;
      }
      const value = picker.querySelector('[data-testid="category-picker-select"], [data-testid="category-picker-input"]').value;
      const id = Number(row.dataset.categoryId);
      const name = row.dataset.categoryName;
      try {
        if (field === "bucket") await this.saveBucket(id, name, value);
        else if (field === "rename") await this.saveRename(id, value);
        else if (field === "merge") await this.saveMerge(id, value, picker);
        else await this.saveMove(id, name, row.dataset.parentId, value, picker);
      } catch (err) {
        this.showError(picker.querySelector('[data-testid="category-picker-error"]'), `Not saved: ${err.message}`);
      }
    },

    // ---- To sort (#2480): a merchant's charges filed, its rule made with Always ticked ----

    openToSort(control) {
      const row = control.closest('[data-testid="to-sort-row"]');
      const template = document.getElementById("to-sort-picker");
      if (!row || !template) return;
      this.closePicker(false);
      const slot = row.querySelector(":scope > .category-row-picker-slot");
      slot.replaceChildren(template.content.cloneNode(true));
      this.openPickerState = { row, field: "to-sort", trigger: control };
      window.SelectSearchController?.init();
      const input = slot.querySelector('input.select-search, [data-testid="to-sort-category"]');
      if (input) input.focus();
    },

    // Escape closes it; Enter on the picked category files them, as the other pickers save on Enter.
    toSortKey(event, picker) {
      if (event.key === "Escape") {
        event.stopPropagation();
        this.closePicker(true);
      } else if (event.key === "Enter" && event.target.matches("select")) {
        event.preventDefault();
        this.saveToSort(picker);
      }
    },

    async saveToSort(picker) {
      if (!picker || picker.dataset.busy === "true") return;
      const row = picker.closest('[data-testid="to-sort-row"]');
      const select = picker.querySelector('[data-testid="to-sort-category"]');
      const error = picker.querySelector('[data-testid="to-sort-error"]');
      if (!select.value) {
        this.showError(error, "Pick the category to file them in.");
        return;
      }
      const categoryId = Number(select.value);
      const category = select.selectedOptions[0].textContent.trim();
      const always = row.querySelector('[data-testid="to-sort-always"]');
      const pattern = always && always.checked ? row.dataset.pattern : null;
      this.setRuleBusy(picker, true);
      let result;
      try {
        result = await window.fetchJson("/api/categories/to-sort", {
          method: "POST",
          body: JSON.stringify({ categoryId, ids: JSON.parse(row.dataset.ids), pattern }),
        });
      } catch (err) {
        this.setRuleBusy(picker, false);
        this.showError(error, `Not filed: ${err.message}`);
        return;
      }
      const sorted = result.data;
      await this.reload();
      this.undoNotice(
        this.sortWords(sorted, category, pattern),
        () => window.fetchJson("/api/categories/to-sort/undo", { method: "POST", body: JSON.stringify({ categoryId, undo: sorted.undo }) }).then(() => this.reload()),
        null,
        null,
        '[data-testid="to-sort"], [data-testid="categories-show"]',
      );
    },

    // A rule already made for the merchant is reused, not made again, so only a new rule earns the "file there too".
    sortWords(sorted, category, pattern) {
      const filed = `Filed ${sorted.filed} ${sorted.filed === 1 ? "charge" : "charges"} in ${category}.`;
      if (!pattern || sorted.undo.ruleId === null) return filed;
      const more = sorted.changed > 0 ? ` It also filed ${sorted.changed} more.` : "";
      return `${filed} New ${pattern} charges file there too.${more}`;
    },

    // One click makes the rule a merchant's charges already follow; the notice's Undo takes it back.
    async makeRule(control) {
      const row = this.rowOf(control);
      if (!row || control.disabled) return;
      const categoryId = Number(row.dataset.categoryId);
      const pattern = control.dataset.pattern;
      control.disabled = true;
      let result;
      try {
        result = await window.fetchJson("/api/category-rules", { method: "POST", body: JSON.stringify({ pattern, categoryId }) });
      } catch (err) {
        control.disabled = false;
        this.undoNotice(`No rule made: ${err.message}`, null, categoryId);
        return;
      }
      const saved = result.data;
      await this.reload();
      this.undoNotice(`Rule made: ${pattern} files into ${row.dataset.categoryName}.`, () => this.postRule(`/api/category-rules/${saved.ruleId}/undo`), categoryId);
    },

    // ---- A rule, on the category it files into (#2479) ----

    rulePattern(picker) {
      return picker.querySelector(RULE_PATTERN).value.trim();
    },

    // An edit can file the rule elsewhere; a new rule files into the row's category.
    ruleCategoryId(picker) {
      const select = picker.querySelector(RULE_CATEGORY);
      return Number(select ? select.value : picker.dataset.categoryId);
    },

    ruleCategoryName(picker) {
      const select = picker.querySelector(RULE_CATEGORY);
      return select ? select.selectedOptions[0].textContent.trim() : picker.dataset.categoryName;
    },

    // Each keystroke invalidates a count in flight; only the latest pattern may write the evidence.
    evidenceSoon(picker) {
      if (!picker) return;
      clearTimeout(this.evidenceTimer);
      this.evidenceSeq = (this.evidenceSeq || 0) + 1;
      picker.querySelector('[data-testid="category-rule-move"]').hidden = true;
      this.showError(picker.querySelector('[data-testid="category-picker-error"]'), "");
      if (!this.rulePattern(picker)) {
        picker.querySelector('[data-testid="category-rule-evidence"]').textContent = EVIDENCE_PROMPT;
        return;
      }
      this.evidenceTimer = setTimeout(() => this.loadEvidence(picker), EVIDENCE_DELAY_MS);
    },

    async loadEvidence(picker) {
      const seq = ++this.evidenceSeq;
      const params = new URLSearchParams({ pattern: this.rulePattern(picker), categoryId: String(this.ruleCategoryId(picker)) });
      if (picker.dataset.ruleId) params.set("ruleId", picker.dataset.ruleId);
      const line = picker.querySelector('[data-testid="category-rule-evidence"]');
      try {
        const result = await window.fetchJson(`/api/category-rules/evidence?${params}`);
        if (seq !== this.evidenceSeq || !picker.isConnected) return;
        line.innerHTML = result.data.html;
      } catch (err) {
        if (seq !== this.evidenceSeq || !picker.isConnected) return;
        // A count for an older pattern would mislead; Save still reports its own errors.
        line.textContent = `Couldn't count the matches: ${err.message}`;
      }
    },

    async saveRule(picker) {
      if (picker.dataset.busy === "true") return;
      const error = picker.querySelector('[data-testid="category-picker-error"]');
      if (!this.rulePattern(picker)) {
        this.showError(error, EVIDENCE_PROMPT);
        return;
      }
      try {
        if (picker.dataset.ruleId) await this.saveRuleEdit(picker);
        else await this.addRule(picker);
      } catch (err) {
        this.setRuleBusy(picker, false);
        this.showError(error, `Not saved: ${err.message}`);
      }
    },

    // Enter in a rule's Files into search picks the category, so its evidence shows before Save.
    picksRuleCategory(picker, input) {
      return picker.dataset.field === "rule" && input.matches(".select-search");
    },

    setRuleBusy(picker, busy) {
      if (!picker.isConnected) return;
      picker.dataset.busy = String(busy);
      picker.classList.toggle("htmx-request", busy);
      picker.querySelectorAll("button").forEach((button) => (button.disabled = busy));
    },

    async addRule(picker) {
      const categoryId = Number(picker.dataset.categoryId);
      this.setRuleBusy(picker, true);
      const result = await window.fetchJson("/api/category-rules", {
        method: "POST",
        body: JSON.stringify({ pattern: this.rulePattern(picker), categoryId }),
      });
      const saved = result.data;
      await this.reload();
      const words = saved.changed > 0 ? `Rule saved. ${saved.changed} changed.` : "Rule saved.";
      const budget = saved.budget;
      this.undoNotice(
        budget ? `${words} ${budget.sentence}` : words,
        () => this.postRule(`/api/category-rules/${saved.ruleId}/undo`),
        categoryId,
        null,
        null,
        budget && budget.canSet ? { label: "Set a budget", onClick: () => this.openBudget(budget) } : null,
      );
    },

    // A changed pattern moves nothing: ask only when just the category changes and rows would move (#770).
    async saveRuleEdit(picker) {
      const params = new URLSearchParams({ pattern: this.rulePattern(picker), categoryId: String(this.ruleCategoryId(picker)) });
      this.setRuleBusy(picker, true);
      const result = await window.fetchJson(`/api/category-rules/${picker.dataset.ruleId}/move-count?${params}`);
      this.setRuleBusy(picker, false);
      const count = result.data.count;
      if (count === 0) {
        await this.applyRuleEdit(picker, "keep");
        return;
      }
      const ask = picker.querySelector('[data-testid="category-rule-move"]');
      ask.querySelector('[data-testid="category-rule-move-question"]').textContent =
        `Change ${count} ${count === 1 ? "charge" : "charges"} from ${picker.dataset.categoryName} to ${this.ruleCategoryName(picker)}?`;
      ask.hidden = false;
      ask.querySelector('[data-testid="category-rule-move-yes"]').focus();
    },

    async applyRuleEdit(picker, rows) {
      if (!picker || picker.dataset.busy === "true") return;
      const categoryId = this.ruleCategoryId(picker);
      this.setRuleBusy(picker, true);
      let result;
      try {
        result = await window.fetchJson(`/api/category-rules/${picker.dataset.ruleId}`, {
          method: "PATCH",
          body: JSON.stringify({ pattern: this.rulePattern(picker), categoryId, rows }),
        });
      } catch (err) {
        this.setRuleBusy(picker, false);
        this.showError(picker.querySelector('[data-testid="category-picker-error"]'), `Not saved: ${err.message}`);
        return;
      }
      const edited = result.data;
      await this.reload();
      this.undoNotice(
        edited.moved > 0 ? `Rule updated. ${edited.moved} changed.` : "Rule updated.",
        () => this.postRule(`/api/category-rules/${edited.ruleId}/undo`, edited.previous),
        categoryId,
      );
    },

    // Acts at once; the notice's Undo is the way back (UX.md › Destructive or bulk action).
    async removeRule(picker) {
      if (!picker || picker.dataset.busy === "true") return;
      const pattern = picker.dataset.pattern;
      const categoryId = Number(picker.dataset.categoryId);
      this.setRuleBusy(picker, true);
      let result;
      try {
        result = await window.fetchJson(`/api/category-rules/${picker.dataset.ruleId}`, { method: "DELETE" });
      } catch (err) {
        this.setRuleBusy(picker, false);
        this.showError(picker.querySelector('[data-testid="category-picker-error"]'), `Not removed: ${err.message}`);
        return;
      }
      const kept = result.data.kept;
      await this.reload();
      this.undoNotice(
        `Rule removed. ${kept} ${kept === 1 ? "charge keeps its category" : "charges keep their category"}.`,
        () => this.postRule("/api/category-rules/restore", { pattern, categoryId }),
        categoryId,
      );
    },

    postRule(url, body) {
      const init = { method: "POST" };
      if (body) init.body = JSON.stringify(body);
      return window.fetchJson(url, init).then(() => this.reload());
    },

    // The saved rule's category has no budget: the budget dialog opens over the page (#1185).
    openBudget(budget) {
      const opener = document.createElement("button");
      opener.dataset.category = budget.category;
      opener.dataset.month = budget.month;
      window.CategoryViewController?.openBudget(opener);
    },

    putBucket(id, ruleCategoryId, assumed) {
      return window.fetchJson(`/api/categories/${id}/bucket`, {
        method: "PUT",
        body: JSON.stringify({ ruleCategoryId, assumed }),
      });
    },

    async saveBucket(id, name, value) {
      const result = await this.putBucket(id, value ? Number(value) : null, false);
      const change = result.data;
      await this.reload();
      const words = change.bucket
        ? `${name} now counts toward ${change.bucket} · ${change.charges} ${change.charges === 1 ? "charge" : "charges"}.`
        : `${name} has no bucket of its own now.`;
      const previous = change.previous;
      this.undoNotice(words, () => this.putBucket(id, previous ? previous.ruleCategoryId : null, previous ? previous.assumed : false).then(() => this.reload()), id, "category-bucket-button");
    },

    async saveRename(id, name) {
      await window.fetchJson(`/api/categories/${id}/rename`, { method: "POST", body: JSON.stringify({ name }) });
      await this.reload();
      this.focusRow(id);
    },

    move(id, parentId) {
      return window.fetchJson(`/api/categories/${id}/move`, { method: "POST", body: JSON.stringify({ parentId }) });
    },

    async saveMove(id, name, oldParent, value, picker) {
      const parentId = value ? Number(value) : null;
      await this.move(id, parentId);
      const select = picker.querySelector('[data-testid="category-picker-select"]');
      const under = parentId ? select.selectedOptions[0].textContent.trim() : "the top level";
      await this.reload();
      this.undoNotice(`Moved ${name} under ${under}.`, () => this.move(id, oldParent ? Number(oldParent) : null).then(() => this.reload()), id);
    },

    async saveMerge(id, value, picker) {
      if (!value) {
        this.showError(picker.querySelector('[data-testid="category-picker-error"]'), "Pick the category to merge it into.");
        return;
      }
      const choice = picker.querySelector('input[name="category-merge-children"]:checked');
      const result = await window.fetchJson(`/api/categories/${id}/merge`, {
        method: "POST",
        body: JSON.stringify({ targetId: Number(value), children: choice ? choice.value : "target" }),
      });
      const merged = result.data;
      await this.reload();
      this.undoNotice(
        this.mergeWords(merged),
        () => window.fetchJson("/api/categories/merge/undo", { method: "POST", body: JSON.stringify(merged.undo) }).then(() => this.reload()),
        merged.undo.targetId,
      );
    },

    // "Merged Coffee into Restaurants · 12 charges, 1 plan line, 1 rule moved" (#2478).
    mergeWords(merged) {
      const count = (n, one, many) => (n > 0 ? `${n} ${n === 1 ? one : many}` : null);
      const { charges, planItems, rules, children } = merged.counts;
      const moved = [
        count(charges, "charge", "charges"),
        count(planItems, "plan line", "plan lines"),
        count(rules, "rule", "rules"),
        count(children, "category", "categories"),
      ].filter(Boolean);
      const head = `Merged ${merged.sourceName} into ${merged.targetName}`;
      return moved.length > 0 ? `${head} · ${moved.join(", ")} moved` : `${head}.`;
    },

    async deleteCategory(row) {
      if (!row) return;
      const id = row.dataset.categoryId;
      const name = row.dataset.categoryName;
      const near = this.neighbourSelector(row);
      let result;
      try {
        result = await window.fetchJson(`/api/categories/${id}`, { method: "DELETE" });
      } catch (err) {
        this.undoNotice(`${name} wasn't deleted: ${err.message}`, null, null, null, `[data-category-id="${id}"] .category-row-picker-slot`);
        return;
      }
      await this.reload();
      const deleted = result.data.deleted;
      this.undoNotice(
        `Deleted ${name}.`,
        () => window.fetchJson("/api/categories/restore", { method: "POST", body: JSON.stringify(deleted) }).then(() => this.reload()),
        null,
        null,
        near,
      );
    },

    // Where a deleted row's notice goes once the row is gone: the row above it, else its group's header.
    neighbourSelector(row) {
      const above = row.previousElementSibling;
      if (above && above.dataset.categoryId) return `[data-category-id="${above.dataset.categoryId}"] .category-row-picker-slot`;
      const group = row.closest('[data-testid="category-group"]');
      return group ? `[data-testid="category-group"][data-group="${CSS.escape(group.dataset.group)}"] > summary` : null;
    },

    async remove(id) {
      await window.fetchJson(`/api/categories/${id}`, { method: "DELETE" });
      await this.reload();
    },

    async syncCategories() {
      let result;
      try {
        result = await window.fetchJson("/api/categories/sync", { method: "POST" });
      } catch (err) {
        this.showAlert("error", `Nothing was synced: ${err.message}`, "categories-sync-result");
        return;
      }
      await this.reload();
      this.showAlert("success", result.data.message, "categories-sync-result");
    },

    // Every write reloads the page at its own Show and search, so the answer card and counts follow.
    reload() {
      const results = document.getElementById("category-results");
      const url = (results && results.dataset.reloadUrl) || "/api/categories";
      if (!this.hasHtmx()) {
        window.location.href = url;
        return Promise.resolve();
      }
      return window.htmx.ajax("GET", url, { target: "#main", swap: "innerHTML" });
    },

    focusRow(id, testId) {
      const row = document.querySelector(`[data-category-id="${id}"]`);
      if (!row) return null;
      this.unfoldGroupOf(row);
      const target = (testId && row.querySelector(`[data-testid="${testId}"]`)) || row.querySelector('[data-action="row-menu-toggle"]');
      if (target) target.focus();
      return target;
    },

    undoNotice(message, onUndo, focusId, focusTestId, nearSelector, action) {
      const anchor = this.noticeAnchor(focusId, nearSelector);
      if (!anchor) return;
      if (!onUndo || !window.UndoNotice) {
        this.showAlert("error", message, "categories-error", anchor);
        return;
      }
      const undo = () => Promise.resolve(onUndo()).catch((err) => this.showAlert("error", `Undo didn't work: ${err.message}`, "categories-error", anchor.isConnected ? anchor : undefined));
      window.UndoNotice.show({ anchor, message, onUndo: undo, focus: !focusId, action: action || undefined });
      if (focusId) this.focusRow(focusId, focusTestId);
    },

    // Beside the row it's about, so a notice far down the list is seen; the search bar otherwise.
    noticeAnchor(focusId, nearSelector) {
      const row = focusId && document.querySelector(`[data-category-id="${focusId}"] .category-row-picker-slot`);
      const anchor = row || (nearSelector && document.querySelector(nearSelector)) || document.getElementById("category-search-form");
      this.unfoldGroupOf(anchor);
      return anchor;
    },

    // A reload folds phone groups again; the one just changed stays open.
    unfoldGroupOf(element) {
      const group = element && element.closest("details.category-group");
      if (group) group.open = true;
    },

    showAlert(type, text, testId, anchor = document.getElementById("category-search-form")) {
      if (!anchor) return;
      document.querySelectorAll(`[data-testid="${testId}"]`).forEach((el) => el.remove());
      const alert = document.createElement("div");
      alert.className = `alert alert-${type}`;
      alert.dataset.testid = testId;
      alert.setAttribute("role", type === "error" ? "alert" : "status");
      alert.textContent = text;
      anchor.after(alert);
    },

    showError(element, text) {
      if (!element) return;
      element.textContent = text;
      element.hidden = !text;
    },

    starterOfferModal() {
      return document.getElementById("starter-offer-modal");
    },

    starterOfferChecks(scope) {
      return Array.from(scope.querySelectorAll('input[data-action="starter-offer-toggle-line"]'));
    },

    openStarterOffer() {
      const modal = this.starterOfferModal();
      if (!modal) return;
      modal.classList.add("active");
      // On a phone the optional additions start folded so the pinned Apply is not buried.
      const additions = modal.querySelector('[data-group="add"] [data-action="starter-offer-collapse"]');
      if (additions && window.matchMedia("(max-width: 767px)").matches) {
        const lines = additions.closest(".starter-offer-group").querySelector(".starter-offer-lines");
        lines.hidden = true;
        additions.setAttribute("aria-expanded", "false");
      }
      this.syncStarterOffer();
    },

    closeStarterOffer() {
      const modal = this.starterOfferModal();
      if (modal) modal.classList.remove("active");
    },

    // Group boxes show all, none or mixed; Apply carries the count and says why it is off at zero.
    syncStarterOffer() {
      const modal = this.starterOfferModal();
      if (!modal) return;
      modal.querySelectorAll(".starter-offer-group").forEach((group) => {
        const boxes = this.starterOfferChecks(group);
        const checked = boxes.filter((box) => box.checked).length;
        const groupBox = group.querySelector('[data-action="starter-offer-toggle-group"]');
        groupBox.checked = checked === boxes.length;
        groupBox.indeterminate = checked > 0 && checked < boxes.length;
      });
      const count = this.starterOfferChecks(modal).filter((box) => box.checked).length;
      const apply = modal.querySelector('[data-testid="starter-offer-apply"]');
      apply.textContent = `Apply ${count} ${count === 1 ? "change" : "changes"}`;
      apply.disabled = count === 0;
      modal.querySelector('[data-testid="starter-offer-apply-disabled-reason"]').hidden = count > 0;
    },

    async postStarterOffer(path, body) {
      const response = await fetch(`/api/categories/starter-offer/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },

    showStarterOfferAlert(parent, type, text, testId) {
      const alert = document.createElement("div");
      alert.className = `alert alert-${type}`;
      alert.dataset.testid = testId;
      alert.setAttribute("role", type === "error" ? "alert" : "status");
      alert.textContent = text;
      parent.prepend(alert);
    },

    async keepStarterOffer() {
      try {
        await this.postStarterOffer("keep");
      } catch (err) {
        console.error("Keep starter categories failed:", err);
        const notice = document.querySelector('[data-testid="starter-offer-notice"]');
        if (notice && !notice.querySelector('[data-testid="starter-offer-result"]')) {
          this.showStarterOfferAlert(notice, "error", "Nothing was saved. Try again.", "starter-offer-result");
        }
        return;
      }
      await this.reload();
    },

    async applyStarterOffer() {
      const modal = this.starterOfferModal();
      const apply = modal && modal.querySelector('[data-testid="starter-offer-apply"]');
      if (!apply || apply.disabled) return;
      const keys = this.starterOfferChecks(modal)
        .filter((box) => box.checked)
        .map((box) => box.dataset.lineKey);
      apply.disabled = true;
      let outcome;
      try {
        const result = await this.postStarterOffer("apply", { keys });
        outcome = result.data || result;
      } catch (err) {
        console.error("Apply starter categories failed:", err);
        modal.querySelectorAll('[data-testid="starter-offer-result"]').forEach((el) => el.remove());
        this.showStarterOfferAlert(
          modal.querySelector(".starter-offer-body"),
          "error",
          "Nothing was changed. Try again.",
          "starter-offer-result",
        );
        apply.disabled = false;
        return;
      }
      this.closeStarterOffer();
      await this.reload();
      this.showStarterOfferResult(outcome);
    },

    showStarterOfferResult(outcome) {
      const content = document.getElementById("category-content");
      if (!content) return;
      const applied = outcome.applied || [];
      const skipped = outcome.skipped || [];
      if (skipped.length > 0) {
        const reasons = skipped.map((skip) => skip.reason).join("; ");
        this.showStarterOfferAlert(content, "info", `${skipped.length} skipped: ${reasons}`, "starter-offer-skipped-result");
      }
      const added = applied.filter((line) => line.kind === "add").length;
      const updated = applied.length - added;
      const noun = (count) => `${count} ${count === 1 ? "category" : "categories"}`;
      let text = "Nothing needed changing.";
      if (updated > 0 && added > 0) text = `Updated ${noun(updated)} and added ${added}.`;
      else if (updated > 0) text = `Updated ${noun(updated)}.`;
      else if (added > 0) text = `Added ${noun(added)}.`;
      if (updated > 0) text += " Your transactions, plan items and rules came along.";
      this.showStarterOfferAlert(content, "success", text, "starter-offer-result");
    },

    hasHtmx() {
      return typeof window.htmx !== "undefined" && Boolean(window.htmx.ajax);
    },
  };

  window.CategoryEditController = CategoryEditController;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => CategoryEditController.init());
  } else {
    CategoryEditController.init();
  }
  document.addEventListener("htmx:afterSwap", () => CategoryEditController.init());
})();
