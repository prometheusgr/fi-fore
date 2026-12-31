/** A rule's evidence before Save (#2479): what it matches now, and what Save moves from where */

import type { RulePreview } from "../../models/CategoryRule";
import { escapeHtml } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function listWords(parts: string[]): string {
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function whichCharges(preview: RulePreview): string {
  const names = preview.descriptions.map(escapeHtml);
  if (names.length === 1 && preview.otherDescriptions === 0) return preview.matches === 1 ? `, ${names[0]}` : `, all ${names[0]}`;
  const more = preview.otherDescriptions > 0 ? [`${preview.otherDescriptions} more`] : [];
  return `: ${listWords([...names, ...more])}`;
}

function when(preview: RulePreview): string {
  if (!preview.firstDate || !preview.lastDate) return "";
  const first = formatShortDate(preview.firstDate);
  return preview.firstDate === preview.lastDate ? `, on ${first}` : `, ${first} to ${formatShortDate(preview.lastDate)}`;
}

function isAre(count: number): string {
  return count === 1 ? "is" : "are";
}

function whatSaveDoes(preview: RulePreview): string {
  const here = escapeHtml(preview.categoryName);
  const moving = preview.moves.reduce((sum, move) => sum + move.count, 0);
  if (moving > 0) {
    const from = preview.moves.map((move) => `${move.count} from ${escapeHtml(move.from)}`).join(", ");
    const already = preview.alreadyHere > 0 ? ` ${preview.alreadyHere} ${isAre(preview.alreadyHere)} already ${here}.` : "";
    return `Save moves ${moving} here: ${from}.${already}`;
  }
  if (preview.alreadyHere === preview.matches) {
    return preview.matches === 1 ? `It's already ${here}, so nothing moves.` : `All ${preview.matches} are already ${here}, so nothing moves.`;
  }
  const others = preview.matches - preview.alreadyHere;
  if (preview.alreadyHere === 0) return `None ${isAre(others)} ${here} yet, and ${others === 1 ? "it stays where it is" : "they stay where they are"}.`;
  return `${preview.alreadyHere} ${isAre(preview.alreadyHere)} already ${here}; the other ${others} ${others === 1 ? "stays where it is" : "stay where they are"}.`;
}

function handSet(preview: RulePreview): string {
  if (preview.handSet === 0) return "";
  return ` ${plural(preview.handSet, "you set by hand stays as it is", "you set by hand stay as they are")}.`;
}

/** The sentence under the pattern field; plain text with escaped descriptions */
export function renderRuleEvidence(preview: RulePreview): string {
  if (preview.matches === 0) return `Matches no charges now.${handSet(preview)} New imports that match file here.`;
  const head = `Matches ${plural(preview.matches, "charge", "charges")} now${whichCharges(preview)}${when(preview)}.`;
  return `${head} ${whatSaveDoes(preview)}${handSet(preview)} New imports file here.`;
}

export const RULE_EVIDENCE_PROMPT = "Type what the charges' descriptions contain.";
