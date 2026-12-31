import { DEFAULT_ACCOUNT_TYPES } from "../../models/Account";
import type { DaysTab } from "../../models/DaysTab";
import { htmxLink } from "../components/MonthLensBar";

const TABS: { id: DaysTab; label: string; icon: string }[] = [
  {
    id: "cash",
    label: "Cash",
    icon: "M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4",
  },
  {
    id: "review",
    label: "Needs review",
    icon: "M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1",
  },
  { id: "ratio", label: "Ratio", icon: "M21.2 15.9A10 10 0 1 1 8 2.8M22 12A10 10 0 0 0 12 2v10z" },
  { id: "categories", label: "Categories", icon: "m12 2 10 5-10 5L2 7zM2 17l10 5 10-5M2 12l10 5 10-5" },
];

function isDefaultAccountTypes(accountTypes: string[]): boolean {
  return (
    accountTypes.length === DEFAULT_ACCOUNT_TYPES.length &&
    DEFAULT_ACCOUNT_TYPES.every((type) => accountTypes.includes(type))
  );
}

/** A Days URL; a narrowed account type filter rides along so a tab or month step keeps it */
export function daysUrl({ month, tab, accountTypes = [] }: { month?: string; tab?: DaysTab; accountTypes?: string[] }): string {
  const params = new URLSearchParams();
  if (month) params.set("month", month);
  if (tab) params.set("tab", tab);
  if (accountTypes.length > 0 && !isDefaultAccountTypes(accountTypes)) {
    accountTypes.forEach((type) => params.append("accountTypes", type));
  }
  const query = params.toString();
  return query ? `/days?${query}` : "/days";
}

export function renderReviewCountPill(count: number, outOfBand = false): string {
  const oob = outOfBand ? ' hx-swap-oob="true"' : "";
  const body = count > 0 ? `<span class="days-tab-count" data-testid="days-tab-review-count">${count}<span class="sr-only"> ${count === 1 ? "item" : "items"}</span></span>` : "";
  return `<span id="days-review-count-slot"${oob}>${body}</span>`;
}

function icon(path: string): string {
  return `<svg class="days-tab-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

/** Underline tabs over Days' sections, at the end of the period row (#2374); each loads its section into #main */
export function renderDaysTabs(
  active: DaysTab,
  { month, accountTypes, reviewCount }: { month: string; accountTypes: string[]; reviewCount: number },
): string {
  const tabs = TABS.map(({ id, label, icon: path }) => {
    const isActive = id === active;
    const attrs = `id="days-tab-${id}" class="lens-tab days-tab${isActive ? " active" : ""}" data-testid="days-tab-${id}" data-tab="${id}"${
      isActive ? ' aria-current="page"' : ""
    }`;
    const count = id === "review" ? renderReviewCountPill(reviewCount) : "";
    return htmxLink(daysUrl({ month, tab: id, accountTypes }), attrs, `${icon(path)}<span>${label}</span>${count}`);
  }).join("");
  return `<nav class="lens-tabs days-tabs" data-controller="days-tabs" aria-label="Check-in sections">${tabs}</nav>`;
}

export function getDaysTabsStyles(): string {
  return `
    .days-tab { display: inline-flex; align-items: center; gap: 8px; min-height: var(--target-min); box-sizing: border-box; }
    .days-tab-icon {
      width: 18px;
      height: 18px;
      flex: none;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .days-tab-count {
      min-width: 22px;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--attention-tint);
      color: var(--attention);
      font-size: 0.75rem;
      font-weight: 700;
      text-align: center;
      box-sizing: border-box;
    }
    @media (max-width: 767.98px) {
      .days-tab { padding: 8px 10px; }
    }
  `;
}
