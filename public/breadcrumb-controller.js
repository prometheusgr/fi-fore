/** Trail of pages under the header: records htmx GETs into #main, renders the crumbs, resets on a main-nav click */

const BreadcrumbController = {
  storageKey: "fifore.trail",
  // More crumbs crowd the header: the first stays, the middle folds to "…", the last ones stay.
  maxCrumbs: 4,
  bound: false,
  unavailable: false,

  init() {
    this.bindEvents();
    this.render();
  },

  // Listeners sit on document, so swapped-in trails need no re-binding; bound once.
  bindEvents() {
    if (this.bound) return;
    this.bound = true;
    document.addEventListener("htmx:afterSwap", (event) => this.onSwap(event));
    document.addEventListener("htmx:historyRestore", () => this.onPageShown());
  },

  onSwap(event) {
    const detail = event.detail || {};
    const intoMain = detail.target && detail.target.id === "main";
    const verb = detail.requestConfig && detail.requestConfig.verb;
    if (!intoMain || verb !== "get" || detail.successful === false) return;
    const info = detail.pathInfo || {};
    const source = detail.requestConfig.elt;
    const fromMainNav = source instanceof Element && Boolean(source.closest(".nav-bar a.nav-item, .nav-bar a.app-bar-brand, .nav-bottom-bar a.nav-item"));
    this.record(info.responsePath || info.finalRequestPath || info.requestPath || this.locationPath(), fromMainNav);
  },

  onPageShown() {
    this.record(this.locationPath(), false);
    this.render();
  },

  // A full load of the last page is a reload or new filters; of any other page, a fresh start.
  onFullLoad() {
    const here = this.locationPath();
    const stored = this.read() || [];
    const last = stored[stored.length - 1];
    this.record(here, !last || this.pathOf(last.url) !== this.pathOf(here));
  },

  locationPath() {
    return window.location.pathname + window.location.search;
  },

  currentLabel() {
    const heading = document.querySelector('#main [data-testid="page-name"]');
    return heading ? heading.dataset.crumbLabel || heading.textContent.trim() : "";
  },

  // A session-only convenience: unreadable storage means no trail, never a broken page.
  read() {
    if (this.unavailable) return null;
    try {
      const parsed = JSON.parse(window.sessionStorage.getItem(this.storageKey) || "[]");
      const valid = (crumb) => crumb && this.isLocalPath(crumb.url) && typeof crumb.label === "string";
      return Array.isArray(parsed) ? parsed.filter(valid) : [];
    } catch {
      return null;
    }
  },

  write(trail) {
    try {
      window.sessionStorage.setItem(this.storageKey, JSON.stringify(trail));
    } catch {
      this.unavailable = true;
    }
  },

  isLocalPath(url) {
    return typeof url === "string" && url.startsWith("/") && !url.startsWith("//");
  },

  pathOf(url) {
    return new URL(url, window.location.origin).pathname;
  },

  record(url, startsNewTrail) {
    const label = this.currentLabel();
    const stored = this.read();
    if (!label || stored === null || !this.isLocalPath(url)) return;
    let trail = startsNewTrail ? [] : stored;
    // Same route again (a revisit, or new filters on it): cut back to it, keeping its newest URL.
    const at = trail.findIndex((crumb) => this.pathOf(crumb.url) === this.pathOf(url));
    if (at >= 0) trail = trail.slice(0, at);
    trail.push({ url, label });
    this.write(trail);
  },

  visibleCrumbs(trail) {
    const indexed = trail.map((crumb, index) => ({ ...crumb, index }));
    if (indexed.length <= this.maxCrumbs) return indexed;
    return [indexed[0], { gap: true }, ...indexed.slice(-(this.maxCrumbs - 1))];
  },

  link(crumb, className) {
    const anchor = document.createElement("a");
    anchor.href = crumb.url;
    anchor.className = className;
    anchor.setAttribute("hx-get", crumb.url);
    anchor.setAttribute("hx-target", "#main");
    anchor.setAttribute("hx-swap", "innerHTML");
    anchor.setAttribute("hx-push-url", "true");
    return anchor;
  },

  crumbNode(crumb, isLast) {
    if (crumb.gap) {
      const gap = document.createElement("span");
      gap.textContent = "…";
      return gap;
    }
    if (isLast) {
      const current = document.createElement("span");
      current.className = "breadcrumb-current";
      current.setAttribute("aria-current", "page");
      current.dataset.testid = "breadcrumb-current";
      current.textContent = crumb.label;
      return current;
    }
    const anchor = this.link(crumb, "breadcrumb-link");
    anchor.dataset.testid = `breadcrumb-link-${crumb.index}`;
    anchor.textContent = crumb.label;
    return anchor;
  },

  crumbItem(crumb, isLast) {
    const item = document.createElement("li");
    const node = this.crumbNode(crumb, isLast);
    node.setAttribute("data-crumb", "");
    item.appendChild(node);
    if (!isLast) {
      const separator = document.createElement("span");
      separator.setAttribute("aria-hidden", "true");
      separator.textContent = "›";
      item.appendChild(separator);
    }
    return item;
  },

  render() {
    const root = document.querySelector('[data-testid="breadcrumb-trail"]');
    if (!root) return;
    const trail = this.read();
    const showable = trail !== null && trail.length > 1 && trail[trail.length - 1].label === this.currentLabel();
    root.replaceChildren();
    root.hidden = !showable;
    if (!showable) return;

    const list = document.createElement("ol");
    list.className = "breadcrumb-list";
    const crumbs = this.visibleCrumbs(trail);
    crumbs.forEach((crumb, position) => list.appendChild(this.crumbItem(crumb, position === crumbs.length - 1)));

    const previous = trail[trail.length - 2];
    const back = this.link(previous, "breadcrumb-back");
    back.dataset.testid = "breadcrumb-back";
    back.textContent = `‹ ${previous.label}`;

    root.append(list, back);
    if (window.htmx) window.htmx.process(root);
  },
};

window.BreadcrumbController = BreadcrumbController;

// Bound before the afterSwap init below, so a swap is recorded before it renders.
BreadcrumbController.bindEvents();
document.addEventListener("DOMContentLoaded", () => {
  BreadcrumbController.onFullLoad();
  BreadcrumbController.init();
});
// Only #main holds the trail; other swaps (the account summary) leave it alone.
document.addEventListener("htmx:afterSwap", (event) => {
  if (event.detail && event.detail.target && event.detail.target.id === "main") BreadcrumbController.init();
});
