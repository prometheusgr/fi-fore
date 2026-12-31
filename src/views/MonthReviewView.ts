/** The month in review (#2631, design board 5): one checked-in month's picture, under Trends */

import type { MissedCharge, MonthEndBalanceGap, MonthReview, RatioRow, ReviewLine, UnplannedCharges } from "../models/MonthReview";
import { formatMonthDisplay, formatShortDate, monthWords } from "../utils/dateUtils";
import { escapeHtml, formatMoney, wrapWithNavigation } from "./BaseView";
import { bucketColor } from "./components/BucketColor";
import { renderPeriodRow } from "./components/PeriodRow";
import { CELL_MARK_MIN } from "../models/MonthTrends";
import { getMonthNoteStyles, renderMonthNote } from "./month/MonthNote";
import { getMonthTrendsStyles } from "./month/MonthTrendsStyles";
import { whole } from "./month/monthLabels";
import { getReviewChangesStyles, renderReviewChanges } from "./month/ReviewChanges";
import { headlineSentence, monthName, renderCheckInLink, renderReviewStateIcon, reviewStateWords, reviewTitle } from "./month/ReviewWords";

export interface MonthReviewPageData {
  review: MonthReview;
  note?: string;
  today: string;
}

type Tone = "good" | "over" | "neutral";

// Under a dollar either way reads as on plan, as whole-dollar figures show it.
const ON_PLAN_WITHIN = 1;

interface DeltaWords {
  up: string;
  down: string;
  upTone: Tone;
  downTone: Tone;
}

// The glyph repeats the words beside it, so a screen reader skips it.
function arrow(up: boolean): string {
  return `<span aria-hidden="true">${up ? "▲" : "▼"}</span>`;
}

function delta(diff: number, words: DeltaWords): { html: string; tone: Tone } {
  if (Math.abs(diff) < ON_PLAN_WITHIN) return { html: `<span class="review-delta">on plan</span>`, tone: "neutral" };
  const up = diff > 0;
  const tone = up ? words.upTone : words.downTone;
  return { html: `<span class="review-delta is-${tone}">${arrow(up)} ${escapeHtml(whole(Math.abs(diff)))} ${escapeHtml(up ? words.up : words.down)}</span>`, tone };
}

const MONEY_IN: DeltaWords = { up: "above plan", down: "below plan", upTone: "good", downTone: "neutral" };
const SPENT: DeltaWords = { up: "over plan", down: "under plan", upTone: "over", downTone: "good" };
const SAVED: DeltaWords = { up: "more than planned", down: "less than planned", upTone: "good", downTone: "neutral" };

function charges(count: number): string {
  return `${count} ${count === 1 ? "charge" : "charges"}`;
}

function renderFigure(key: string, label: string, figure: string, plan: string, change: { html: string; tone: Tone }): string {
  return `<li data-testid="review-figure-${key}" class="review-figure is-${change.tone}">
      <span class="review-figure-label">${escapeHtml(label)}</span>
      <span class="review-figure-value">${figure}</span>
      <span class="review-figure-plan is-forecast">${plan}</span>
      ${change.html}
    </li>`;
}

function renderUnplannedFigure(unplanned: UnplannedCharges, typical: number | null): string {
  const against = typical === null ? "no typical month yet" : `typical ${whole(typical)} a month`;
  return renderFigure("unplanned", "Unplanned", escapeHtml(charges(unplanned.count)), escapeHtml(whole(unplanned.amount)), {
    html: `<span class="review-delta">${escapeHtml(against)}</span>`,
    tone: "neutral",
  });
}

function renderFigures(review: MonthReview): string {
  const { actual, plan } = review;
  const money = (key: string, label: string, line: "moneyIn" | "spent" | "saved", words: DeltaWords) =>
    actual
      ? renderFigure(key, label, escapeHtml(whole(actual[line])), `plan ${escapeHtml(whole(plan[line]))}`, delta(actual[line] - plan[line], words))
      : renderFigure(key, label, "—", `plan ${escapeHtml(whole(plan[line]))}`, { html: `<span class="review-delta">no figures</span>`, tone: "neutral" });
  return `<ul class="review-figures" aria-label="${escapeHtml(monthName(review.month))} against plan">
      ${money("moneyIn", "Money in", "moneyIn", MONEY_IN)}
      ${money("spent", "Spent", "spent", SPENT)}
      ${money("saved", "Saved", "saved", SAVED)}
      ${renderUnplannedFigure(review.unplanned, review.typicalUnplanned)}
    </ul>`;
}

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value)}%`;
}

function renderRatioRow(row: RatioRow): string {
  const swatch = `<span class="review-swatch" style="background: ${escapeHtml(bucketColor(row.bucket, row.colorCode))}" aria-hidden="true"></span>`;
  return `<tr><th scope="row">${swatch}${escapeHtml(row.bucket)}</th><td>${percent(row.actual)}</td><td class="is-forecast">${percent(row.plan)}</td><td>${percent(row.target)}</td></tr>`;
}

function renderCard(testId: string, title: string, body: string, note = ""): string {
  const id = `${testId}-title`;
  return `<section class="month-card review-card" data-testid="${testId}" aria-labelledby="${id}">
      <div class="month-card-head"><h2 class="month-card-title" id="${id}">${escapeHtml(title)}</h2>${note ? `<span class="month-card-note">${escapeHtml(note)}</span>` : ""}</div>
      ${body}
    </section>`;
}

function renderRatio(review: MonthReview): string {
  if (review.ratio.length === 0) return "";
  const head = `<thead><tr><th scope="col">Bucket</th><th scope="col">${escapeHtml(monthName(review.month))}</th><th scope="col">Plan</th><th scope="col">Target</th></tr></thead>`;
  return renderCard("review-ratio", "The ratio", `<table class="review-table">${head}<tbody>${review.ratio.map(renderRatioRow).join("")}</tbody></table>`, "share of money in");
}

function changeCell(diff: number | null, format: (amount: number) => string): string {
  if (diff === null) return "<td>—</td>";
  if (Math.abs(diff) < ON_PLAN_WITHIN) return "<td>same</td>";
  return `<td>${arrow(diff > 0)}<span class="sr-only">${diff > 0 ? "up" : "down"}</span> ${escapeHtml(format(Math.abs(diff)))}</td>`;
}

function renderPrevious(review: MonthReview): string {
  const { previous, actual } = review;
  const before = previous.flows;
  const row = (label: string, was: string, now: string, change: string) => `<tr><th scope="row">${label}</th><td>${was}</td><td>${now}</td>${change}</tr>`;
  const money = (label: string, line: "spent" | "saved") =>
    row(
      label,
      before ? escapeHtml(whole(before[line])) : "—",
      actual ? escapeHtml(whole(actual[line])) : "—",
      changeCell(before && actual ? actual[line] - before[line] : null, whole),
    );
  const unplanned = row("Unplanned", charges(previous.unplanned.count), charges(review.unplanned.count), changeCell(review.unplanned.count - previous.unplanned.count, String));
  const head = `<thead><tr><th scope="col"><span class="sr-only">Line</span></th><th scope="col">${escapeHtml(monthName(previous.month))}</th><th scope="col">${escapeHtml(monthName(review.month))}</th><th scope="col">Change</th></tr></thead>`;
  return renderCard("review-previous", `Compared with ${monthName(previous.month)}`, `<table class="review-table">${head}<tbody>${money("Spent", "spent")}${money("Saved", "saved")}${unplanned}</tbody></table>`);
}

function renderLines(testId: string, title: string, lines: ReviewLine[], over: boolean): string {
  const word = over ? "over" : "under";
  const empty = over ? `Nothing ran ${whole(CELL_MARK_MIN)} or more over plan.` : `Nothing came in ${whole(CELL_MARK_MIN)} or more under plan.`;
  if (lines.length === 0) return renderCard(testId, title, `<p class="month-sentence">${escapeHtml(empty)}</p>`);
  const gap = (amount: number) => `<td class="review-gap is-${over ? "over" : "good"}">${arrow(over)} ${escapeHtml(whole(amount))} ${word}</td>`;
  const rows = lines.map((line) => {
    const tag = line.unplanned ? ' <span class="review-tag">unplanned</span>' : "";
    return `<tr><th scope="row">${escapeHtml(line.category)}${tag}</th><td>${escapeHtml(whole(line.actual))}</td><td class="is-forecast">${escapeHtml(whole(line.plan))}</td>${gap(line.gap)}</tr>`;
  });
  const total = lines.reduce((sum, line) => sum + line.gap, 0);
  const head = `<thead><tr><th scope="col">Category</th><th scope="col">Spent</th><th scope="col">Plan</th><th scope="col">${over ? "Over" : "Under"}</th></tr></thead>`;
  const foot = `<tfoot><tr><th scope="row">Total</th><td></td><td></td>${gap(total)}</tr></tfoot>`;
  return renderCard(testId, title, `<table class="review-table">${head}<tbody>${rows.join("")}</tbody>${foot}</table>`, `by ${whole(CELL_MARK_MIN)} or more`);
}

function dueWords(charge: MissedCharge): string {
  return charge.due ? formatShortDate(charge.due) : formatMonthDisplay(charge.month, "long");
}

function renderMissedTable(items: MissedCharge[], caption: string): string {
  const rows = items.map(
    (item) =>
      `<tr><th scope="row">${escapeHtml(item.name)}<span class="review-sub">${escapeHtml(item.category)}</span></th><td>${escapeHtml(dueWords(item))}</td><td class="is-forecast">${escapeHtml(formatMoney(item.amount))}</td></tr>`,
  );
  const total = items.reduce((sum, item) => sum + item.amount, 0);
  const head = `<thead><tr><th scope="col">Plan item</th><th scope="col">Due</th><th scope="col">Amount</th></tr></thead>`;
  const foot = `<tfoot><tr><th scope="row">Total</th><td>${items.length} missed</td><td>${escapeHtml(formatMoney(total))}</td></tr></tfoot>`;
  return `<table class="review-table"><caption class="review-caption">${escapeHtml(caption)}</caption>${head}<tbody>${rows.join("")}</tbody>${foot}</table>`;
}

function renderMissed(missed: MissedCharge[]): string {
  const charges = missed.filter((item) => !item.income);
  const income = missed.filter((item) => item.income);
  const chargeList = charges.length ? renderMissedTable(charges, "Charges") : `<p class="month-sentence">Every planned charge came.</p>`;
  const incomeList = income.length ? renderMissedTable(income, "Money in that never came") : "";
  return renderCard("review-missed", "Missed charges", `${chargeList}${incomeList}`, "planned, never seen");
}

function yearSentence(review: MonthReview): string {
  const effect = review.yearEffect!;
  const name = monthName(review.month);
  const year = `${effect.year} counts ${whole(effect.yearSaved)} saved against ${whole(effect.yearPlanSaved)} planned.`;
  if (Math.abs(effect.change) < ON_PLAN_WITHIN) return `${name} saved what it planned, so ${year}`;
  return `${name} saved ${whole(Math.abs(effect.change))} ${effect.change > 0 ? "more" : "less"} than planned, so ${year}`;
}

function renderYearEffect(review: MonthReview): string {
  if (!review.yearEffect) return "";
  return renderCard("review-year", "What it did to the plan", `<p class="month-sentence">${escapeHtml(yearSentence(review))}</p>`);
}

function renderBalanceGap(gap: MonthEndBalanceGap, month: string): string {
  const words = `${gap.accountName} ends ${monthName(month)} ${whole(gap.difference)} off your bank's balance on ${formatShortDate(gap.balanceDate)}.`;
  return `<p class="alert alert-warning review-balance" data-testid="review-balance-gap">${escapeHtml(words)}</p>`;
}

function renderStateLine(review: MonthReview): string {
  const link = review.state === "checked-in" ? "" : renderCheckInLink(review.month, "review-check-in");
  return `<p class="review-state" data-testid="review-state">${renderReviewStateIcon(review)}<span>${escapeHtml(`${reviewTitle(review.month)} · ${reviewStateWords(review)}`)}</span>${link}</p>`;
}

function renderNotYet(review: MonthReview): string {
  const name = monthName(review.month);
  const words =
    review.state === "running"
      ? `${name} is still running. Its review comes once it has ended and is checked in.`
      : review.state === "ahead"
        ? `${name} hasn't started yet. Its review comes once it has ended and is checked in.`
        : `${name} has no transactions to review.`;
  return `<section class="month-card review-card" data-testid="review-not-yet" aria-label="${escapeHtml(reviewTitle(review.month))}"><p class="month-sentence">${escapeHtml(words)}</p><p class="month-sentence">${renderCheckInLink(review.month, "review-check-in")}</p></section>`;
}

function renderReview(review: MonthReview, note: string): string {
  return `<section class="month-card review-card review-lead" aria-labelledby="review-headline">
      ${renderStateLine(review)}
      <h2 class="review-headline" id="review-headline" data-testid="review-headline">${escapeHtml(headlineSentence(review.month, review.headline))}</h2>
      ${review.balanceGaps.map((gap) => renderBalanceGap(gap, review.month)).join("")}
      ${renderFigures(review)}
    </section>
    ${renderReviewChanges(review.changes)}
    <div class="review-pair">${renderRatio(review)}${renderPrevious(review)}</div>
    ${renderLines("review-over", "Over plan", review.over, true)}
    ${renderLines("review-under", "Under plan", review.under, false)}
    ${renderMissed(review.missed)}
    ${renderYearEffect(review)}
    ${renderMonthNote({ month: review.month, note, editing: false })}`;
}

export function renderMonthReviewPage({ review, note = "", today }: MonthReviewPageData): string {
  const ended = review.state === "checked-in" || review.state === "checking-in";
  const content = `<style>${getMonthTrendsStyles()}${getMonthReviewStyles()}${getMonthNoteStyles()}${getReviewChangesStyles()}</style>
    <div class="month-review" data-testid="month-review" data-month="${escapeHtml(review.month)}">
      ${renderPeriodRow({ idPrefix: "review-period", label: formatMonthDisplay(review.month, "long"), relative: monthWords(review.month, today) })}
      ${ended ? renderReview(review, note) : renderNotYet(review)}
    </div>`;
  return wrapWithNavigation(`Trends · ${reviewTitle(review.month)}`, content, "months");
}

export function getMonthReviewStyles(): string {
  return `
    .review-state { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-2); color: var(--text-muted); font-size: var(--text-sm); }
    .review-state a { margin-left: auto; color: var(--accent-hover); min-height: var(--target-min); display: inline-flex; align-items: center; }
    .review-state-icon { display: inline-flex; color: var(--accent); }
    .review-state-icon.is-updating { color: var(--attention); }
    .review-state-icon .txn-row-svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .review-headline { margin: 0 0 var(--space-3); font-size: var(--text-lg); line-height: 1.35; color: var(--text); }
    .review-balance { margin: 0 0 var(--space-3); }
    .review-figures { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-3); }
    .review-figure { display: flex; flex-direction: column; gap: 2px; padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--card-radius); min-width: 0; }
    .review-figure.is-over { border-color: var(--danger-border); background: var(--danger-tint); }
    .review-figure.is-good { border-color: var(--good-border); background: var(--good-tint); }
    .review-figure-label { color: var(--text-muted); font-size: var(--text-sm); }
    .review-figure-value { font-size: var(--text-xl); font-weight: 700; color: var(--text); }
    .review-figure-plan { color: var(--text-muted); font-size: var(--text-sm); }
    .review-delta { font-size: var(--text-sm); color: var(--text); }
    .review-delta.is-over, .review-gap.is-over { color: var(--danger); }
    .review-delta.is-good, .review-gap.is-good { color: var(--good); }
    .review-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--space-4); }
    .review-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
    .review-table th, .review-table td { padding: var(--space-2) var(--space-2); border-bottom: 1px solid var(--border); text-align: right; vertical-align: top; }
    .review-table th[scope="row"], .review-table thead th:first-child { text-align: left; font-weight: 600; }
    .review-table thead th { color: var(--text-muted); font-weight: 600; font-size: var(--text-xs); }
    .review-table tfoot th, .review-table tfoot td { border-bottom: none; font-weight: 700; }
    .review-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: var(--space-2); }
    .review-tag { display: inline-block; margin-left: var(--space-1); padding: 0 6px; border: 1px solid var(--attention-border); border-radius: 999px; background: var(--attention-tint); color: var(--text); font-size: var(--text-xs); font-weight: 400; }
    .review-caption { caption-side: top; text-align: left; padding: var(--space-2) 0 var(--space-1); color: var(--text-muted); font-size: var(--text-xs); font-weight: 600; }
    .review-sub { display: block; color: var(--text-muted); font-size: var(--text-xs); font-weight: 400; }
    @media (max-width: 899.98px) { .review-pair { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 767.98px) { .review-figures { grid-template-columns: repeat(2, minmax(0, 1fr)); } }`;
}
