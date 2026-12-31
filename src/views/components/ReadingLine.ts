import { escapeHtml } from "../BaseView";
import { htmxLink } from "./MonthLensBar";
import type { ReadingPart } from "../../services/readings";
import type { MonthReadingLine } from "../../services/ReadingsService";

const OTHER = "other";

function renderPart(part: ReadingPart, categoryUrl: (category: string) => string): string {
  const text = escapeHtml(`${part.category} ${part.share}%`);
  return part.category === OTHER ? text : htmxLink(categoryUrl(part.category), 'data-testid="reading-part"', text);
}

// PRODUCT.md - Stance: a fact in the helper's words, parts linked to their rows; no color, no advice.
export function renderReadingLine(line: MonthReadingLine | null | undefined, categoryUrl: (category: string) => string): string {
  if (!line) return "";
  const { before, parts, after } = line.pieces;
  const body = `${escapeHtml(before)}${parts.map((part) => renderPart(part, categoryUrl)).join(", ")}${escapeHtml(after)}`;
  return `<p class="ratio-footnote month-reading" data-testid="month-reading">${body}</p>`;
}
