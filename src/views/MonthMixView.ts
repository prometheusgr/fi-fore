import { escapeHtml, formatMoney, wrapWithNavigation } from "./BaseView";
import { bucketColor } from "./components/BucketColor";
import { generateAssumedSummary, generateBlendedRatioPeriod, generateSimplifiedRatioPeriod, generateWidgetStyles } from "./BudgetRatioSummaryWidget";
import { getMonthLensBarStyles, monthMixUrl, monthPlanUrl, renderMonthMixBar } from "./components/MonthLensBar";
import { renderEmptyState } from "./components/EmptyState";
import { formatMonthDisplay, getMonthEndDate } from "../utils/dateUtils";
import { getRatioBreakdownStyles, renderRatioBreakdown, type RatioBreakdownOptions } from "./components/RatioBreakdown";
import type { MonthMix, RoomToSpend } from "../services/BudgetRuleService";
import type { BucketedItem } from "../services/comingUp";
import type { NeedsFirstReading } from "../services/needsFirstReading";
import { frequencyWord } from "./components/ComingUp";
import { getNeedsFirstStyles, renderNeedsFirst } from "./components/NeedsFirst";
import { type BandPeriodField, getIncomeBandStyles, renderIncomeBandPicker } from "./components/IncomeBandPicker";
import type { BandBenchmark } from "../services/incomeBand";
import type { BudgetRatioSummary } from "../models/BudgetRatio";
import type { MonthReadingLine } from "../services/ReadingsService";
import { renderReadingLine } from "./components/ReadingLine";

const IMPORT_URL = "/api/import";

type MixData = Pick<MonthMix, "actual" | "assumed" | "plan" | "forecast" | "ruleActive" | "planDrivers"> & WithNeedsFirst;

export interface WithNeedsFirst {
  needsFirst?: NeedsFirstReading | null;
  benchmark?: BandBenchmark | null;
  openBreakdown?: MixBreakdownKey | null;
  reading?: MonthReadingLine | null;
}

export const MIX_BREAKDOWN_KEYS = ["actual", "current", "forecast"] as const;
export type MixBreakdownKey = (typeof MIX_BREAKDOWN_KEYS)[number];

/** What differs between a month's and a year's mix: wording and where the links go. */
export interface MixPeriod {
  label: string;
  noun: "month" | "year";
  assumedUrl: (bucketName: string) => string;
  addPlanUrl: string;
  /** The month a plan item can be added to; absent for a year, which has no single month. */
  assignMonth?: string;
  breakdownMonth?: string;
  bandField: BandPeriodField;
}

export function renderMonthMixView(mix: MonthMix & WithNeedsFirst & { today?: string }): string {
  const { month } = mix;
  const content = `
    <section class="page-section month-page lens-page">
      ${renderMonthMixBar(month, { today: mix.today })}
      ${renderMixSection(mix, {
        label: formatMonthDisplay(month, "long"),
        noun: "month",
        assumedUrl: (bucket) => assumedReviewUrl(bucket, month),
        addPlanUrl: monthPlanUrl(month),
        assignMonth: month,
        breakdownMonth: month,
        bandField: { name: "month", value: month },
      })}
    </section>
  `;
  return wrapWithNavigation("Trends · How it adds up", withMixStyles(content), "months");
}

export function withMixStyles(content: string): string {
  return `
    <style>
      ${getMonthLensBarStyles()}
      ${generateWidgetStyles()}
      ${getNeedsFirstStyles()}
      ${getIncomeBandStyles()}
      ${getRatioBreakdownStyles()}
      .forecast-block { padding: 8px; margin-top: 8px; border: 2px dashed var(--border); border-radius: var(--card-radius); }
      ${getRoomToSpendStyles()}
    </style>
    ${content}
  `;
}

export function renderMixSection(mix: MixData, period: MixPeriod): string {
  const { actual, plan } = mix;
  return !mix.ruleActive
    ? renderEmptyState({
        message: "No 50/30/20 rule is active.",
        actionLabel: "Budget Rules",
        actionUrl: "/budget-rules/config",
      })
    : actual || plan
      ? renderNeedsFirst(mix.needsFirst) + renderRatios(mix, period)
      : renderEmptyState({
          message: "Import transactions to see your 50/30/20.",
          actionLabel: "Import",
          actionUrl: IMPORT_URL,
        });
}

// The transactions behind one bucket's assumed total: categories fi-fore guessed (#758).
function assumedReviewUrl(bucketName: string, month: string): string {
  return assumedRangeUrl(bucketName, `${month}-01`, getMonthEndDate(month));
}

export function assumedRangeUrl(bucketName: string, from: string, to: string): string {
  return `/api/transactions?bucketAssumed=${encodeURIComponent(bucketName)}&dateFrom=${from}&dateTo=${to}`;
}

function renderPlanDrivers(drivers: BucketedItem[] = []): string {
  return drivers
    .map(
      (item) =>
        `<p class="ratio-footnote" data-testid="mix-plan-driver">${escapeHtml(item.bucket)} includes ${escapeHtml(item.label)} ${formatMoney(item.amount)}, ${frequencyWord(item)}</p>`,
    )
    .join("");
}

function assignUrl(summary: BudgetRatioSummary, month: string | undefined): string | undefined {
  const amount = summary.unassignedAmount ?? 0;
  return month && amount > 0 ? `${monthPlanUrl(month)}&assign=${amount}` : undefined;
}

function chargesUrl(category: string, month: string): string {
  return monthPlanUrl(month, category);
}

function transactionsUrl(category: string, month: string): string {
  return `/api/transactions?categoryLeaf=${encodeURIComponent(category)}&dateFrom=${month}-01&dateTo=${getMonthEndDate(month)}`;
}

// Plan items have no trend or recurring part of their own, so only Actual and Current drill in (#1815).
function drillInUrlFor(key: MixBreakdownKey, month: string, bucket: string | null): string {
  const focus = bucket ? `&bucket=${encodeURIComponent(bucket)}` : "";
  return `${monthMixUrl(month)}&breakdown=${key}${focus}#ratio-${key}`;
}

function categoryUrlFor(key: MixBreakdownKey, month: string): (category: string) => string {
  return key === "forecast" ? (category) => chargesUrl(category, month) : (category) => transactionsUrl(category, month);
}

function readingFor(kind: "actual" | "forecast", mix: MixData, period: MixPeriod): string {
  const month = period.breakdownMonth;
  if (!month || mix.reading?.horizon.kind !== kind) return "";
  return renderReadingLine(mix.reading, categoryUrlFor(kind === "actual" ? "actual" : "forecast", month));
}

type StillToCome = Pick<RatioBreakdownOptions, "pendingSpend" | "typicalSpend">;

function breakdownOf(key: MixBreakdownKey, summary: BudgetRatioSummary, mix: MixData, period: MixPeriod, stillToCome: StillToCome = {}): string {
  const month = period.breakdownMonth;
  if (!month) return "";
  const categoryUrl = categoryUrlFor(key, month);
  const drillInUrl = key === "forecast" ? undefined : (bucket: string | null) => drillInUrlFor(key, month, bucket);
  return renderRatioBreakdown(summary.breakdown, { open: mix.openBreakdown === key, categoryUrl, ...stillToCome, drillInUrl });
}

function assumedLines(mix: MixData, period: MixPeriod): string {
  const { actual, assumed = [] } = mix;
  return actual && assumed.length > 0 ? generateAssumedSummary(actual, period.assumedUrl) : "";
}

// The current month with plan still to come is one blended block; otherwise actuals stand alone (#1544).
function renderCurrentBlock(mix: MixData, period: MixPeriod, bandShares: BandBenchmark | undefined): string {
  const { actual, forecast } = mix;
  if (forecast) {
    return `<div id="ratio-current" data-testid="mix-current">${generateBlendedRatioPeriod(forecast.summary, assignUrl(forecast.summary, period.assignMonth), bandShares)}${readingFor("actual", mix, period)}${assumedLines(mix, period)}${breakdownOf("current", forecast.summary, mix, period, forecast)}</div>`;
  }
  return actual
    ? `<div id="ratio-actual" data-testid="mix-actual">${generateSimplifiedRatioPeriod(actual, "current", undefined, bandShares)}${readingFor("actual", mix, period)}${assumedLines(mix, period)}${breakdownOf("actual", actual, mix, period)}</div>`
    : `<p class="lens-note" data-testid="mix-no-actual">No spending recorded for this ${period.noun} yet.</p>`;
}

function renderRatios(mix: MixData, period: MixPeriod): string {
  const { plan, planDrivers, benchmark = null } = mix;
  const bandShares = benchmark ?? undefined;
  const planBlock = plan
    ? `<div id="ratio-forecast" data-testid="mix-plan" class="is-forecast forecast-block">${generateSimplifiedRatioPeriod(plan, "future", assignUrl(plan, period.assignMonth), bandShares)}${readingFor("forecast", mix, period)}${renderPlanDrivers(planDrivers)}${breakdownOf("forecast", plan, mix, period)}</div>`
    : `<div data-testid="mix-no-plan">${renderEmptyState({
        message: "The plan ratio appears once you add plan items.",
        actionLabel: "Add plan items",
        actionUrl: period.addPlanUrl,
      })}</div>`;

  return `
    <div class="budget-ratio-summary-widget">
      <div class="widget-header">
        <h3>50/30/20 for ${escapeHtml(period.label)}</h3>
      </div>
      <div class="ratio-summary-container">${renderCurrentBlock(mix, period, bandShares)}${planBlock}</div>
      ${renderIncomeBandPicker(benchmark, period.bandField)}
    </div>
  `;
}

// Savings is a target to reach, so its gap reads as "to go" or "ahead", never as overspend.
function renderRoomLeft(bucket: RoomToSpend): string {
  const amount = formatMoney(Math.abs(bucket.left));
  if (bucket.isSavings) {
    if (bucket.left === 0) return `<td class="mix-amount">On target</td>`;
    return `<td class="mix-amount">${amount} ${bucket.left > 0 ? "to go" : "ahead"}</td>`;
  }
  const over = bucket.left < 0;
  return `<td class="mix-amount${over ? " over" : ""}">${amount} ${over ? "over" : "left"}</td>`;
}

export function getRoomToSpendStyles(): string {
  return `
      .room-to-spend { width: 100%; border-collapse: collapse; }
      .room-to-spend th, .room-to-spend td { padding: 8px; border-bottom: 1px solid var(--border); }
      .room-to-spend th { text-align: left; }
      .room-to-spend .mix-amount { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .room-to-spend .over { color: var(--danger); }
      @media (max-width: 600px) {
        .room-to-spend th, .room-to-spend td { padding: 6px 4px; font-size: 0.85rem; }
      }
      .bucket-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; }
  `;
}

function renderRoomTable(room: RoomToSpend[], targetIsPlan: boolean): string {
  const targetClass = targetIsPlan ? "mix-amount is-forecast" : "mix-amount";
  const rows = room
    .map(
      (bucket) => `
        <tr>
          <td><span class="bucket-swatch" style="background: ${bucketColor(bucket.name, bucket.colorCode)}"></span>${escapeHtml(bucket.name)}</td>
          <td class="${targetClass}">${formatMoney(bucket.target)}</td>
          <td class="mix-amount">${formatMoney(bucket.spent)}</td>
          ${renderRoomLeft(bucket)}
        </tr>`,
    )
    .join("");
  return `
      <table class="room-to-spend" data-testid="room-to-spend">
        <thead><tr><th>Bucket</th><th class="mix-amount">${targetIsPlan ? "Plan target" : "Target"}</th><th class="mix-amount">So far</th><th class="mix-amount">Left</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
}

/** Days › Ratio's Room to spend card body (#2431): the month's buckets against their target, or a line saying there are none */
export function renderRoomToSpendCard(room: RoomToSpend[], targetIsPlan: boolean, month: string): string {
  if (room.length === 0) return `<p class="lens-note">No room to spend to show for ${escapeHtml(formatMonthDisplay(month, "long"))}.</p>`;
  return renderRoomTable(room, targetIsPlan);
}
