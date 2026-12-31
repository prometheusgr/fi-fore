/** BudgetRatioSummaryWidget - Shows budget ratio summaries for different time periods */

import { escapeHtml, formatMoney } from "./BaseView";
import { type BucketBenchmark, getRatioBarStyles, renderGapContributors, renderMeasuredRatio, renderRatioBar } from "./components/RatioBar";
import type { BudgetRatioSummary, MixVerdict } from "../models/BudgetRatio";

type PeriodType = "historical" | "current" | "future";

export function generateSimplifiedRatioPeriod(
  summary: BudgetRatioSummary,
  periodType: PeriodType,
  assignUrl?: string,
  benchmark?: BucketBenchmark,
): string {
  return ratioPeriod(summary, periodType, renderRatioBar(summary.ratios, { unassigned: summary.unassignedAmount, assignUrl, benchmark }));
}

/** The current month as one bar: solid spent, hatched plan still to come, the same control as Home's Current (#1544) */
export function generateBlendedRatioPeriod(summary: BudgetRatioSummary, assignUrl?: string, benchmark?: BucketBenchmark): string {
  return ratioPeriod(summary, "current", renderMeasuredRatio(summary.ratios, { unassigned: summary.unassignedAmount ?? 0, assignUrl, benchmark }));
}

function ratioPeriod(summary: BudgetRatioSummary, periodType: PeriodType, bar: string): string {
  const periodClass = `ratio-period-${periodType}`;
  const status = summary.verdict ? periodBadge(summary.verdict, periodType) : null;
  const badge = status ? `<span class="status-badge status-${status.level}">${status.badge}</span>` : "";

  return `
    <div class="ratio-period ${periodClass}">
      <div class="period-header">
        <h4 class="period-title">${escapeHtml(summary.periodLabel)}</h4>
        <div class="period-stats">
          ${badge}
          <span class="months-stat">${summary.monthsIncluded} month${summary.monthsIncluded > 1 ? 's' : ''}</span>
        </div>
      </div>
      ${bar}
      ${renderGapContributors(summary.contributors)}
    </div>
  `;
}

// A plan is not spending yet, so its badge reads neutral with no glyph (#1015, UX.md › Calm vs. alarm).
function periodBadge(
  verdict: MixVerdict,
  periodType: PeriodType,
): { level: string; badge: string } {
  if (periodType !== "future") return verdict;
  return { level: "planned", badge: verdict.badge.replace(/^[⚠✓]\s*/u, "") };
}

// Dollars, not points: the bar already carries points, this says what they assume (#758).
export function generateAssumedSummary(
  summary: BudgetRatioSummary,
  reviewUrl: (bucketName: string) => string,
): string {
  const lines = summary.ratios
    .filter((ratio) => (ratio.assumedAmount ?? 0) > 0)
    .map((ratio) => {
      const total = summary.actualAmounts?.[ratio.categoryName.toLowerCase()] ?? 0;
      return `<div class="assumed-line" data-testid="mix-assumed-line">
        Assumed · ${escapeHtml(ratio.categoryName)}
        <span>${formatMoney(ratio.assumedAmount ?? 0)} of ${formatMoney(total)} counts toward ${escapeHtml(ratio.categoryName)} because you haven't confirmed those categories.</span>
        <a href="${reviewUrl(ratio.categoryName)}" data-testid="mix-assumed-review"
           hx-get="${reviewUrl(ratio.categoryName)}" hx-target="#main" hx-push-url="true">Review</a>
      </div>`;
    });

  return `
    <style>
      .assumed-line {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: baseline;
        margin-top: 0.5rem;
        padding: 0.5rem 0.75rem;
        background: var(--bg-color);
        border: 1px solid var(--border-color);
        border-radius: 4px;
        color: var(--muted-color);
        font-size: 0.9rem;
      }
      .assumed-line span { font-variant-numeric: tabular-nums; }
    </style>
    ${lines.join("")}
  `;
}

export function generateWidgetStyles(): string {
  return `
    ${getRatioBarStyles()}

    .budget-ratio-summary-widget {
      background: var(--card-bg);
      border-radius: var(--card-radius);
      padding: 20px;
      margin-bottom: 20px;
      box-shadow: var(--card-shadow);
    }

    .budget-ratio-summary-widget .widget-header {
      margin-bottom: 20px;
      padding-bottom: 12px;
      border-bottom: 2px solid var(--primary-color);
    }

    .budget-ratio-summary-widget .widget-header h3 {
      margin: 0 0 6px 0;
      font-size: 1.3em;
      color: var(--text-color);
    }

    .budget-ratio-summary-widget .widget-description {
      margin: 0;
      font-size: 0.85em;
      color: var(--muted-color);
    }

    .widget-empty-state {
      padding: 40px 20px;
      text-align: center;
      color: var(--muted-color);
      font-size: 1em;
    }

    .widget-empty-state a {
      color: var(--primary-color);
      text-decoration: underline;
    }

    .ratio-summary-container {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .ratio-period {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .period-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0 4px;
    }

    .period-title {
      margin: 0;
      font-size: 1em;
      font-weight: 600;
      color: var(--text-color);
    }

    .ratio-period-historical .period-title {
      color: var(--info-accent);
    }

    .ratio-period-current .period-title {
      color: var(--primary-color);
      font-size: 1.1em;
    }

    .ratio-period-future .period-title {
      color: var(--muted-color);
    }

    .period-stats {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .status-badge {
      font-size: 0.8em;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 4px;
      white-space: nowrap;
    }

    .status-success {
      background: var(--success-bg);
      color: var(--success-text);
    }

    .status-warning {
      background: var(--warning-bg);
      color: var(--warning-color);
    }

    .status-alert {
      background: var(--danger-bg);
      color: var(--danger-text);
    }

    .status-planned {
      background: var(--bg-color);
      color: var(--muted-color);
      border: 1px dashed var(--border-color);
    }

    .months-stat {
      font-size: 0.8em;
      color: var(--muted-color);
    }

    @media (max-width: 768px) {
      .period-header {
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
      }
    }
  `;
}
