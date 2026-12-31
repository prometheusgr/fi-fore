/** The month in review's "Your note" card (#2632): the note, or its editor; htmx swaps it in place */

import { MONTH_NOTE_MAX_LENGTH } from "../../models/MonthNote";
import { escapeHtml } from "../BaseView";
import { monthName } from "./ReviewWords";

export interface MonthNoteData {
  month: string;
  note: string;
  editing: boolean;
}

const NOTE_URL = "/api/month/review/note";
const NOTE_ID = "review-note";

function noteUrl(month: string, edit: boolean): string {
  return `${NOTE_URL}?month=${encodeURIComponent(month)}${edit ? "&edit=1" : ""}`;
}

function swapAttrs(url: string): string {
  return `hx-get="${escapeHtml(url)}" hx-target="#${NOTE_ID}" hx-swap="outerHTML"`;
}

function renderEditor({ month, note }: MonthNoteData): string {
  const name = monthName(month);
  const clear = note
    ? `<button type="button" class="btn btn-secondary btn-sm" data-testid="month-note-clear" hx-post="${NOTE_URL}" hx-vals='{"note":""}' hx-target="#${NOTE_ID}" hx-swap="outerHTML">Clear</button>`
    : "";
  return `<form class="review-note-form" hx-post="${NOTE_URL}" hx-target="#${NOTE_ID}" hx-swap="outerHTML">
      <input type="hidden" name="month" value="${escapeHtml(month)}">
      <label class="sr-only" for="review-note-text">Your note about ${escapeHtml(name)}</label>
      <textarea id="review-note-text" name="note" rows="4" maxlength="${MONTH_NOTE_MAX_LENGTH}" placeholder="A note about ${escapeHtml(name)}" autofocus>${escapeHtml(note)}</textarea>
      <p class="review-note-hint">Up to ${MONTH_NOTE_MAX_LENGTH} characters, plain text.</p>
      <div class="review-note-actions">
        <button type="submit" class="btn btn-primary btn-sm" data-testid="month-note-save">Save</button>
        <button type="button" class="btn btn-secondary btn-sm" data-testid="month-note-cancel" ${swapAttrs(noteUrl(month, false))}>Cancel</button>
        ${clear}
      </div>
    </form>`;
}

function renderShown({ month, note }: MonthNoteData): string {
  const name = monthName(month);
  const edit = (label: string) => `<button type="button" class="btn btn-secondary btn-sm" data-testid="month-note-edit" ${swapAttrs(noteUrl(month, true))}>${label}</button>`;
  if (!note) return `<p class="month-sentence">Add a note about ${escapeHtml(name)}.</p><div class="review-note-actions">${edit("Add a note")}</div>`;
  return `<p class="review-note-text">${escapeHtml(note)}</p><div class="review-note-actions">${edit("Edit")}</div>`;
}

export function renderMonthNote(data: MonthNoteData): string {
  const title = "Your note";
  return `<section class="month-card review-card" id="${NOTE_ID}" data-testid="review-note" aria-labelledby="${NOTE_ID}-title">
      <div class="month-card-head"><h2 class="month-card-title" id="${NOTE_ID}-title">${title}</h2></div>
      ${data.editing ? renderEditor(data) : renderShown(data)}
    </section>`;
}

export function getMonthNoteStyles(): string {
  return `
    .review-note-text { margin: 0 0 var(--space-3); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
    .review-note-form textarea { width: 100%; box-sizing: border-box; font: inherit; padding: var(--space-2); border: 1px solid var(--border-strong); border-radius: var(--card-radius); color: var(--text); }
    .review-note-hint { margin: var(--space-1) 0 var(--space-2); color: var(--text-muted); font-size: var(--text-xs); }
    .review-note-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }`;
}
