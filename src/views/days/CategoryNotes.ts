import type { CategoryReconciliationNote } from "../../models/Reconciliation";
import { escapeHtml } from "../BaseView";
import { htmxLink } from "../components/MonthLensBar";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { daysUrl } from "./DaysTabs";

// The notes column is nullable, whatever the model type says.
type Note = Pick<CategoryReconciliationNote, "category"> & { notes: string | null };

function editLink(month: string, label: string): string {
  return htmxLink(daysUrl({ month, tab: "categories" }), 'class="days-notes-edit" data-testid="days-notes-edit"', label);
}

/** Days › Ratio's Category notes card body (#2431): the month's notes, read-only, edited from a category on Categories */
export function renderCategoryNotesCard(notes: Note[], month: string): string {
  const written = notes.flatMap((note) => (note.notes?.trim() ? [{ category: note.category, notes: note.notes }] : []));
  if (written.length === 0) {
    return `<p class="lens-note">No category notes for ${escapeHtml(formatMonthDisplay(month, "long"))}. ${editLink(month, "Add one in Categories ›")}</p>`;
  }
  const items = written
    .map(
      (note) => `
      <li class="days-note" data-testid="category-note">
        <span class="days-note-category">${escapeHtml(note.category)}</span>
        <span class="days-note-text">${escapeHtml(note.notes)}</span>
      </li>`,
    )
    .join("");
  return `<ul class="days-notes">${items}</ul><p class="days-notes-more">${editLink(month, "Edit in Categories ›")}</p>`;
}

export function getCategoryNotesStyles(): string {
  return `
    .days-notes { list-style: none; margin: 0; padding: 0; }
    .days-note { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
    .days-note-category { font-weight: 600; }
    .days-note-text { white-space: pre-wrap; overflow-wrap: anywhere; }
    .days-notes-more { margin: var(--space-2) 0 0; font-size: var(--text-sm); }
    .days-notes-edit { color: var(--accent); }
    @media (max-width: 767.98px) { .days-notes-edit { display: inline-flex; align-items: center; min-height: var(--target-min); } }
  `;
}
