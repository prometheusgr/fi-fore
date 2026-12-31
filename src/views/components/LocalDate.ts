/** Renders a stored timestamp's day for the viewer's timezone */

import { escapeHtml } from "../BaseView";
import {
  formatShortDate,
  isDateOnly,
  parseDbTimestamp,
  toLocalDateString,
} from "../../utils/dateUtils";

function renderLocalTime(value: string, marker: string, format: (day: string) => string = (day) => day): string {
  const parsed = isDateOnly(value) ? null : parseDbTimestamp(value);
  if (!parsed) return escapeHtml(isDateOnly(value) ? format(value) : value);
  // eslint-disable-next-line no-restricted-syntax -- machine-readable instant, not display
  return `<time datetime="${parsed.toISOString()}" ${marker}>${format(toLocalDateString(parsed))}</time>`;
}

/**
 * A timestamp becomes a <time> that public/local-date.js rewrites to the
 * browser's local day; the server's local day is the no-JS fallback.
 * Date-only values are already a calendar day and render as-is.
 */
export function renderLocalDate(value: string): string {
  return renderLocalTime(value, "data-local-date");
}

// "Nov 26" instead of the ISO day, like the other dates in a month view; the browser rewrites it to the viewer's day.
export function renderLocalShortDate(value: string): string {
  return renderLocalTime(value, 'data-local-date="short"', formatShortDate);
}

// Browser rewrites it to "today" / "N days ago"; the age depends on the viewer's day.
export function renderLocalAge(value: string): string {
  return renderLocalTime(value, "data-local-age");
}
