/** Stroke icons for the shared transaction row (#2340): no emoji, no icon font, nothing fetched; drawn once in a sprite the page wrapper carries (#2352) */

const HEART = `<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 12 5.5 5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/>`;

const ICONS = {
  calendar: `<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>`,
  bank: `<path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z"/>`,
  tag: `<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.5"/>`,
  income: `<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>`,
  home: `<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>`,
  food: `<path d="M4 3v7a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2V3M7 3v18M18 21V3c-2 1-4 4-4 8v3h4"/>`,
  medical: `${HEART}<path d="M3 12h4l2-3 3 6 2-3h5"/>`,
  entertainment: `<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 8l2-5h4L7 8M11 8l2-5h4l-2 5"/>`,
  transportation: `<path d="M5 17H3v-5l2-5a2 2 0 0 1 2-1h10a2 2 0 0 1 2 1l2 5v5h-2"/><path d="M3 12h18M9.5 17h5"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/>`,
  family: `<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/>`,
  shopping: `<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>`,
  bills: `<path d="M4 2v20l3-2 2.5 2L12 20l2.5 2L17 20l3 2V2z"/><path d="M8 7h8M8 11h8M8 15h5"/>`,
  insurance: `<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>`,
  loans: `<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>`,
  taxes: `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>`,
  personalCare: `<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15v4M17 17h4"/>`,
  travel: `<path d="M17.8 19.2 16 11l3.5-3.5a2.1 2.1 0 0 0-3-3L13 8 4.8 6.2l-1.4 1.4 6.3 3.4-3.5 3.5-3-.5-1 1 4 2 2 4 1-1-.5-3 3.5-3.5 3.4 6.3z"/>`,
  services: `<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.3-.6-.6-2.3z"/>`,
  charity: HEART,
  investments: `<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>`,
  retirement: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  savings: `<circle cx="9" cy="9" r="6"/><path d="M15.5 10.2A6 6 0 1 1 10.2 15.5"/>`,
  // Needs Review's groups and row actions (#2338)
  link: `<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>`,
  transfer: `<path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/>`,
  offPlan: `<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>`,
  noPlan: `<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  check: `<path d="M20 6 9 17l-5-5"/>`,
  checkCircle: `<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>`,
  chevron: `<path d="m6 9 6 6 6-6"/>`,
  close: `<path d="M18 6 6 18M6 6l12 12"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  ban: `<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>`,
  mail: `<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>`,
  approx: `<path d="M4 9c2-2 4-2 6 0s4 2 6 0 4-2 4-2M4 15c2-2 4-2 6 0s4 2 6 0 4-2 4-2"/>`,
  // Plan items' Skip and End after (#2463)
  skip: `<path d="M5 4l10 8-10 8z"/><path d="M19 5v14"/>`,
  endAfter: `<path d="M3 12h12M11 6l6 6-6 6M21 4v16"/>`,
} as const;

export type RowIconName = keyof typeof ICONS;

// A category nobody mapped gets the tag: icons are never something a household sets up or keeps up (UX.md core thesis).
export const CATEGORY_ICON_FALLBACK: RowIconName = "tag";

// Top-level starter categories and their leaves (docs/STARTER_CATEGORIES.md); a test fails when a starter name is missing.
const ICON_GROUPS: Record<string, readonly string[]> = {
  income: ["Income", "Paycheck", "Interest", "Dividends", "Other Income"],
  home: ["Home", "Home Mortgage", "Rent", "Home Maintenance", "Home Insurance", "Utilities", "HOA", "Home Improvement"],
  food: ["Food", "Groceries", "Restaurants", "Meal Delivery"],
  medical: ["Medical", "Prescriptions", "Health Insurance", "Medical Care"],
  entertainment: ["Entertainment", "Hobbies", "Media"],
  transportation: ["Transportation", "Automotive", "Gasoline/Fuel"],
  family: ["Family", "Childcare", "Education"],
  shopping: ["Shopping", "Clothing/Shoes", "Electronics", "Gifts"],
  bills: ["Bills & Subscriptions", "Telephone", "Dues & Subscriptions", "Online Services"],
  insurance: ["Insurance"],
  loans: ["Loans"],
  taxes: ["Taxes"],
  personalCare: ["Personal Care"],
  travel: ["Travel"],
  services: ["Services"],
  charity: ["Charitable Giving"],
  investments: ["Investments"],
  retirement: ["Retirement Contributions"],
  savings: ["Savings"],
};

const normalize = (name: string): string => name.trim().toLowerCase();

const ICON_BY_CATEGORY = new Map<string, RowIconName>(
  Object.entries(ICON_GROUPS).flatMap(([icon, names]) => names.map((n): [string, RowIconName] => [normalize(n), icon as RowIconName])),
);

export function categoryIconFor(category: string | undefined): RowIconName {
  return ICON_BY_CATEGORY.get(normalize(category ?? "")) ?? CATEGORY_ICON_FALLBACK;
}

export const ROW_ICON_NAMES = Object.keys(ICONS) as RowIconName[];

const symbolId = (name: RowIconName): string => `row-icon-${name}`;

export function renderRowIcon(name: RowIconName): string {
  return `<svg class="txn-row-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#${symbolId(name)}"/></svg>`;
}

/** An icon as a CSS mask, for a glyph drawn by a stylesheet rather than by every row's markup (#2383) */
export function rowIconMask(name: RowIconName): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Every icon's drawing once, for the page wrapper: rows and htmx fragments swapped into the page reference it with <use> */
export function renderRowIconSprite(): string {
  const symbols = ROW_ICON_NAMES.map((n) => `<symbol id="${symbolId(n)}" viewBox="0 0 24 24">${ICONS[n]}</symbol>`).join("");
  return `<svg class="row-icon-sprite" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">${symbols}</svg>`;
}
