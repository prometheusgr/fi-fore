/** The month in review's "What changed since" card (#2633, design board 4): a rewritten review against the version before */

import type { LineChange, ReviewChanges, ReviewTotal, TotalChange } from "../../models/ReviewChanges";
import { escapeHtml, formatMoney } from "../BaseView";
import { renderLocalShortDate } from "../components/LocalDate";
import { whole } from "./monthLabels";

const TOTAL_LABELS: Record<ReviewTotal, string> = { moneyIn: "Money in", spent: "Spent", saved: "Saved", unplanned: "Unplanned" };

function missedWords(line: LineChange): string {
  const amount = formatMoney(line.amount);
  if (line.entered) return `${line.name} now missed (${amount})`;
  return `${line.name} ${line.income ? "came in" : "arrived"} (${amount}), no longer missed`;
}

function planWords(line: LineChange): string {
  const side = line.list === "over" ? "over" : "under";
  const amount = whole(line.amount);
  return line.entered ? `${line.name} now ${side} plan by ${amount}` : `${line.name} no longer ${side} plan (was ${amount} ${side})`;
}

function renderLine(line: LineChange): string {
  return `<li>${escapeHtml(line.list === "missed" ? missedWords(line) : planWords(line))}</li>`;
}

// The sign is a character, not a colour, so it reads the same to everyone.
function renderTotal(row: TotalChange): string {
  const signed = `${row.change > 0 ? "+" : "−"}${whole(Math.abs(row.change))}`;
  return `<li>${escapeHtml(TOTAL_LABELS[row.total])} <b>${escapeHtml(signed)}</b></li>`;
}

export function renderReviewChanges(changes: ReviewChanges | null): string {
  if (!changes || (changes.lines.length === 0 && changes.totals.length === 0)) return "";
  const lines = changes.lines.length ? `<ul class="review-changes">${changes.lines.map(renderLine).join("")}</ul>` : "";
  const totals = changes.totals.length ? `<ul class="review-changes review-changes-totals" aria-label="Totals">${changes.totals.map(renderTotal).join("")}</ul>` : "";
  return `<section class="month-card review-card" data-testid="review-changes" aria-labelledby="review-changes-title">
      <div class="month-card-head"><h2 class="month-card-title" id="review-changes-title">What changed since ${renderLocalShortDate(changes.since)}</h2></div>
      ${lines}${totals}
    </section>`;
}

export function getReviewChangesStyles(): string {
  return `
    .review-changes { margin: 0; padding-left: var(--space-4); display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--text-sm); color: var(--text); }
    .review-changes-totals { list-style: none; padding-left: 0; flex-direction: row; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin-top: var(--space-3); color: var(--text-muted); }
    .review-changes-totals b { color: var(--text); }`;
}
