/** CategoryNotesEditor - Inline notes editor for category reconciliation */

import { escapeHtml } from "../../BaseView";

/** Generates a category notes editor with display and edit modes */
export function generateCategoryNotesEditor(
  categoryId: number | string,
  category: string,
  notes: string,
  month: string,
  forecastContextHtml: string = ""
): string {
  return `
    <div class="category-notes-display ${notes ? "has-notes" : "empty"}"
         id="notes-display-${categoryId}"
         data-action="edit-category-notes"
         data-notes-id="${escapeHtml(String(categoryId))}"
         data-category="${escapeHtml(category)}"
         data-month="${escapeHtml(month)}">
      ${notes ? escapeHtml(notes) : "Click to add notes..."}
    </div>
    <div class="category-notes-edit" id="notes-edit-${categoryId}">
      ${forecastContextHtml}
      <textarea class="category-notes-textarea"
                id="notes-textarea-${categoryId}"
                placeholder="Enter notes for this category...">${
                  notes || ""
                }</textarea>
      <div class="category-notes-buttons">
        <button type="button" class="btn btn-success btn-save-notes"
                data-action="save-category-notes"
                data-notes-id="${escapeHtml(String(categoryId))}"
                data-category="${escapeHtml(category)}"
                data-month="${escapeHtml(month)}">
          Save
        </button>
        <button type="button" class="btn btn-secondary btn-cancel-notes"
                data-action="cancel-category-notes"
                data-notes-id="${escapeHtml(String(categoryId))}">
          Cancel
        </button>
      </div>
    </div>
  `;
}
