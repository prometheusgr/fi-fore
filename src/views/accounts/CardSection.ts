/** A card's page, below its reading: spent and paid by month, this month by category, how it's paid (#2471, design A1) */

import type { AccountCardSection, CardCategorySpend, CardChartMonth } from "../../models/AccountPage";
import { bucketKey } from "../../models/Bucket";
import type { ProjectedCardPayment } from "../../models/CardPaymentPattern";
import { escapeHtml, formatMoney } from "../BaseView";
import { getCardPaymentPatternStyles, renderCardPaymentPattern, renderStatementCycle } from "../components/CardPaymentPattern";
import { formatDateLocal } from "../../utils/dateUtils";

// Each month's slot in the chart's own units; the chart stretches to the card's width.
const MONTH_SLOT = 30;
const BAR_WIDTH = 8;
const BAR_GAP = 1;
const CHART_HEIGHT = 100;

const BUCKET_CLASSES = new Set(["needs", "wants", "savings"]);

function bucketClassOf(bucket: string | null): string {
  const key = bucket ? bucketKey(bucket) : "";
  return BUCKET_CLASSES.has(key) ? key : "other";
}

function monthWords(month: CardChartMonth): string {
  const parts = [
    month.spent > 0 ? `spent ${formatMoney(month.spent)}${month.isNow ? " so far" : ""}` : "",
    month.paid > 0 ? `paid ${formatMoney(month.paid)}` : "",
    month.planned > 0 ? `${formatMoney(month.planned)} planned` : "",
  ].filter(Boolean);
  return `${month.label} ${parts.length ? parts.join(", ") : "nothing"}`;
}

function bar(kind: string, x: number, amount: number, most: number): string {
  if (amount <= 0) return "";
  const height = (amount / most) * CHART_HEIGHT;
  return `<rect class="${kind}" x="${x}" y="${CHART_HEIGHT - height}" width="${BAR_WIDTH}" height="${height}"/>`;
}

function monthBars(month: CardChartMonth, i: number, most: number): string {
  const left = i * MONTH_SLOT + (MONTH_SLOT - 3 * BAR_WIDTH - 2 * BAR_GAP) / 2;
  const at = (n: number) => left + n * (BAR_WIDTH + BAR_GAP);
  return bar("is-spent", at(0), month.spent, most) + bar("is-paid", at(1), month.paid, most) + bar("is-plan", at(2), month.planned, most);
}

function renderChart(months: CardChartMonth[]): string {
  const most = Math.max(1, ...months.flatMap((m) => [m.spent, m.paid, m.planned]));
  const label = `Spent and paid by month: ${months.map(monthWords).join("; ")}`;
  const bars = months.map((m, i) => monthBars(m, i, most)).join("");
  const labels = months.map((m) => `<span${m.isNow ? ' class="is-now"' : ""}>${escapeHtml(m.label)}</span>`).join("");
  return `<svg class="card-chart" viewBox="0 0 ${months.length * MONTH_SLOT} ${CHART_HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}" data-testid="card-chart">${bars}</svg>
      <p class="card-chart-labels" aria-hidden="true">${labels}</p>
      <p class="card-chart-legend" aria-hidden="true" data-testid="card-chart-legend"><span><span class="card-swatch is-spent"></span>Spent</span><span><span class="card-swatch is-paid"></span>Paid</span><span><span class="card-swatch is-plan"></span>Planned</span></p>`;
}

function renderCategory(category: CardCategorySpend, most: number): string {
  const bucket = bucketClassOf(category.bucket);
  const share = most > 0 ? (category.amount / most) * 100 : 0;
  return `<li class="card-category" data-testid="card-category" data-bucket="${bucket}">
      <span class="card-category-name"><span class="card-bucket-dot card-bucket-${bucket}" aria-hidden="true"></span>${escapeHtml(category.name)}</span>
      <svg class="card-category-bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect class="is-track" width="100" height="10"/><rect class="card-bucket-${bucket}" width="${share.toFixed(2)}" height="10"/></svg>
      <span class="card-category-amount num">${formatMoney(category.amount)}</span>
    </li>`;
}

function renderCategories(card: AccountCardSection): string {
  const title = `<h3 id="card-categories-title">${escapeHtml(card.monthWords)} by category <span class="account-section-count num">${formatMoney(card.spent)} so far</span></h3>`;
  if (card.categories.length === 0) return `${title}<p class="account-empty-inline">No charges yet this month.</p>`;
  const most = card.categories[0].amount;
  return `${title}<ul class="card-categories" aria-labelledby="card-categories-title" data-testid="card-categories">${card.categories.map((c) => renderCategory(c, most)).join("")}</ul>`;
}

function laterLine(payment: ProjectedCardPayment): string {
  const from = payment.sourceAccountName ? ` from ${payment.sourceAccountName}` : "";
  return `<li><span class="is-forecast num">~${formatMoney(payment.amount)}</span> around ${escapeHtml(formatDateLocal(payment.date))}${escapeHtml(from)}</li>`;
}

function renderPayments(card: AccountCardSection): string {
  const habit = card.pattern ? `${renderCardPaymentPattern(card.pattern)}${renderStatementCycle(card.pattern, card.next ?? undefined)}` : "";
  const later = card.later.length
    ? `<h4 class="card-later-title">Payments after that</h4><ul class="card-later" data-testid="card-payments-later" aria-label="Payments fi-fore expects after the next one">${card.later.map(laterLine).join("")}</ul>`
    : "";
  if (!habit && !later) return "";
  return `<div class="card-payments"><h3>How it's paid</h3>${habit}${later}</div>`;
}

export function renderCardSection(card: AccountCardSection | null): string {
  if (!card) return "";
  return `<section class="card account-section account-spending" aria-label="Spending and payments" data-testid="account-card">
      <div class="card-cols">
        <div class="card-col"><h3>Spent and paid, by month</h3>${renderChart(card.months)}</div>
        <div class="card-col">${renderCategories(card)}</div>
      </div>
      ${renderPayments(card)}
    </section>`;
}

export function getCardSectionStyles(): string {
  return `
      ${getCardPaymentPatternStyles()}
      .account-section.account-spending { display: grid; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
      .account-spending h3 { margin: 0 0 var(--space-2); font-size: var(--text-base); }
      .card-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
      .card-col { min-width: 0; }
      .card-chart { display: block; width: 100%; height: 150px; border-bottom: 1px solid var(--border); }
      .card-chart .is-spent { fill: var(--brand); }
      .card-chart .is-paid { fill: var(--accent-border); }
      .card-chart .is-plan { fill: var(--accent-tint); stroke: var(--brand); stroke-dasharray: 3 2; vector-effect: non-scaling-stroke; }
      .card-chart-labels { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: var(--space-1) 0 0; font-size: var(--text-xs); color: var(--text-muted); text-align: center; }
      .card-chart-labels .is-now { font-weight: 700; color: var(--text); }
      .card-chart-legend { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: var(--space-2) 0 0; font-size: var(--text-xs); color: var(--text-muted); }
      .card-chart-legend > span { display: inline-flex; align-items: center; gap: var(--space-1); }
      .card-swatch { width: 10px; height: 10px; border-radius: 2px; }
      .card-swatch.is-spent { background: var(--brand); }
      .card-swatch.is-paid { background: var(--accent-border); }
      .card-swatch.is-plan { background: var(--accent-tint); border: 1px dashed var(--brand); box-sizing: border-box; }
      .card-categories { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
      .card-category { display: grid; grid-template-columns: minmax(0, 9rem) minmax(0, 1fr) auto; gap: var(--space-2); align-items: center; font-size: var(--text-sm); }
      .card-category-name { display: inline-flex; align-items: center; gap: var(--space-1); min-width: 0; overflow-wrap: anywhere; }
      .card-bucket-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
      .card-category-bar { display: block; width: 100%; height: 10px; border-radius: 5px; overflow: hidden; }
      .card-category-bar .is-track { fill: var(--surface-sunken); }
      .card-category-amount { text-align: right; white-space: nowrap; }
      .card-bucket-needs { fill: var(--needs); background: var(--needs); }
      .card-bucket-wants { fill: var(--wants); background: var(--wants); }
      .card-bucket-savings { fill: var(--savings); background: var(--savings); }
      .card-bucket-other { fill: var(--bucket-other); background: var(--bucket-other); }
      .account-empty-inline { margin: 0; color: var(--text-muted); }
      .card-payments { border-top: 1px solid var(--border); padding-top: var(--space-3); }
      .card-later-title { margin: var(--space-3) 0 var(--space-1); font-size: var(--text-sm); }
      .card-later { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); font-size: var(--text-sm); }
      @media (max-width: 767.98px) {
        .account-section.account-spending { padding: var(--space-3); }
        .card-cols { grid-template-columns: minmax(0, 1fr); }
        .card-category { grid-template-columns: minmax(0, 1fr) auto; }
        .card-category-bar { grid-column: 1 / -1; grid-row: 2; }
      }`;
}
