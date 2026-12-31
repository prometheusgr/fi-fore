const NavController = {
  initialized: false,
  bound: false,

  init() {
    if (!this.bound) {
      this.bindEvents();
      this.bound = true;
    }
    this.initialized = true;
  },

  bindEvents() {
    document.addEventListener("click", (event) => this.onClick(event), true);
    document.addEventListener("keydown", (event) => this.onKeydown(event));
  },

  openImportWindowLink(event, target) {
    const link = target && target.closest("[data-import-window-url]");
    if (!link || !(window.electronAPI && window.electronAPI.openImportWindow)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.electronAPI.openImportWindow(link.getAttribute("data-import-window-url"));
    if (this.isMoreOpen()) this.closeAllMore();
    return true;
  },

  onClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (this.openImportWindowLink(event, target)) return;
    const trigger = target && target.closest("[data-action]");
    const action = trigger && trigger.getAttribute("data-action");

    if (action === "toggle-nav-more") {
      const toggle = trigger;
      const menuId = toggle.getAttribute("aria-controls");
      const menu = menuId && document.getElementById(menuId);
      if (!menu) return;
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      menu.hidden = !open;
      return;
    }
    if (action === "open-import-window") {
      if (window.electronAPI && window.electronAPI.openImportWindow) {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.electronAPI.openImportWindow();
        this.closeAllMore();
      }
      return;
    }
    const insideMenu = target && target.closest(".nav-more-menu a");
    if (this.isMoreOpen() && (insideMenu || !(target && target.closest(".nav-more")))) {
      this.closeAllMore();
    }
  },

  onKeydown(event) {
    if (event.key === "Escape") {
      const openToggle = this.findOpenToggle();
      if (openToggle) {
        const menuId = openToggle.getAttribute("aria-controls");
        const menu = menuId && document.getElementById(menuId);
        if (menu) {
          openToggle.setAttribute("aria-expanded", "false");
          menu.hidden = true;
        }
        openToggle.focus();
      }
    }
  },

  findOpenToggle() {
    const toggles = document.querySelectorAll('[data-testid="nav-more-toggle"]');
    for (const t of toggles) {
      if (t.getAttribute("aria-expanded") === "true") return t;
    }
    return null;
  },

  isMoreOpen() {
    return !!this.findOpenToggle();
  },

  closeAllMore() {
    const toggles = document.querySelectorAll('[data-testid="nav-more-toggle"]');
    for (const t of toggles) {
      t.setAttribute("aria-expanded", "false");
      const menuId = t.getAttribute("aria-controls");
      const menu = menuId && document.getElementById(menuId);
      if (menu) menu.hidden = true;
    }
  },
};

window.NavController = NavController;

document.addEventListener("DOMContentLoaded", () => NavController.init());
document.addEventListener("htmx:afterSwap", () => NavController.init());
