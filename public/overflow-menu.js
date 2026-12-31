/** One overflow menu (#2394): a [data-overflow-menu] root holding a button[aria-haspopup="menu"] and a [role="menu"] list of [role="menuitem"]s. Opens on the first item, arrows move, Escape and Tab close onto the button, a click outside closes. */
(function () {
  if (window.OverflowMenu) return;

  const OverflowMenu = {
    ROOT: "[data-overflow-menu]",
    TOGGLE: '[aria-haspopup="menu"]',
    LIST: '[role="menu"]',
    ITEM: '[role="menuitem"]',
    FLIPPED: "row-menu-list-up",
    documentBound: false,

    init() {
      if (this.documentBound) return;
      this.documentBound = true;
      // Capture: the menu closes onto its button before the item's own action opens a dialog that returns focus there.
      document.addEventListener("click", (event) => this.onItemClick(event), true);
      document.addEventListener("click", (event) => this.onClick(event));
      document.addEventListener("keydown", (event) => this.onKeydown(event));
    },

    parts(menu) {
      return { toggle: menu.querySelector(this.TOGGLE), list: menu.querySelector(this.LIST) };
    },

    items(menu) {
      return [...menu.querySelectorAll(this.ITEM)];
    },

    openMenus() {
      return [...document.querySelectorAll(this.ROOT)].filter((menu) => this.parts(menu).list?.hidden === false);
    },

    open(menu) {
      this.openMenus().forEach((other) => this.close(other));
      const { toggle, list } = this.parts(menu);
      list.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      this.flipIfClipped(toggle, list);
      this.items(menu)[0]?.focus();
    },

    // The floor is the phone bottom bar when shown, else the viewport; the menu flips up only when there is room above.
    flipIfClipped(toggle, list) {
      list.classList.remove(this.FLIPPED);
      if (getComputedStyle(list).position !== "absolute") return;
      const bar = document.querySelector(".nav-bottom-bar");
      const barTop = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().top : Infinity;
      const floor = Math.min(window.innerHeight, barTop);
      const rect = list.getBoundingClientRect();
      if (rect.bottom > floor && toggle.getBoundingClientRect().top >= rect.height) list.classList.add(this.FLIPPED);
    },

    close(menu, { focus = false } = {}) {
      const { toggle, list } = this.parts(menu);
      if (list.hidden) return;
      list.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      if (focus) toggle.focus();
    },

    toggle(menu) {
      if (this.parts(menu).list.hidden) this.open(menu);
      else this.close(menu, { focus: true });
    },

    onItemClick(event) {
      const item = event.target.closest && event.target.closest(`${this.ROOT} ${this.ITEM}`);
      if (item) this.close(item.closest(this.ROOT), { focus: true });
    },

    onClick(event) {
      const toggle = event.target.closest && event.target.closest(`${this.ROOT} ${this.TOGGLE}`);
      if (toggle) return this.toggle(toggle.closest(this.ROOT));
      this.openMenus().forEach((menu) => {
        if (!menu.contains(event.target)) this.close(menu);
      });
    },

    onKeydown(event) {
      const menu = event.target.closest && event.target.closest(this.ROOT);
      if (!menu || this.parts(menu).list.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        this.close(menu, { focus: true });
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        this.step(menu, event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Tab") {
        // Tab moves on from the button, not from an item that just hid.
        this.close(menu, { focus: true });
      }
    },

    step(menu, by) {
      const items = this.items(menu);
      const at = items.indexOf(document.activeElement);
      items[(at + by + items.length) % items.length]?.focus();
    },
  };

  window.OverflowMenu = OverflowMenu;
  OverflowMenu.init();
})();
