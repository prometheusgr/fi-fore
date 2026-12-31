/** BaseView - Common utilities and formatting functions for all views */

import { formatDateLocal } from "../utils/dateUtils";
import { isHexColor } from "../utils/validation";
import { formatMoney } from "../utils/formatMoney";

export { formatMoney };

/** Formats a date string for display (timezone-safe) */
export function formatDate(dateStr: string): string {
  return formatDateLocal(dateStr);
}

// Stored colors may come from a restored backup, so only hex reaches an inline style.
export function cssColor(value: string | undefined | null, fallback: string): string {
  return isHexColor(value) ? value : fallback;
}

/** Escapes HTML characters in a string */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// JSON for a data-* attribute: quotes in user text must not end the attribute.
export function jsonAttr(value: unknown): string {
  return escapeHtml(JSON.stringify(value));
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Gets CSS class for positive/negative amounts */
export function getAmountClass(amount: number): string {
  if (amount < 0) {
    return "negative";
  } else if (amount > 0) {
    return "positive";
  } else {
    return "";
  }
}

/** Generates a sort link for table headers */
export function generateSortLink(
  currentSort: string,
  field: string,
  label: string,
  baseUrl: string
): string {
  // Determine if this field is currently sorted and in what direction
  const isCurrentField =
    currentSort === field || currentSort === `${field}-desc`;
  const isDesc = currentSort === `${field}-desc`;

  // Determine next sort direction
  const nextSort = isCurrentField && !isDesc ? `${field}-desc` : field;

  // Generate arrow indicator
  let arrow = "";
  if (isCurrentField) {
    arrow = isDesc ? " ▼" : " ▲";
  }

  return `<a href="${baseUrl}?sort=${nextSort}" 
             hx-get="${baseUrl}?sort=${nextSort}" 
             hx-target="#main" 
             hx-swap="innerHTML"
             style="text-decoration: none; color: inherit;">
            ${label}${arrow}
          </a>`;
}

/** Common page wrapper with navigation */
export function wrapWithNavigation(
  title: string,
  content: string,
  activeNav?: string,
): string {
  // Import here to avoid circular dependency
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deliberate lazy import breaks the BaseView/NavigationView cycle
  const { generatePageWrapper } = require("./NavigationView");
  return generatePageWrapper(title, content, activeNav);
}

/** Generates pagination controls */
export function generatePagination(
  currentPage: number,
  totalPages: number,
  baseUrl: string,
  targetId: string = "#main"
): string {
  if (totalPages <= 1) return "";

  const links = [];

  // Previous button
  if (currentPage > 1) {
    links.push(`
      <button hx-get="${baseUrl}?page=${currentPage - 1}" 
              hx-target="${targetId}" 
              hx-swap="innerHTML">
        ← Previous
      </button>
    `);
  }

  // Page numbers (show current page ± 2)
  const startPage = Math.max(1, currentPage - 2);
  const endPage = Math.min(totalPages, currentPage + 2);

  if (startPage > 1) {
    links.push(`
      <button hx-get="${baseUrl}?page=1" 
              hx-target="${targetId}" 
              hx-swap="innerHTML">
        1
      </button>
    `);
    if (startPage > 2) {
      links.push("<span>...</span>");
    }
  }

  for (let i = startPage; i <= endPage; i++) {
    const activeClass = i === currentPage ? ' class="active"' : "";
    links.push(`
      <button${activeClass}
              hx-get="${baseUrl}?page=${i}" 
              hx-target="${targetId}" 
              hx-swap="innerHTML">
        ${i}
      </button>
    `);
  }

  if (endPage < totalPages) {
    if (endPage < totalPages - 1) {
      links.push("<span>...</span>");
    }
    links.push(`
      <button hx-get="${baseUrl}?page=${totalPages}" 
              hx-target="${targetId}" 
              hx-swap="innerHTML">
        ${totalPages}
      </button>
    `);
  }

  // Next button
  if (currentPage < totalPages) {
    links.push(`
      <button hx-get="${baseUrl}?page=${currentPage + 1}" 
              hx-target="${targetId}" 
              hx-swap="innerHTML">
        Next →
      </button>
    `);
  }

  return `
    <div class="pagination">
      ${links.join("")}
    </div>
  `;
}

/** Generates a loading placeholder */
export function generateLoadingPlaceholder(
  message: string = "Loading..."
): string {
  return `
    <div class="loading-placeholder">
      <div class="spinner"></div>
      <p>${message}</p>
    </div>
  `;
}

/** Generates an error message display */
export function generateErrorMessage(error: string): string {
  return `
    <div class="error-message">
      <strong>Error:</strong> ${escapeHtml(error)}
    </div>
  `;
}

/** Creates a standardized page section with proper styling */
export function createPageSection(
  title: string,
  content: string,
  className: string = ""
): string {
  return `
    <section class="page-section ${className}">
      <div class="section-header">
        <h2>${escapeHtml(title)}</h2>
      </div>
      ${content}
    </section>
  `;
}

/** Creates a card component with consistent styling */
export function createCard(
  title: string,
  content: string,
  className: string = ""
): string {
  return `
    <div class="card ${className}">
      ${title ? `<h3>${escapeHtml(title)}</h3>` : ""}
      ${content}
    </div>
  `;
}

/** Creates a button with consistent styling */
export function createButton(
  text: string,
  type: "primary" | "success" | "secondary" = "primary",
  attributes: Record<string, string> = {},
  withSpinner: boolean = false
): string {
  const attrString = Object.entries(attributes)
    .map(([key, value]) => `${key}="${escapeHtml(value)}"`)
    .join(" ");

  const spinnerId = withSpinner ? `${attributes.id || "btn"}-spinner` : "";
  const spinnerHtml = withSpinner
    ? `
    <div id="${spinnerId}" class="spinner" style="display: none;">
      <div class="spinner-inner"></div>
    </div>
  `
    : "";

  return `
    <button class="btn btn-${type}" ${attrString}>
      <span class="button-text">${escapeHtml(text)}</span>
      ${spinnerHtml}
    </button>
  `;
}

/** Creates an alert/message component */
export function createAlert(
  message: string,
  type: "success" | "error" | "warning" | "info" = "info"
): string {
  return `
    <div class="alert alert-${type}">
      ${escapeHtml(message)}
    </div>
  `;
}

/** Creates a form group with label and input */
export function createFormGroup(
  label: string,
  input: string,
  id: string,
  required: boolean = false
): string {
  return `
    <div class="form-group">
      <label for="${escapeHtml(id)}" class="form-label">
        ${escapeHtml(label)}${required ? " *" : ""}
      </label>
      ${input}
    </div>
  `;
}

/** Creates a data table with consistent styling */
export function createDataTable(
  headers: string[],
  rows: string[][],
  className: string = "",
  sortable: boolean = false
): string {
  const headerClass = sortable ? "sortable-header" : "";

  const headerHtml = headers
    .map((header) => `<th class="${headerClass}">${escapeHtml(header)}</th>`)
    .join("");

  const rowsHtml = rows
    .map(
      (row) => `
      <tr>
        ${row.map((cell) => `<td>${cell}</td>`).join("")}
      </tr>
    `
    )
    .join("");

  return `
    <div class="table-container">
      <table class="data-table ${className}">
        <thead>
          <tr>${headerHtml}</tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `;
}
