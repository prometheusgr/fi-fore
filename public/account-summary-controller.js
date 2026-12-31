// Long enough to cross from a row to its card beside the panel, short enough to feel like leaving.
const CARD_CLOSE_DELAY_MS = 200;
// The card's gap from the panel and from the window's edges.
const CARD_EDGE_PX = 8;
const HOUR_MS = 60 * 60 * 1000;

const AccountSummaryController = {
  initialized: false,
  openItem: null,
  escapedItem: null,
  lastPointerType: "",
  openAtPointerDown: null,
  clickedCard: null,
  pendingItem: null,
  closeTimer: null,
  globalBound: false,
  openGroups: new Set(),
  lastPanelHtml: "",

  init() {
    if (!this.globalBound) {
      this.bindGlobalEvents();
      this.globalBound = true;
    }
    this.panels().forEach((root) => this.bindPanel(root));
    this.initialized = true;
  },

  // The panel copy and the phone More-menu copy share open groups and the last totals.
  panels() {
    return Array.from(document.querySelectorAll('[data-controller="account-summary"]'));
  },

  // A mutation anywhere (import, sync, reconcile) may move a balance; the panel listens for this event.
  bindGlobalEvents() {
    document.addEventListener("htmx:afterRequest", (event) => {
      const detail = event.detail || {};
      const verb = detail.requestConfig && detail.requestConfig.verb;
      if (!detail.successful || !verb || verb.toLowerCase() === "get") return;
      if (window.htmx) window.htmx.trigger(document.body, "fifore:balances-changed");
    });
    // A hover card must close on Escape wherever focus is (WCAG 1.4.13); window capture so it closes before the More menu does.
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || !this.isCardShown()) return;
        // Escape meant for a widget elsewhere still reaches it; only the card's own Escape stops here.
        const item = this.openItem;
        if (item.contains(document.activeElement) || item.closest(".nav-more-menu")) event.stopPropagation();
        this.onEscape();
      },
      true,
    );
    // Window capture: runs before the nav's handler that closes More on a link tap, and htmx's on the flag.
    window.addEventListener("click", (event) => this.onCardTap(event), true);
    // A fixed card follows its row when the page or the sidebar scrolls, or the window resizes.
    const follow = () => {
      if (this.isCardShown()) this.placeCard(this.openItem);
    };
    window.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    // A tap outside the open card closes it on a phone.
    document.addEventListener("click", (event) => {
      if (this.openItem && !(event.target instanceof Node && this.openItem.contains(event.target))) this.closeCard();
    });
  },

  bindPanel(root) {
    if (!root || root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    // Panel only: show the last totals while fresh ones load; the closed More copy stays empty.
    if (!root.firstElementChild && this.lastPanelHtml && root.closest(".nav-account-summary")) {
      root.innerHTML = this.lastPanelHtml;
      this.restoreOpenGroups(root);
    }
    root.addEventListener("pointerdown", (event) => {
      this.lastPointerType = event.pointerType;
      this.openAtPointerDown = this.isCardShown() ? this.openItem : null;
    });
    root.addEventListener("pointerover", (event) => this.onPointerOver(event));
    root.addEventListener("pointerout", (event) => this.onPointerOut(event));
    root.addEventListener("focusin", (event) => this.onFocusIn(event));
    root.addEventListener("focusout", (event) => this.onFocusOut(event));
    root.addEventListener("toggle", (event) => this.onToggle(event), true);
    root.addEventListener("htmx:afterSwap", (event) => {
      if (event.detail.target !== root) return;
      this.restoreOpenGroups(root);
      this.remember(root);
    });
  },

  onToggle(event) {
    const group = event.target;
    if (!(group instanceof HTMLDetailsElement) || !group.dataset.group) return;
    if (group.open) this.openGroups.add(group.dataset.group);
    else this.openGroups.delete(group.dataset.group);
    const root = event.currentTarget;
    if (root instanceof Element) this.remember(root);
  },

  // Only the panel copy pre-fills the next page's panel; the sync box waits for its own fresh, unbound copy.
  remember(root) {
    if (!root.closest(".nav-account-summary")) return;
    const copy = root.cloneNode(true);
    copy.querySelectorAll('[data-controller="sync-box"]').forEach((box) => box.remove());
    copy.querySelectorAll("[data-account-card-item]").forEach((item) => this.setCardOpen(item, false));
    this.lastPanelHtml = copy.innerHTML;
  },

  cardItem(target) {
    return target instanceof Element ? target.closest("[data-account-card-item]") : null;
  },

  // Phones have no hover: a tap on the glyph, or on the flag, opens the card; the row link still navigates.
  onCardTap(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !target.closest('[data-controller="account-summary"]')) return;
    const item = this.cardItem(target);
    const glyph = target.closest('[data-action="open-account-card"]');
    const flag = target.closest(".account-summary-flag");
    if (glyph || (flag && this.isTouchClick(event))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.toggleFromTap(item, event);
      return;
    }
    // A navigating click closes the card for good while the pointer rests on that row, even in the reloaded panel.
    if (target.closest('[data-action="account-card-action"], .account-summary-row, .account-summary-flag')) {
      this.closeCard();
      if (event.detail > 0 && this.lastPointerType === "mouse") this.clickedCard = this.cardKey(item);
    }
  },

  // A keyboard Enter is a click with no detail; only a real touch or pen tap stands in for hover.
  isTouchClick(event) {
    return event.detail > 0 && (this.lastPointerType === "touch" || this.lastPointerType === "pen");
  },

  // The glyph is a disclosure: a tap closes an open card. A mouse opened it by hovering, so its click keeps it open.
  toggleFromTap(item, event) {
    const keyboard = event.detail === 0;
    const wasOpen = keyboard ? this.openItem === item : this.openAtPointerDown === item;
    if (wasOpen && (keyboard || this.lastPointerType !== "mouse")) this.closeCard();
    else this.openCard(item);
  },

  cardKey(item) {
    const card = item && item.querySelector(".account-card");
    return card ? card.id : null;
  },

  isCardShown() {
    if (!this.openItem || !this.openItem.isConnected) return false;
    const card = this.openItem.querySelector(".account-card");
    return !!card && !card.hidden && card.getClientRects().length > 0;
  },

  onPointerOver(event) {
    if (event.pointerType !== "mouse") return;
    const item = this.cardItem(event.target);
    if (!item || this.cardKey(item) === this.clickedCard) return;
    this.cancelTimer();
    if (item === this.openItem) return;
    // A pointer passing over another row must not hide the card that holds keyboard focus.
    if (this.openItem && this.hasKeyboardFocus(this.openItem)) return;
    if (!this.isCardShown()) return this.openCard(item);
    // Hover intent: rows crossed on the way to the open card don't take it over.
    this.pendingItem = item;
    this.closeTimer = setTimeout(() => this.switchCard(item), CARD_CLOSE_DELAY_MS);
  },

  // Keyboard focus may reach the open card, or the panel reload, while the switch is pending.
  switchCard(item) {
    this.pendingItem = null;
    if (!item.isConnected || (this.openItem && this.hasKeyboardFocus(this.openItem))) return;
    this.openCard(item);
  },

  // Crossing the gap between the row and its card leaves the item for a moment.
  onPointerOut(event) {
    if (event.pointerType !== "mouse") return;
    const leaving = this.cardItem(event.target);
    const staysInside = event.relatedTarget instanceof Node && !!leaving && leaving.contains(event.relatedTarget);
    if (leaving && !staysInside && this.cardKey(leaving) === this.clickedCard) this.clickedCard = null;
    if (!this.openItem) return;
    if (event.relatedTarget instanceof Node && this.openItem.contains(event.relatedTarget)) return;
    if (this.hasKeyboardFocus(this.openItem)) return;
    this.cancelTimer();
    this.closeTimer = setTimeout(() => this.closeUnlessKeyboardFocused(), CARD_CLOSE_DELAY_MS);
  },

  // Keyboard focus may reach the row while the pointer's close is pending.
  closeUnlessKeyboardFocused() {
    if (this.openItem && this.hasKeyboardFocus(this.openItem)) return;
    this.closeCard();
  },

  // Keyboard focus opens the card; a mouse click leaves focus on the row without one. The glyph is a disclosure: Enter opens it.
  onFocusIn(event) {
    const item = this.cardItem(event.target);
    if (!item || item === this.openItem || item === this.escapedItem) return;
    if (event.target.closest('[data-action="open-account-card"]')) return;
    if (this.hasKeyboardFocus(item)) this.openCard(item);
  },

  hasKeyboardFocus(item) {
    const active = document.activeElement;
    if (!(active instanceof Element) || !item.contains(active)) return false;
    const card = item.querySelector(".account-card");
    return active.matches(":focus-visible") || (!!card && card.contains(active));
  },

  // Focus dropping to the page (a press on the card's text) leaves the card to the pointer and outside-tap rules.
  onFocusOut(event) {
    const item = this.cardItem(event.target);
    if (!item || item !== this.openItem || !(event.relatedTarget instanceof Node)) return;
    if (item.contains(event.relatedTarget)) return;
    this.closeCard();
  },

  // Focus inside the card goes back to its row, so Tab carries on from there.
  onEscape() {
    const item = this.openItem;
    const card = item.querySelector(".account-card");
    const focusInCard = card && card.contains(document.activeElement);
    const pending = this.pendingItem;
    this.closeCard();
    // Hover stays off until the pointer leaves the dismissed row, or the row a pending switch was heading to.
    const hovered = [item, pending].find((candidate) => candidate && candidate.matches(":hover"));
    if (hovered) this.clickedCard = this.cardKey(hovered);
    if (!focusInCard) return;
    // Focus returning to the row must not reopen the card it just closed.
    this.escapedItem = item;
    item.querySelector(".account-summary-row").focus();
    this.escapedItem = null;
  },

  // The one timer either closes the card or switches it; a pending switch names its row.
  cancelTimer() {
    clearTimeout(this.closeTimer);
    this.pendingItem = null;
  },

  openCard(item) {
    if (!item) return;
    this.cancelTimer();
    if (this.openItem && this.openItem !== item) this.setCardOpen(this.openItem, false);
    this.openItem = item;
    this.setCardOpen(item, true);
    // A panel left open overnight must not say "today" for yesterday.
    if (window.LocalDate) window.LocalDate.init(item);
    this.refreshSyncWindow(item);
    this.placeCard(item);
  },

  // A panel left open past the request guard must not keep saying "SimpleFIN sync in 23h": the card counts down from its end time on open.
  refreshSyncWindow(item) {
    const wrapper = item.querySelector("[data-sync-ready-at]");
    const button = wrapper && wrapper.querySelector("button[data-sync-wait]");
    if (!button) return;
    const hours = Math.ceil((Number(wrapper.dataset.syncReadyAt) - Date.now()) / HOUR_MS);
    if (hours > 0) {
      button.textContent = `SimpleFIN sync in ${hours}h`;
      return;
    }
    const ready = wrapper.querySelector("[data-sync-ready]");
    if (!ready) return;
    ready.setAttribute("data-testid", button.getAttribute("data-testid"));
    ready.removeAttribute("data-sync-ready");
    ready.hidden = false;
    wrapper.querySelectorAll("[data-sync-wait]").forEach((element) => element.remove());
    wrapper.removeAttribute("data-sync-ready-at");
  },

  closeCard() {
    this.cancelTimer();
    if (this.openItem) this.setCardOpen(this.openItem, false);
    this.openItem = null;
  },

  setCardOpen(item, open) {
    const card = item.querySelector(".account-card");
    if (card) card.hidden = !open;
    const glyph = item.querySelector('[data-action="open-account-card"]');
    if (glyph) glyph.setAttribute("aria-expanded", String(open));
  },

  // The panel scrolls and clips, so its card is fixed beside it and kept inside the window.
  placeCard(item) {
    const panel = item.closest(".nav-account-summary");
    const card = item.querySelector(".account-card");
    if (!panel || !card || panel.closest(".nav-more-menu")) return;
    const row = item.getBoundingClientRect();
    if (row.bottom <= 0 || row.top >= window.innerHeight) return this.closeCard();
    const top = Math.min(row.top - CARD_EDGE_PX, window.innerHeight - card.offsetHeight - CARD_EDGE_PX);
    card.style.left = `${panel.getBoundingClientRect().right + CARD_EDGE_PX}px`;
    card.style.top = `${Math.max(CARD_EDGE_PX, top)}px`;
  },

  restoreOpenGroups(root) {
    root.querySelectorAll("details[data-group]").forEach((group) => {
      group.open = this.openGroups.has(group.dataset.group);
    });
  },
};

window.AccountSummaryController = AccountSummaryController;

document.addEventListener("DOMContentLoaded", () => AccountSummaryController.init());
document.addEventListener("htmx:afterSwap", () => AccountSummaryController.init());
