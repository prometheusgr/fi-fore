// The start page's drawings (#2298): inline, in palette tokens, so nothing is fetched and each says in words what it shows.

import { escapeHtml } from "../BaseView";

function drawing(label: string, body: string): string {
  return `<svg class="how-art" role="img" aria-label="${escapeHtml(label)}" width="120" height="88" viewBox="0 0 120 88" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

export function planArt(): string {
  return drawing(
    "A plan: a list of what you expect each month",
    `<rect x="24" y="10" width="72" height="70" rx="6" fill="var(--surface)" stroke="var(--brand)" stroke-width="3" stroke-dasharray="7 6"/>
     <path d="M24 28 H96" stroke="var(--brand)" stroke-width="3"/>
     <circle cx="37" cy="41" r="4" fill="var(--needs)"/><circle cx="37" cy="54" r="4" fill="var(--wants)"/><circle cx="37" cy="67" r="4" fill="var(--savings)"/>
     <path d="M48 41 H84 M48 54 H76 M48 67 H80" stroke="var(--accent-border)" stroke-width="4"/>`,
  );
}

export function bankArt(): string {
  return drawing(
    "A bank sending charges",
    `<path d="M20 34 L56 14 L92 34 Z" fill="var(--accent-tint)" stroke="var(--brand)" stroke-width="3"/>
     <path d="M30 42 V64 M47 42 V64 M65 42 V64 M82 42 V64 M20 72 H92" stroke="var(--brand)" stroke-width="5"/>
     <rect x="82" y="50" width="32" height="26" rx="4" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.5"/>
     <path d="M89 59 H107 M89 67 H100" stroke="var(--accent)" stroke-width="2.5"/>`,
  );
}

export function checkInArt(): string {
  return drawing(
    "A charge matched to a plan item",
    `<rect x="8" y="20" width="44" height="48" rx="6" fill="var(--surface)" stroke="var(--accent)" stroke-width="3"/>
     <path d="M18 34 H42 M18 44 H36" stroke="var(--accent)" stroke-width="3"/>
     <rect x="68" y="20" width="44" height="48" rx="6" fill="var(--surface)" stroke="var(--brand)" stroke-width="3" stroke-dasharray="6 5"/>
     <path d="M78 34 H102 M78 44 H96" stroke="var(--accent-border)" stroke-width="4"/>
     <circle cx="60" cy="56" r="15" fill="var(--good)" stroke="var(--surface)" stroke-width="3"/>
     <path d="M53 56 L58 61 L67 51" stroke="var(--text-on-color)" stroke-width="3.5"/>`,
  );
}

export function aheadArt(): string {
  return drawing(
    "The months ahead, planned from today",
    `<path d="M10 76 H112" stroke="var(--border)" stroke-width="3"/>
     <path d="M12 60 L32 44 L48 50" stroke="var(--brand)" stroke-width="5"/>
     <path d="M48 50 L68 34 L84 38 L108 16" stroke="var(--accent)" stroke-width="5" stroke-dasharray="1 10"/>
     <circle cx="48" cy="50" r="6" fill="var(--surface)" stroke="var(--brand)" stroke-width="3"/>`,
  );
}

export function householdArt(): string {
  return drawing(
    "A made-up household",
    `<path d="M20 42 L60 12 L100 42" stroke="var(--brand)" stroke-width="5"/>
     <path d="M30 40 V78 H90 V40 L60 18 Z" fill="var(--surface)" stroke="var(--brand)" stroke-width="3"/>
     <rect x="42" y="58" width="9" height="12" rx="1" fill="var(--needs)"/><rect x="55" y="50" width="9" height="20" rx="1" fill="var(--wants)"/><rect x="68" y="44" width="9" height="26" rx="1" fill="var(--savings)"/>`,
  );
}

/** Between two steps: points right in a row, down when the steps stack. */
export function stepArrow(): string {
  return `<svg class="how-arrow" aria-hidden="true" width="32" height="24" viewBox="0 0 32 24" fill="none" stroke="var(--brand)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12 H28 M20 5 L28 12 L20 19"/></svg>`;
}

export function repeatArt(): string {
  return `<svg class="how-repeat-icon" aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--brand)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12 a8 8 0 0 1 14-5.3 L20 9 M20 4 V9 H15 M20 12 a8 8 0 0 1-14 5.3 L4 15 M4 20 V15 H9"/></svg>`;
}
