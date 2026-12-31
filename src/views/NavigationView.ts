/** NavigationView - Manages navigation and page routing configuration */

import { getAllSharedStyles } from "./SharedStyles";
import { escapeHtml } from "./BaseView";
import { getAccountSummaryStyles } from "./components/AccountSummaryPanel";
import { getSyncBoxStyles } from "./components/SyncBox";
import { FAVICON_LINKS } from "./favicon";
import { PLAN_ITEMS_DESCRIPTION } from "../models/Forecast";
import { TAGLINE } from "../models/Brand";
import { renderRowIconSprite } from "./components/RowIcons";
import { renderPageName } from "./components/PageName";
import { getPeriodRowStyles } from "./components/PeriodRow";

export interface NavigationItem {
  id: string;
  label: string;
  url: string;
  description?: string;
  action?: string;
}

export interface SetupGroup {
  label: string;
  items: NavigationItem[];
}

// Pages that live under a top-level nav item; anything unlisted highlights nothing.
const SECTION_PAGES: Record<string, string[]> = {
  home: ["home"],
  days: ["days", "reconciliation"],
  import: ["import"],
  month: ["months"],
  year: ["years"],
  transactions: ["transactions"],
  forecasts: ["forecasts"],
  whatif: ["scenarios"],
  setup: [
    "setup",
    "accounts",
    "categories",
    "bank-connections",
    "bank-setup",
    "labels",
    "label-report",
    "budget-rules",
    "backup",
  ],
};

// Month and Year keep the route ids ("months", "years") the views pass as activeNav.
export const NAVIGATION_ITEMS: NavigationItem[] = [
  {
    id: "home",
    label: "Home",
    url: "/home",
    description: "Where you stand and whether you're on plan",
  },
  {
    id: "days",
    label: "Check-in",
    url: "/days",
    description: "Current month dashboard with reconciliation",
  },
  {
    id: "month",
    label: "Trends",
    url: "/api/month",
    description: "Month by month: the 50/30/20 mix, money in, spent and saved, and cash against the plan",
  },
  {
    id: "year",
    label: "Outlook",
    url: "/years",
    description: "Long-term projections",
  },
  {
    id: "import",
    label: "Import",
    url: "/api/import",
    description: "Sync, download or import your transactions",
    action: "open-import-window",
  },
  {
    id: "transactions",
    label: "Transactions",
    url: "/api/transactions",
    description: "Every transaction, searchable and editable",
  },
  {
    id: "forecasts",
    label: "Plan items",
    url: "/api/forecasts",
    description: PLAN_ITEMS_DESCRIPTION,
  },
  {
    id: "whatif",
    label: "What-if",
    url: "/api/scenarios",
    description: "What-if: a change set against your plan",
  },
  {
    id: "setup",
    label: "Setup",
    url: "/api/setup",
    description: "Accounts, categories, budget rules and backup",
  },
];

// Transactions promoted to the top bar; the rest fold under the hamburger "More" menu.
const SECONDARY_DESTINATION_IDS = ["import", "forecasts", "whatif", "setup"];

export const SETUP_GROUPS: SetupGroup[] = [
  {
    label: "Data",
    items: [
      {
        id: "accounts",
        label: "Accounts",
        url: "/api/accounts",
        description: "Manage account types",
      },
      {
        id: "categories",
        label: "Categories",
        url: "/api/categories",
        description: "Manage category hierarchy",
      },
      {
        id: "bank-connections",
        label: "SimpleFIN connection",
        url: "/api/live-connections",
        description: "Manage synced banks",
      },
      {
        id: "bank-setup",
        label: "Bank Setup",
        url: "/api/bank-setup",
        description: "Configure bank login URLs for embedded browser",
      },
      {
        id: "labels",
        label: "Labels",
        url: "/api/label-setup",
        description: "Rename a label or delete one you no longer use",
      },
      {
        id: "label-report",
        label: "Label report",
        url: "/api/label-report",
        description: "Spent, planned and remaining for one label, to download as CSV, Excel or a PDF receipt",
      },
    ],
  },
  {
    label: "Plan",
    items: [
      {
        id: "budget-rules",
        label: "Budget Rules",
        url: "/budget-rules/config",
        description: "Configure 50/30/20 budget rule",
      },
    ],
  },
  {
    label: "App",
    items: [
      {
        id: "how-it-works",
        label: "How fi-fore works",
        url: "/api/how-it-works",
        description: "The weekly check-in, where the data comes from and what 50/30/20 means",
      },
      {
        id: "backup",
        label: "Backup & Restore",
        url: "/api/backup",
        description: "Save and restore your database",
      },
      {
        id: "what-leaves",
        label: "What leaves this machine",
        url: "/api/what-leaves",
        description: "Every place the app connects to, and what it sends",
      },
      {
        id: "about",
        label: "About",
        url: "/api/about",
        description: "Version, and how to ask us for a feature or report a problem",
      },
    ],
  },
];

const ICONS: Record<string, string> = {
  home: '<path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/>',
  days: '<path d="M3 5h18v16H3zM3 10h18M8 3v4M16 3v4"/>',
  month: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  year: '<path d="M3 17l6-6 4 4 8-9M15 6h6v6"/>',
  import: '<path d="M12 3v12M7 10l5 5 5-5M4 17v4h16v-4"/>',
  transactions: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h4"/>',
  forecasts: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  whatif: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  setup:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  "ask-us": '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  collapse: '<path d="M15 6l-6 6 6 6"/>',
};

function renderIcon(id: string): string {
  return `<svg class="nav-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[id]}</svg>`;
}

function sectionFor(activeId?: string): string | undefined {
  if (!activeId) return undefined;
  return Object.keys(SECTION_PAGES).find(
    (section) => section === activeId || SECTION_PAGES[section].includes(activeId),
  );
}

function renderNavLink(item: NavigationItem, activeSection?: string): string {
  const isActive = activeSection === item.id;
  const url = escapeHtml(item.url);
  const action = item.action ? ` data-action="${escapeHtml(item.action)}"` : "";
  return `<a href="${url}" class="nav-item${isActive ? " active" : ""}" data-testid="nav-item-${item.id}"${action}${
    isActive ? ' aria-current="page"' : ""
  } title="${escapeHtml(item.description ?? item.label)}"
        hx-get="${url}" hx-target="#main" hx-swap="innerHTML" hx-push-url="true">${renderIcon(item.id)}<span class="nav-label">${escapeHtml(item.label)}</span></a>`;
}

// Not a destination of its own, so it never shows active; About's card says what the mail carries before it opens.
const ASK_US_LINK: NavigationItem = {
  id: "ask-us",
  label: "Ask us",
  url: "/api/about#ask-us",
  description: "Request a feature or report a problem",
};

// Loaded per page so views stay pure; any change to balances (import, sync, reconcile) fires the reload event.
function renderAccountSummaryPlaceholder(): string {
  return `<section class="nav-account-summary" data-testid="nav-account-summary" data-controller="account-summary" aria-label="Account balances"
        hx-get="/api/account-summary" hx-trigger="load, fifore:balances-changed from:body" hx-swap="innerHTML"></section>`;
}

// Phone copy: fetched when More opens, so desktop and closed menus cost no request.
function renderMoreAccountSummaryPlaceholder(): string {
  return `<section class="nav-account-summary" data-testid="nav-more-account-summary" data-controller="account-summary" aria-label="Account balances"
        hx-get="/api/account-summary?placement=more" hx-trigger="click from:.nav-more-toggle" hx-swap="innerHTML"></section>`;
}

// Narrower, the tagline wraps under the wordmark and doubles the bar's height on a phone.
export const APP_BAR_TAGLINE_MIN_WIDTH = 640;

// The mark is the favicon file, one source for both.
function renderAppBar(title: string, linkHome = true): string {
  const page = title ? `<span class="app-bar-slash" aria-hidden="true">/</span>${renderPageName(title)}` : "";
  return `<header class="app-bar" data-testid="app-bar">
        ${renderAppBarBrand(linkHome)}
        ${page}
        <span class="app-bar-divider" aria-hidden="true"></span>
        <p class="app-bar-tagline" data-testid="app-bar-tagline">${escapeHtml(TAGLINE)}</p>
      </header>`;
}

// The Import window has no Home to swap in, so its brand is a plain mark.
function renderAppBarBrand(linkHome: boolean): string {
  const mark = `<img class="app-bar-mark" src="/favicon.svg" width="36" height="36" alt=""><span class="app-bar-wordmark">fi-fore</span>`;
  if (!linkHome) return `<span class="app-bar-brand" data-testid="app-bar-brand">${mark}</span>`;
  return `<a href="/home" class="app-bar-brand" data-testid="app-bar-brand" title="fi-fore: Home"
          hx-get="/home" hx-target="#main" hx-swap="innerHTML" hx-push-url="true">${mark}</a>`;
}


// Primary items shown in the mobile bottom bar (no Transactions — it goes under More on small screens).
const MOBILE_PRIMARY_IDS = ["home", "days", "month", "year"];

/** Generates navigation HTML: a horizontal top bar (desktop) and a bottom tab bar (mobile); CSS shows one */
export function generateNavigation(activeId?: string): string {
  const section = sectionFor(activeId);
  const primary = NAVIGATION_ITEMS.filter(
    (item) => !SECONDARY_DESTINATION_IDS.includes(item.id),
  );
  const secondary = NAVIGATION_ITEMS.filter((item) =>
    SECONDARY_DESTINATION_IDS.includes(item.id),
  );
  const moreActive = secondary.some((item) => item.id === section);

  const mobilePrimary = NAVIGATION_ITEMS.filter((item) => MOBILE_PRIMARY_IDS.includes(item.id));
  const mobileSecondary = NAVIGATION_ITEMS.filter((item) => !MOBILE_PRIMARY_IDS.includes(item.id));
  const mobileMoreActive = mobileSecondary.some((item) => item.id === section);

  return `
    <nav class="nav-bar" data-testid="nav-bar" aria-label="Main">
      ${renderAppBarBrand(true)}
      ${primary.map((item) => renderNavLink(item, section)).join("")}
      <span class="nav-bar-spacer"></span>
      <div class="nav-more">
        <button type="button" class="nav-item nav-more-toggle${moreActive ? " active" : ""}" data-action="toggle-nav-more" data-testid="nav-more-toggle" aria-expanded="false" aria-controls="nav-more-menu" aria-haspopup="true">${renderIcon("more")}<span class="nav-label">More</span></button>
        <div class="nav-more-menu" id="nav-more-menu" data-testid="nav-more-menu" hidden>
          ${secondary.map((item) => renderNavLink(item, section)).join("")}
          ${renderNavLink(ASK_US_LINK)}
        </div>
      </div>
    </nav>
    <nav class="nav-bottom-bar" data-testid="nav-bottom-bar" aria-label="Main mobile">
      ${mobilePrimary.map((item) => renderNavLink(item, section)).join("")}
      <div class="nav-more">
        <button type="button" class="nav-item nav-more-toggle${mobileMoreActive ? " active" : ""}" data-action="toggle-nav-more" data-testid="nav-more-toggle" aria-expanded="false" aria-controls="nav-more-menu-mobile" aria-haspopup="true">${renderIcon("more")}<span class="nav-label">More</span></button>
        <div class="nav-more-menu" id="nav-more-menu-mobile" data-testid="nav-more-menu" hidden>
          ${mobileSecondary.map((item) => renderNavLink(item, section)).join("")}
          ${renderMoreAccountSummaryPlaceholder()}
          ${renderNavLink(ASK_US_LINK)}
        </div>
      </div>
    </nav>
  `;
}

/** Gets navigation item by ID */
export function getNavigationItem(id: string): NavigationItem | undefined {
  return NAVIGATION_ITEMS.find((item) => item.id === id);
}

// Marks a wrapWithNavigation() fragment, which needs the index.html shell to run on its own.
export const PAGE_WRAPPER_OPEN_TAG = '<div class="page-container" data-testid="page-container">';
export const PAGE_CONTENT_OPEN_TAG = '<div class="page-content">';

// Filled by public/breadcrumb-controller.js from the session's trail; hidden until there are two pages.
const BREADCRUMB_TRAIL = '<nav class="breadcrumb-trail" data-testid="breadcrumb-trail" aria-label="Breadcrumb" hidden></nav>';

export const APP_STYLESHEET_PATH = "/app.css";
const APP_STYLESHEET_LINK = `<link rel="stylesheet" href="${APP_STYLESHEET_PATH}">`;

/** The shared and navigation CSS every page needs, served once at /app.css instead of in each response (#1696) */
export function renderAppStylesheet(): string {
  return `${getAllSharedStyles()}\n${generateNavigationStyles()}\n${getPeriodRowStyles()}`.replace(/<\/?style[^>]*>/g, "");
}

/** Generates page wrapper with navigation */
export function generatePageWrapper(
  title: string,
  content: string,
  activeNav?: string,
): string {
  const safeTitle = escapeHtml(title);
  return `
    <title>${title ? `${safeTitle} - fi-fore` : "fi-fore"}</title>
    ${PAGE_WRAPPER_OPEN_TAG}
      ${renderRowIconSprite()}
      ${generateNavigation(activeNav)}
      ${BREADCRUMB_TRAIL}
      <div class="page-body">
        ${renderAccountSummaryPlaceholder()}
        ${PAGE_CONTENT_OPEN_TAG}
          ${title ? renderPageName(title) : ""}
          ${content}
        </div>
      </div>
    </div>
  `;
}

/** Import window page: no main nav, just a #main swap target; a swap into it gets the content alone (#874) */
export function generateImportWindowPage(title: string, content: string, swap = false): string {
  if (swap) return content;
  const safeTitle = escapeHtml(title);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle} - fi-fore</title>
  ${FAVICON_LINKS}
  <script src="/htmx.min.js"></script>
  <script src="/htmx-errors.js"></script>
  <script src="/design-tokens.js"></script>
  ${APP_STYLESHEET_LINK}
</head>
<body>
${renderRowIconSprite()}
<div class="page-container" style="max-width: none; padding: 12px 16px;">
  ${renderAppBar(title, false)}
  <div id="main" class="page-content" hx-vals='{"standalone": "true"}'>
    ${content}
  </div>
</div>
  <script src="/update-notification.js"></script>
<script src="/scroll-to-top.js"></script>
<script src="/fetch-json.js"></script>
<script src="/undo-notice.js"></script>
<script src="/local-date.js"></script>
<script src="/format-money.js"></script>
<script src="/forecast-start.js"></script>
<script src="/find-bar-controller.js"></script>
<script src="/select-search-controller.js"></script>
</body>
</html>`;
}

/** Generates navigation styles */
export function generateNavigationStyles(): string {
  return `
    <style>
      .page-container {
        max-width: 1400px;
        margin: 0 auto;
        padding: 0 20px 20px;
      }

      /* The import window's header; pages name themselves in the app bar. */
      .app-header {
        margin-bottom: 20px;
        padding-bottom: 10px;
        border-bottom: 2px solid var(--border-color);
      }

      .app-header h1 {
        margin: 0;
        font-size: 2em;
        color: var(--heading-color);
        font-weight: 600;
      }

      /* ===== Merged horizontal bar (variant C) ===== */
      .nav-bar {
        display: flex;
        align-items: center;
        gap: 0;
        padding: 0 20px;
        margin-bottom: 16px;
        border-radius: var(--card-radius);
        background: var(--brand);
        color: var(--text-on-color);
        min-height: 52px;
      }

      .app-bar-brand {
        display: inline-flex;
        align-items: center;
        gap: 12px;
        flex: none;
        margin-right: 20px;
        min-height: var(--target-min);
        color: var(--text-on-color);
        font-size: 20px;
        font-weight: 700;
        letter-spacing: -0.2px;
        text-decoration: none;
        white-space: nowrap;
      }

      .app-bar-brand:focus-visible {
        outline: 2px solid var(--text-on-color);
        outline-offset: 4px;
        border-radius: 4px;
      }

      .app-bar-mark {
        flex: none;
        display: block;
      }

      .nav-bar .nav-item {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 14px 14px;
        border: none;
        border-bottom: 2px solid transparent;
        background: none;
        color: var(--text-on-brand-muted);
        font: inherit;
        font-size: 14px;
        text-decoration: none;
        white-space: nowrap;
        cursor: pointer;
      }

      .nav-bar .nav-item:hover {
        color: var(--text-on-color);
        background: none;
      }

      .nav-bar .nav-item.active {
        color: var(--text-on-color);
        font-weight: 600;
        border-bottom-color: var(--text-on-color);
      }

      .nav-bar .nav-item:focus-visible {
        outline: 2px solid var(--text-on-color);
        outline-offset: -2px;
      }

      .nav-bar-spacer {
        flex: 1;
      }

      .nav-bar .nav-more {
        position: relative;
        display: flex;
      }

      .nav-bar .nav-more-toggle {
        gap: 6px;
        padding: 8px 12px;
        border: 1px solid color-mix(in srgb, var(--text-on-color) 25%, transparent);
        border-bottom: none;
        border-radius: 6px;
        color: var(--text-on-brand-muted);
      }

      .nav-bar .nav-more-toggle:hover {
        color: var(--text-on-color);
        border-color: color-mix(in srgb, var(--text-on-color) 40%, transparent);
      }

      .nav-bar .nav-more-menu {
        position: absolute;
        right: 0;
        top: calc(100% + 4px);
        min-width: 200px;
        max-height: calc(100vh - 100px);
        overflow-y: auto;
        background: var(--card-bg);
        border: 1px solid var(--border-color);
        border-radius: var(--card-radius);
        box-shadow: var(--box-shadow);
        z-index: 100;
      }

      .nav-bar .nav-more-menu .nav-item {
        color: var(--text-color);
        border-bottom: none;
        border-left: 3px solid transparent;
        padding: 10px 14px;
        gap: 12px;
      }

      .nav-bar .nav-more-menu .nav-item:hover {
        background: var(--border-color);
        color: var(--text-color);
      }

      .nav-bar .nav-more-menu .nav-item.active {
        color: var(--primary-color);
        font-weight: 700;
        border-left-color: var(--primary-color);
        border-bottom: none;
      }

      .nav-icon {
        flex: none;
      }

      /* ===== Page body: accounts panel + content ===== */
      .page-body {
        display: flex;
        gap: 0;
      }

      .page-body > .nav-account-summary {
        flex: none;
        width: 260px;
        padding: 16px;
        border-right: 1px solid var(--border-color);
        background: var(--card-bg);
        border-radius: var(--card-radius) 0 0 var(--card-radius);
        align-self: start;
        position: sticky;
        top: 20px;
      }

      .page-body > .page-content {
        flex: 1;
        min-width: 0;
        padding: 0 0 0 24px;
      }

      ${getAccountSummaryStyles()}
      ${getSyncBoxStyles()}

      .nav-bottom-bar {
        display: none;
      }

      /* Below 768px: horizontal bar hidden, bottom tab bar shown. */
      @media (max-width: 767.98px) {
        .page-container {
          padding-bottom: 76px;
        }

        .nav-bar {
          display: none;
        }

        .page-body {
          flex-direction: column;
        }

        .page-body > .nav-account-summary {
          display: none;
        }

        .page-body > .page-content {
          padding: 0;
        }

        .nav-bottom-bar {
          display: flex;
          position: fixed;
          left: 0;
          right: 0;
          bottom: 0;
          z-index: 1000;
          background: var(--card-bg);
          border-top: 1px solid var(--border-color);
        }

        .nav-bottom-bar > .nav-item,
        .nav-bottom-bar > .nav-more {
          flex: 1;
          min-width: 0;
        }

        .nav-bottom-bar .nav-item {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          gap: 2px;
          width: 100%;
          padding: 8px 4px;
          border: none;
          border-top: 3px solid transparent;
          background: none;
          color: var(--text-color);
          font: inherit;
          font-size: 12px;
          text-decoration: none;
          cursor: pointer;
        }

        .nav-bottom-bar .nav-item:hover {
          background: var(--border-color);
        }

        .nav-bottom-bar .nav-item.active {
          color: var(--primary-color);
          font-weight: 700;
          border-top-color: var(--primary-color);
        }

        .nav-bottom-bar .nav-item:focus-visible {
          outline: 2px solid var(--primary-color);
          outline-offset: -2px;
        }

        .nav-more {
          position: relative;
          display: flex;
        }

        .nav-more-menu {
          position: absolute;
          right: 0;
          bottom: 100%;
          min-width: 160px;
          width: min(320px, calc(100vw - 16px));
          max-height: calc(100vh - 100px);
          overflow-y: auto;
          background: var(--card-bg);
          border: 1px solid var(--border-color);
          border-radius: var(--card-radius);
          box-shadow: var(--box-shadow);
        }

        .nav-more-menu .nav-item {
          flex-direction: row;
          gap: 12px;
          font-size: 14px;
          border-top: none;
          border-left: 3px solid transparent;
        }

        .nav-more-menu .nav-item.active {
          border-left-color: var(--primary-color);
        }

        .nav-more-menu .account-summary-total,
        .nav-more-menu .account-summary-row {
          min-height: 44px;
          align-items: center;
        }
      }

      .breadcrumb-trail {
        margin: 0 0 var(--space-4);
        font-size: var(--text-sm);
        color: var(--muted-color);
      }

      .breadcrumb-trail[hidden] {
        display: none;
      }

      .breadcrumb-list {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1) var(--space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .breadcrumb-list li {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        min-width: 0;
      }

      .breadcrumb-trail a {
        color: var(--muted-color);
        text-decoration: none;
        overflow-wrap: anywhere;
      }

      .breadcrumb-trail a:hover {
        color: var(--primary-color);
        text-decoration: underline;
      }

      .breadcrumb-trail a:focus-visible {
        outline: 2px solid var(--primary-color);
        outline-offset: 2px;
      }

      .breadcrumb-current {
        color: var(--text-color);
        font-weight: 600;
      }

      .breadcrumb-back {
        display: none;
      }

      @media (max-width: 767.98px) {
        .breadcrumb-list {
          display: none;
        }

        .breadcrumb-trail .breadcrumb-back {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          max-width: 100%;
        }
      }

      .app-bar-slash {
        flex: none;
        color: var(--text-on-brand-muted);
        font-size: 24px;
        font-weight: 300;
      }

      .app-bar-page {
        margin: 0;
        min-width: 0;
        overflow-wrap: break-word;
        color: var(--text-color);
        font-size: 24px;
        font-weight: 600;
        line-height: 1.2;
      }

      .page-title {
        margin: 0 0 20px 0;
        color: var(--text-color);
        font-weight: 600;
      }

      .page-content {
      }
    </style>
  `;
}

/** Route configuration for easy management */
export const ROUTE_CONFIG = {
  transactions: {
    path: "/api/transactions",
    view: "TransactionsView",
    title: "Transactions",
  },
} as const;
