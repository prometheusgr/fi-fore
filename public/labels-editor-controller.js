/** Label chip editors (#1141): Enter or comma adds a label, × removes one, the field suggests the household's labels */
(function () {
  if (window.LabelsEditor) {
    window.LabelsEditor.init();
    return;
  }

  const EDITOR = "[data-labels-editor]";
  const INPUT = "[data-labels-input]";
  const SUGGESTIONS_ID = "label-suggestions";
  const ADD_KEYS = ["Enter", ","];

  const clean = (name) => String(name).normalize("NFC").trim().replace(/\s+/g, " ");
  const keyOf = (name) => clean(name).toLowerCase();

  function chipItem(name) {
    const item = document.createElement("li");
    const chip = document.createElement("span");
    chip.className = "label-chip";
    chip.textContent = name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "label-chip-remove";
    remove.dataset.action = "remove-label";
    remove.dataset.label = name;
    remove.setAttribute("aria-label", `Remove label ${name}`);
    remove.textContent = "×";
    chip.append(remove);
    item.append(chip);
    return item;
  }

  const LabelsEditor = {
    documentEventsBound: false,
    suggestions: [],
    loading: null,

    init() {
      if (this.documentEventsBound) return;
      this.documentEventsBound = true;
      document.addEventListener("keydown", (event) => this.handleKeydown(event));
      document.addEventListener("click", (event) => {
        const remove = event.target.closest && event.target.closest(`${EDITOR} [data-action="remove-label"]`);
        if (remove) this.remove(remove.closest(EDITOR), remove.dataset.label);
      });
      document.addEventListener("focusin", (event) => {
        if (event.target.matches && event.target.matches(INPUT)) this.loadSuggestions();
      });
    },

    handleKeydown(event) {
      const input = event.target.matches && event.target.matches(INPUT) ? event.target : null;
      if (!input || !ADD_KEYS.includes(event.key)) return;
      // An empty field lets Enter through, so the form or picker can save.
      if (event.key === "Enter" && clean(input.value) === "") return;
      event.preventDefault();
      this.commit(input.closest(EDITOR));
    },

    values(editor) {
      return [...editor.querySelectorAll('[data-action="remove-label"]')].map((button) => button.dataset.label);
    },

    set(editor, names) {
      const list = editor.querySelector("[data-labels-chips]");
      list.replaceChildren(...names.map(chipItem));
      editor.querySelector(INPUT).value = "";
      this.sync(editor);
    },

    /** Shows names that arrived late, keeping chips added and text typed while waiting. */
    load(editor, names) {
      const input = editor.querySelector(INPUT);
      const pending = this.values(editor);
      const typed = input.value;
      this.set(editor, names);
      pending.forEach((name) => this.add(editor, name));
      input.value = typed;
    },

    /** Adds what is typed in the field, split on commas; Save calls it so a typed label is never lost. */
    commit(editor) {
      const input = editor.querySelector(INPUT);
      const typed = input.value.split(",").map(clean).filter(Boolean);
      input.value = "";
      typed.forEach((name) => this.add(editor, name));
    },

    add(editor, name) {
      const known = this.values(editor).map(keyOf);
      if (known.includes(keyOf(name))) return;
      const spelling = this.suggestions.find((existing) => keyOf(existing) === keyOf(name)) || name;
      editor.querySelector("[data-labels-chips]").append(chipItem(spelling));
      this.sync(editor);
    },

    remove(editor, name) {
      const button = [...editor.querySelectorAll('[data-action="remove-label"]')].find((b) => b.dataset.label === name);
      if (button) button.closest("li").remove();
      this.sync(editor);
      editor.querySelector(INPUT).focus();
    },

    sync(editor) {
      editor.querySelector("[data-labels-value]").value = JSON.stringify(this.values(editor));
    },

    // Fetched on each focus, so a label added on another row is offered too.
    loadSuggestions() {
      if (this.loading) return this.loading;
      this.loading = window
        .fetchJson("/api/labels")
        .then((result) => {
          this.suggestions = result.data.labels.map((label) => label.name);
          this.renderSuggestions();
        })
        .catch((error) => console.error("Error loading labels:", error))
        .finally(() => {
          this.loading = null;
        });
      return this.loading;
    },

    renderSuggestions() {
      let list = document.getElementById(SUGGESTIONS_ID);
      if (!list) {
        list = document.createElement("datalist");
        list.id = SUGGESTIONS_ID;
        document.body.append(list);
      }
      list.replaceChildren(...this.suggestions.map((name) => new Option(name, name)));
    },
  };

  window.LabelsEditor = LabelsEditor;

  document.addEventListener("DOMContentLoaded", () => LabelsEditor.init());
  document.addEventListener("htmx:afterSwap", () => LabelsEditor.init());
  LabelsEditor.init();
})();
