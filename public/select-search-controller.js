/** Type-to-filter box above any <select data-searchable>; data-searchable="list" also shows the options as an open list */

(function () {
  if (window.SelectSearchController) {
    window.SelectSearchController.init();
    return;
  }

  const SELECTOR = "select[data-searchable]";
  // Enough rows to show a parent with a few children without pushing the row's buttons off a phone screen.
  const LIST_ROWS = 8;
  const PATH_SEPARATOR = " > ";

  // A history restore brings back the select and its box with no listeners, so bound selects are tracked by identity.
  const bound = new WeakSet();

  const SelectSearchController = {
    init() {
      document.querySelectorAll(SELECTOR).forEach((select) => {
        if (bound.has(select)) return;
        bound.add(select);
        if (select.dataset.searchable === "list") select.size = LIST_ROWS;
        this.bindSearchBox(select);
      });
    },

    bindSearchBox(select) {
      const restored = select.previousElementSibling;
      const input = restored?.matches("input.select-search") ? restored : this.createSearchBox(select);
      input.addEventListener("input", () => this.filter(select, input.value));
      input.addEventListener("keydown", (event) => this.onKeydown(event, select, input));
    },

    createSearchBox(select) {
      const input = document.createElement("input");
      input.type = "search";
      input.className = "form-input select-search";
      input.placeholder = "Type to filter…";
      input.setAttribute("aria-label", "Type to filter the list below");
      input.setAttribute("data-testid", "select-search-input");
      select.before(input);
      return input;
    },

    // The empty-value choice (All / placeholder) and the current pick stay, so the select never loses its state.
    isKept(option) {
      return option.value === "" || option.selected;
    },

    // Matches on the category path (data-path) when there is one, so a parent's name finds its children.
    searchText(option) {
      return (option.dataset.path || option.text).toLowerCase();
    },

    // A matching child keeps its parents shown, so the hierarchy still reads.
    shownPaths(select, query) {
      const shown = new Set();
      for (const option of select.options) {
        const path = option.dataset.path;
        if (!path || !this.searchText(option).includes(query)) continue;
        const parts = path.split(PATH_SEPARATOR);
        parts.forEach((_, index) => shown.add(parts.slice(0, index + 1).join(PATH_SEPARATOR)));
      }
      return shown;
    },

    filter(select, text) {
      const query = text.trim().toLowerCase();
      const ancestors = query === "" ? new Set() : this.shownPaths(select, query);
      for (const option of select.options) {
        const matches = this.searchText(option).includes(query) || ancestors.has(option.dataset.path);
        option.hidden = query !== "" && !this.isKept(option) && !matches;
      }
    },

    // A real match beats the kept current pick and parents shown only for context.
    firstMatch(select, query) {
      const choices = Array.from(select.options).filter((option) => !option.hidden && option.value !== "");
      return choices.find((option) => this.searchText(option).includes(query)) ?? choices[0];
    },

    onKeydown(event, select, input) {
      if (event.key === "Escape") {
        input.value = "";
        this.filter(select, "");
        return;
      }
      if (event.key !== "Enter") return;
      event.preventDefault();
      const match = this.firstMatch(select, input.value.trim().toLowerCase());
      if (!match) return;
      select.value = match.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    },
  };

  window.SelectSearchController = SelectSearchController;

  document.addEventListener("DOMContentLoaded", () => SelectSearchController.init());
  document.addEventListener("htmx:afterSwap", () => SelectSearchController.init());
  document.addEventListener("htmx:historyRestore", () => SelectSearchController.init());
  SelectSearchController.init();
})();
