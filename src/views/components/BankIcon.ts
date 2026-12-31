import { escapeHtml } from "../BaseView";

interface BrandIcon {
  svg: string;
  color: string;
}

export const BANK_ICONS: Map<string, BrandIcon> = new Map([
  ["chase", { svg: '<path d="M4 6h7l-3 6H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><path d="M18 10h-7l3-6h4a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2z"/><path d="M10 18V11l6-3v7a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z"/>', color: "#117ACA" }],
  ["bank of america", { svg: '<path d="M11 2l-9 8h4v8h10v-8h4z"/>', color: "#012169" }],
  ["wells fargo", { svg: '<rect x="2" y="6" width="18" height="3" rx="1"/><rect x="2" y="13" width="18" height="3" rx="1"/><path d="M5 9v4M11 9v4M17 9v4"/>', color: "#D71E28" }],
  ["citi", { svg: '<path d="M2 14h18M2 14c0-6 4-10 9-10s9 4 9 10"/>', color: "#003B70" }],
  ["capital one", { svg: '<path d="M7 4l-5 8 5 8h8l5-8-5-8z"/>', color: "#004977" }],
  ["us bank", { svg: '<path d="M11 2l9 5v2H2V7z"/><path d="M4 10v6M8 10v6M14 10v6M18 10v6"/><rect x="2" y="16" width="18" height="3" rx="1"/>', color: "#D81E05" }],
  ["pnc", { svg: '<rect x="2" y="4" width="7" height="14" rx="1"/><rect x="13" y="4" width="7" height="14" rx="1"/>', color: "#F58025" }],
  ["truist", { svg: '<circle cx="11" cy="11" r="9"/><path d="M7 11h8M11 7v8" stroke-width="0" fill="var(--bg, #fff)"/>', color: "#8031A7" }],
  ["td bank", { svg: '<path d="M2 4h18v3H13v11H9V7H2z"/>', color: "#34A853" }],
  ["td", { svg: '<path d="M2 4h18v3H13v11H9V7H2z"/>', color: "#34A853" }],
  ["ally", { svg: '<circle cx="11" cy="11" r="9"/><circle cx="11" cy="11" r="5" fill="var(--bg, #fff)"/>', color: "#6B1F7C" }],
  ["charles schwab", { svg: '<circle cx="11" cy="11" r="9"/><path d="M7 11l3 3 5-6" stroke="var(--bg, #fff)" stroke-width="2" fill="none"/>', color: "#00A0DF" }],
  ["schwab", { svg: '<circle cx="11" cy="11" r="9"/><path d="M7 11l3 3 5-6" stroke="var(--bg, #fff)" stroke-width="2" fill="none"/>', color: "#00A0DF" }],
  ["fidelity", { svg: '<path d="M11 2C5 2 2 7 2 11s3 9 9 9c3 0 5-1 7-3l-5-5V6c0-2-1-4-2-4z"/>', color: "#498D00" }],
  ["vanguard", { svg: '<path d="M11 2l9 16H2z"/>', color: "#96151D" }],
  ["usaa", { svg: '<path d="M11 2l2.5 6H20l-5.3 4 2 6.3L11 14.5 5.3 18.3l2-6.3L2 8h6.5z"/>', color: "#003C71" }],
  ["discover", { svg: '<circle cx="11" cy="11" r="9"/><circle cx="14" cy="9" r="4" fill="var(--bg, #fff)"/>', color: "#FF6600" }],
  ["american express", { svg: '<rect x="2" y="4" width="18" height="14" rx="2"/><path d="M6 8h10M6 11h7M6 14h10" stroke="var(--bg, #fff)" stroke-width="1.5" fill="none"/>', color: "#006FCF" }],
  ["amex", { svg: '<rect x="2" y="4" width="18" height="14" rx="2"/><path d="M6 8h10M6 11h7M6 14h10" stroke="var(--bg, #fff)" stroke-width="1.5" fill="none"/>', color: "#006FCF" }],
  ["navy federal", { svg: '<path d="M11 2l-9 9h5v7h8v-7h5z"/><circle cx="11" cy="13" r="2"/>', color: "#003468" }],
  ["marcus", { svg: '<rect x="2" y="4" width="18" height="14" rx="2"/><path d="M6 14V8l4 6V8M14 8v6" stroke="var(--bg, #fff)" stroke-width="1.5" fill="none"/>', color: "#000000" }],
  ["goldman sachs", { svg: '<rect x="2" y="4" width="18" height="14" rx="2"/><path d="M6 14V8l4 6V8M14 8v6" stroke="var(--bg, #fff)" stroke-width="1.5" fill="none"/>', color: "#000000" }],
  ["sofi", { svg: '<circle cx="11" cy="11" r="9"/><path d="M7 13c1 2 3 3 4 3s3-1 4-3" stroke="var(--bg, #fff)" stroke-width="2" fill="none"/>', color: "#00DCBE" }],
  ["betterment", { svg: '<circle cx="11" cy="11" r="9"/><path d="M8 11h6M11 8v6" stroke="var(--bg, #fff)" stroke-width="2" fill="none"/>', color: "#1E4AE7" }],
  ["paypal", { svg: '<path d="M7 20l1-6h3c4 0 7-3 7-7s-2-5-6-5H6L3 20h4zm2-14h3c2 0 3 1 3 3s-2 4-4 4H8l1-7z"/>', color: "#003087" }],
  ["venmo", { svg: '<path d="M17 3c1 1.5 1.4 3 1.4 5 0 5-4.5 11.5-8 16H4L2 4l6-0.5 1.4 11c1.3-2 3-5.5 3-7.7 0-1.8-0.3-3-0.8-4z"/>', color: "#008CFF" }],
  ["robinhood", { svg: '<path d="M18 12c0 4-3 8-7 8s-7-4-7-8c0-2 1-4 3-6l4-4 4 4c2 2 3 4 3 6z"/>', color: "#00C805" }],
  ["wealthfront", { svg: '<path d="M2 14l4-8 3 4 3-6 3 6 3-4 4 8"/>', color: "#472EC4" }],
  ["citizens", { svg: '<circle cx="11" cy="11" r="9"/><path d="M8 8v6h6" stroke="var(--bg, #fff)" stroke-width="2" fill="none"/>', color: "#008243" }],
  ["regions", { svg: '<path d="M11 2l9 16H2z"/><path d="M11 7l5 9H6z" fill="var(--bg, #fff)"/>', color: "#00833D" }],
  ["fifth third", { svg: '<rect x="2" y="2" width="18" height="18" rx="2"/><path d="M7 7h8M7 11h6M7 15h8" stroke="var(--bg, #fff)" stroke-width="2" fill="none"/>', color: "#003B4C" }],
  ["huntington", { svg: '<circle cx="11" cy="11" r="9"/><path d="M6 11h10" stroke="var(--bg, #fff)" stroke-width="3" fill="none"/>', color: "#00703C" }],
  ["m&t bank", { svg: '<path d="M2 18V6l5 6 4-8 4 8 5-6v12"/>', color: "#00529B" }],
  ["synchrony", { svg: '<path d="M2 11c0-5 4-9 9-9s9 4 9 9"/><path d="M2 11c0 5 4 9 9 9s9-4 9-9"/>', color: "#000000" }],
  ["etrade", { svg: '<path d="M2 5h18l-3 4h-12l-3 4h18"/>', color: "#6633CC" }],
  ["e*trade", { svg: '<path d="M2 5h18l-3 4h-12l-3 4h18"/>', color: "#6633CC" }],
  ["merrill", { svg: '<path d="M11 2l3 7h7l-6 4 3 7-7-5-7 5 3-7-6-4h7z"/>', color: "#012169" }],
  ["merrill lynch", { svg: '<path d="M11 2l3 7h7l-6 4 3 7-7-5-7 5 3-7-6-4h7z"/>', color: "#012169" }],
]);

export type BankIconResult = { type: "brand"; svg: string; color: string } | { type: "letter"; letter: string; color: string } | null;

const LETTER_COLORS = [
  "#4A90D9", "#D94A4A", "#4AD98A", "#D9A84A", "#8A4AD9",
  "#D94A8A", "#4AD9D9", "#8AD94A", "#D9D94A", "#4A4AD9",
];

function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function bankIconFor(bankName: string | null | undefined): BankIconResult {
  if (!bankName || !bankName.trim()) return null;
  const normalized = bankName.trim().toLowerCase();
  const direct = BANK_ICONS.get(normalized);
  if (direct) return { type: "brand", svg: direct.svg, color: direct.color };
  let match: BrandIcon | undefined;
  BANK_ICONS.forEach((icon, key) => {
    if (!match && (normalized.includes(key) || key.includes(normalized))) {
      match = icon;
    }
  });
  if (match) return { type: "brand", svg: match.svg, color: match.color };
  const letter = bankName.trim().charAt(0).toUpperCase();
  const color = LETTER_COLORS[hashCode(normalized) % LETTER_COLORS.length];
  return { type: "letter", letter, color };
}

export function renderBankIcon(bankName: string | null | undefined): string {
  const icon = bankIconFor(bankName);
  if (!icon) return "";
  if (icon.type === "brand") {
    return `<svg class="bank-icon" viewBox="0 0 22 22" width="20" height="20" fill="${escapeHtml(icon.color)}" aria-hidden="true" focusable="false">${icon.svg}</svg>`;
  }
  return `<svg class="bank-icon bank-icon-letter" viewBox="0 0 22 22" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="11" fill="${escapeHtml(icon.color)}"/><text x="11" y="15.5" text-anchor="middle" fill="#fff" font-size="13" font-weight="600" font-family="system-ui, sans-serif">${escapeHtml(icon.letter)}</text></svg>`;
}
