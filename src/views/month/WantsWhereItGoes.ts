import type { WantsCategory, WantsMerchant, WantsWhereItGoes } from "../../models/MonthTrends";
import { formatMonthDisplay, getMonthEndDate } from "../../utils/dateUtils";
import { escapeHtml } from "../BaseView";
import { whole } from "./monthLabels";

// A share that moved less than a point reads as unchanged.
const SHARE_POINT = 1;

function transactionsUrl(category: string, month: string): string {
  return `/api/transactions?categoryLeaf=${encodeURIComponent(category)}&dateFrom=${month}-01&dateTo=${getMonthEndDate(month)}`;
}

export function spanWords(months: string[]): string {
  const name = (month: string) => formatMonthDisplay(month, "name");
  const sameYear = months[0].slice(0, 4) === months[months.length - 1].slice(0, 4);
  const first = sameYear ? name(months[0]) : formatMonthDisplay(months[0], "long");
  return `${first} to ${sameYear ? name(months[months.length - 1]) : formatMonthDisplay(months[months.length - 1], "long")}`;
}

function shareMove(category: WantsCategory): string {
  const change = category.shareChange ?? 0;
  if (Math.abs(change) < SHARE_POINT) return "";
  const points = Math.round(Math.abs(change));
  return `; share ${change > 0 ? "up" : "down"} ${points} point${points === 1 ? "" : "s"}`;
}

/** The category's month against its average a month, as a fact; none with one full month to average */
export function changeWords(category: WantsCategory, months: string[]): string {
  if (months.length < 2) return "";
  const gap = Math.round(category.change);
  const average = whole(category.average);
  const against = gap === 0 ? `Same as its average of ${average}` : `${whole(Math.abs(gap))} ${gap > 0 ? "above" : "below"} its average of ${average}`;
  return `${against} a month, ${spanWords(months)}${shareMove(category)}.`;
}

function renderMerchant(merchant: WantsMerchant): string {
  return `<li class="month-wants-merchant${merchant.other ? " is-other" : ""}"><span>${escapeHtml(merchant.name)}</span><span class="month-wants-amount">${whole(merchant.amount)}</span></li>`;
}

function renderFigure(category: WantsCategory): string {
  return `<span class="month-wants-figure">${whole(category.amount)} <span class="month-wants-share">${Math.round(category.share)}% of Wants</span></span>`;
}

function renderBar(category: WantsCategory): string {
  return `<span class="month-wants-bar" aria-hidden="true"><span style="width:${Math.min(100, Math.max(0, category.share)).toFixed(1)}%"></span></span>`;
}

function renderCategory(category: WantsCategory, wants: WantsWhereItGoes, testId = "month-wants-category"): string {
  const url = escapeHtml(transactionsUrl(category.category, wants.month));
  const change = changeWords(category, wants.months);
  return `<li class="month-wants-category" data-testid="${testId}" data-category="${escapeHtml(category.category)}">
      <div class="month-wants-head"><a class="month-wants-name" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true">${escapeHtml(category.category)}</a>${renderFigure(category)}</div>
      ${renderBar(category)}
      ${change ? `<p class="month-wants-change" data-testid="month-wants-change">${escapeHtml(change)}</p>` : ""}
      <ul class="month-wants-merchants" aria-label="${escapeHtml(`${category.category} by merchant`)}">${category.merchants.map(renderMerchant).join("")}</ul>
    </li>`;
}

// A parent opens to its children (#2697); closed by default, and its summary holds no link, so the whole row toggles.
function renderGroup(group: WantsCategory, wants: WantsWhereItGoes): string {
  const change = changeWords(group, wants.months);
  return `<li class="month-wants-category" data-testid="month-wants-category" data-category="${escapeHtml(group.category)}">
      <details class="month-wants-group" data-testid="month-wants-group">
        <summary class="month-wants-summary"><span class="month-wants-head"><span class="month-wants-name">${escapeHtml(group.category)}</span>${renderFigure(group)}</span>
        ${renderBar(group)}
        ${change ? `<span class="month-wants-change" data-testid="month-wants-change">${escapeHtml(change)}</span>` : ""}</summary>
        <ol class="month-wants-children" aria-label="${escapeHtml(`${group.category} by category`)}">${group.children.map((child) => renderCategory(child, wants, "month-wants-child")).join("")}</ol>
      </details>
    </li>`;
}

const renderRow = (category: WantsCategory, wants: WantsWhereItGoes): string => (category.children.length > 0 ? renderGroup(category, wants) : renderCategory(category, wants));

function sentence(wants: WantsWhereItGoes): string {
  const month = formatMonthDisplay(wants.month, "long");
  if (wants.categories.length === 0) return `No Wants spending in ${month}.`;
  const count = wants.categories.length;
  return `Wants in ${month} came to ${whole(wants.total)} across ${count} categor${count === 1 ? "y" : "ies"}.`;
}

/** Month › Wants, Where it goes (#2581): the last full month's Wants by parent category (#2697), largest first, each category with its top merchants */
export function renderWantsWhereItGoes(wants: WantsWhereItGoes | null): string {
  if (!wants) return "";
  return `<section class="card month-card month-wants" data-testid="month-wants" aria-labelledby="month-wants-title">
    <div class="month-card-head"><h2 class="month-card-title" id="month-wants-title">Wants · Where it goes</h2><span class="month-card-note">${escapeHtml(formatMonthDisplay(wants.month, "long"))}, by category and merchant</span></div>
    <p class="month-sentence" data-testid="month-wants-reading">${escapeHtml(sentence(wants))}</p>
    ${wants.categories.length ? `<ol class="month-wants-list">${wants.categories.map((category) => renderRow(category, wants)).join("")}</ol>` : ""}
  </section>`;
}

// A bank description can hold Markdown's own marks; the export keeps them as text.
const markdownText = (text: string): string => text.replace(/[\\`*_[\]#|<>]/g, "\\$&");

function categoryMarkdown(category: WantsCategory, months: string[], indent: string): string[] {
  const change = changeWords(category, months);
  const head = `${indent}- ${markdownText(category.category)} ${whole(category.amount)}, ${Math.round(category.share)}% of Wants.${change ? ` ${change}` : ""}`;
  const below = category.children.length > 0
    ? category.children.flatMap((child) => categoryMarkdown(child, months, `${indent}  `))
    : category.merchants.map((merchant) => `${indent}  - ${markdownText(merchant.name)} ${whole(merchant.amount)}`);
  return [head, ...below];
}

/** Where it goes for the Markdown export: the same sentence, each category with its children or merchants nested under it */
export function wantsMarkdown(wants: WantsWhereItGoes | null): string[] {
  if (!wants) return [];
  const categories = wants.categories.flatMap((category) => categoryMarkdown(category, wants.months, ""));
  return [`## Wants · Where it goes, ${formatMonthDisplay(wants.month, "long")}`, "", sentence(wants), "", ...categories, ""];
}
