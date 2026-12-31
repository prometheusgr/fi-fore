// The one line saying how many charges have no category, linking to Categories' To sort (#769, #2480).

import { escapeHtml } from "../BaseView";
import { toSortUrl } from "../../models/CategoriesPage";

export const MERCHANTS_LINK_LABEL = "Sort them →";

export function uncategorizedSentence(count: number): string {
  return `${count} ${count === 1 ? "transaction has" : "transactions have"} no category`;
}

// The one line on Transactions and Days' Needs review; hidden when nothing needs a category.
export function renderUncategorizedMerchantsLine(
  count: number,
  span: { importedFrom?: string; importedTo?: string } = {},
): string {
  if (count <= 0) return "";
  const url = escapeHtml(toSortUrl(span));
  return `
    <style>${getMerchantLineStyles()}</style>
    <p class="uncategorized-merchants-line" data-testid="uncategorized-merchants-line">
      ${uncategorizedSentence(count)}.
      <a href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="uncategorized-merchants-link">${MERCHANTS_LINK_LABEL}</a>
    </p>
  `;
}

function getMerchantLineStyles(): string {
  return `
    .uncategorized-merchants-line { margin: 0 0 16px; }
    .uncategorized-merchants-line a { color: var(--primary-color); }
  `;
}
