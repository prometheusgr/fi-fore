import { escapeHtml } from "../BaseView";
import { PURPOSE_LINES, type PurposeLineId } from "../../models/PurposeLines";

// UX.md - Tone: one muted line under a page's heading, the outcome for the household in plain words.
export function renderPurposeLine(id: PurposeLineId): string {
  return `<p class="purpose-line" data-testid="purpose-line">${escapeHtml(PURPOSE_LINES[id])}</p>`;
}
