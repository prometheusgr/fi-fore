import type { HomeRatio, NeedsYouItem } from "../services/HomeService";
import type { HomeHeadline } from "../services/homeHeadline";
import type { CashStatusData } from "../models/CashStatusBreakdown";
import { formatMonthDisplay, monthPhase, monthWords } from "../utils/dateUtils";
import { renderPeriodRow } from "./components/PeriodRow";
import { escapeHtml, formatMoney, generateLoadingPlaceholder, wrapWithNavigation } from "./BaseView";
import { getFlowsChartStyles, type HomeFlowMonth, renderFlowsChart } from "./home/FlowsChart";
import { renderEmptyState } from "./components/EmptyState";
import { renderLocalAge } from "./components/LocalDate";
import { updateActionLink } from "./components/AccountUpdateAction";
import { attentionLabel } from "../utils/accountAttention";
import {
  generateGettingStartedPanel,
  getGettingStartedStyles,
  SetupProgress,
} from "./components/GettingStartedPanel";
import { htmxLink, MONTH_URL, monthMixUrl } from "./components/MonthLensBar";
import { getRatioBarStyles } from "./components/RatioBar";
import { getRatioColumnsStyles, renderRatioColumns } from "./components/RatioColumns";
import { getRatioImageStyles, renderRatioImageControls } from "./components/RatioImage";
import { getRatioTargetsStyles, renderRatioTargets } from "./components/RatioTargets";
import { getRatioScorecardStyles, renderRatioScorecard } from "./components/RatioScorecard";
import { getRatioGapStyles, renderRatioGap } from "./components/RatioGap";
import { getRatioViewSwitchStyles, renderRatioViewSwitch } from "./components/RatioViewSwitch";
import { DEFAULT_RATIO_VIEW, type RatioView } from "../models/RatioView";
import { daysUrl } from "./days/DaysTabs";
import { generateCashTileLinks, getCashTilesStyles } from "./days/CashTiles";
import { CATEGORIES_PATH } from "../models/CategoriesPage";
import { accountPageUrl } from "../models/AccountPage";
import { getLastMonthCardStyles } from "./home/LastMonthCard";

export const HOME_CARD_ERROR_TEXT = "Couldn't load this. Reload to try again.";

const ACCOUNTS_URL = "/api/accounts";
const PLAN_ITEMS_URL = "/api/forecasts";
const MONTHS_CHART_HEADING = "Months ahead";

export interface HomeSetupPanel {
  setupProgress?: SetupProgress;
}

export interface HomeViewInput {
  month: string;
  today?: string;
  hasAccounts: boolean;
  setup: HomeSetupPanel;
}

function needsGettingStarted(setup: HomeSetupPanel): boolean {
  const progress = setup.setupProgress;
  return !!progress && (progress.newestMonth === null || !progress.hasForecast);
}

function renderSetupPanel(setup: HomeSetupPanel): string {
  if (needsGettingStarted(setup)) {
    return `<style>${getGettingStartedStyles()}</style>${generateGettingStartedPanel(setup.setupProgress!)}`;
  }
  return "";
}

export function renderLazyCard(testId: string, heading: string, url: string, extraClass = ""): string {
  return `
    <section class="home-card${extraClass ? ` ${extraClass}` : ""}" data-testid="${testId}" aria-label="${escapeHtml(heading)}">
      <h3>${escapeHtml(heading)}</h3>
      <div class="home-card-body" hx-get="${url}" hx-trigger="load" hx-swap="innerHTML">${generateLoadingPlaceholder()}</div>
    </section>`;
}

/** The Ratio card for any month, lazy-loaded; Home and Days (#1291) share it so the two never disagree */
export function renderLazyRatioCard(testId: string, month: string): string {
  return renderLazyCard(testId, `Ratio · ${formatMonthDisplay(month, "long")}`, `/api/home/ratio?month=${month}`);
}

// An empty answer removes the slot, so Home shows no Needs you when nothing needs you.
function renderNeedsYouSlot(): string {
  return `<div class="home-needs-you-slot" data-testid="home-needs-you-slot" hx-get="/api/home/needs-you" hx-trigger="load" hx-swap="outerHTML" aria-label="Needs you"></div>`;
}

function renderHeadlineSlot(): string {
  return `<section class="home-card home-headline" data-testid="home-headline-slot" aria-label="How the month is going" hx-get="/api/home/headline" hx-trigger="load" hx-swap="innerHTML">${generateLoadingPlaceholder()}</section>`;
}

// Like Needs you: an empty answer removes the slot, so Home shows no Last month until a month has ended (#2631).
function renderLastMonthSlot(): string {
  return `<div class="home-last-month-slot" data-testid="home-last-month-slot" hx-get="/api/home/last-month" hx-trigger="load" hx-swap="outerHTML"></div>`;
}

function renderCards(month: string): string {
  return `
    <div class="home-cards">
      ${renderHeadlineSlot()}
      ${renderNeedsYouSlot()}
      ${renderLastMonthSlot()}
      ${renderLazyRatioCard("home-ratio", month)}
      ${renderLazyCard("home-months-chart", MONTHS_CHART_HEADING, "/api/home/months-chart")}
    </div>`;
}

// Quiet under a setup panel, which carries the primary action; it stays once the panel is dismissed.
function renderNoAccounts(quiet: boolean): string {
  return renderEmptyState({
    message: "Add an account to see your finances at a glance.",
    actionLabel: "Import transactions",
    actionUrl: "/api/import",
    quiet,
  });
}

// Home's period row has no steppers or tabs: Home is always this month (K3, #2374).
function renderHomePeriod(month: string, today?: string): string {
  return renderPeriodRow({
    idPrefix: "home-period",
    label: formatMonthDisplay(month, "long"),
    relative: today ? monthWords(month, today) : undefined,
  });
}

export function renderHomeView({ month, today, hasAccounts, setup }: HomeViewInput): string {
  const panel = renderSetupPanel(setup);
  const body = hasAccounts ? renderCards(month) : renderNoAccounts(panel !== "");
  const content = `
    <style>${getHomeStyles()}</style>
    <section class="page-section home-page" data-testid="home-page">
      ${renderHomePeriod(month, today)}
      ${panel}
      ${body}
    </section>`;
  return wrapWithNavigation("Home", content, "home");
}

function cardLink(url: string, testId: string, label: string): string {
  return `<p class="home-card-link">${htmxLink(url, `data-testid="${testId}"`, `${escapeHtml(label)} ›`)}</p>`;
}

function renderNoPlan(): string {
  return renderEmptyState({
    message: "Add your plan to see where you're headed",
    actionLabel: "Add your plan",
    actionUrl: PLAN_ITEMS_URL,
  });
}

/** Months ahead: money in and out month by month (#1289, #1858, #2381); the headline's tiles carry the balance */
export function renderHomeMonthsChartCard(flows: HomeFlowMonth[]): string {
  return `
    ${renderFlowsChart(flows)}
    ${cardLink(MONTH_URL, "home-months-chart-link", "Trends")}`;
}

const BUDGET_RULES_URL = "/budget-rules/config";

type RatioBreakdownKey = "forecast" | "current" | "actual";

function breakdownUrl(month: string, key: RatioBreakdownKey, bucket?: string): string {
  const focus = bucket ? `&bucket=${encodeURIComponent(bucket)}` : "";
  return `${monthMixUrl(month)}&breakdown=${key}${focus}#ratio-${key}`;
}

function breakdownLink(month: string, key: RatioBreakdownKey, testId: string, body = "Breakdown ›", bucket?: string): string {
  return htmxLink(breakdownUrl(month, key, bucket), `hx-swap="innerHTML show:#ratio-${key}:top" data-testid="${testId}"`, body);
}

function actualBreakdownKey(currentBlendsPlan: boolean): RatioBreakdownKey {
  return currentBlendsPlan ? "current" : "actual";
}

// A bucket opens its drill-in on the block Actual reads from; with no spending there is nothing to drill into (#1815).
function bucketLinkFor(ratio: HomeRatio): ((bucket: string, label: string) => string) | undefined {
  if (!ratio.current) return undefined;
  return (bucket, label) => breakdownLink(ratio.month, actualBreakdownKey(ratio.currentBlendsPlan), `ratio-bucket-link-${escapeHtml(bucket)}`, label, bucket);
}

function emptyRatioCopy(month: string, what: string, yet: boolean): string {
  const phase = monthPhase(month);
  if (phase === "current") return `No ${what} ${yet ? "yet " : ""}this month.`;
  const label = formatMonthDisplay(month, "long");
  return phase === "past" ? `No ${what} in ${label}.` : `No ${what} in ${label}${yet ? " yet" : ""}.`;
}

function unbucketedNote(ratio: HomeRatio): string {
  return ratio.planItemsOutsideBuckets ? unbucketedPlanNote() : "";
}

function unbucketedPlanNote(): string {
  const link = htmxLink(CATEGORIES_PATH, 'data-testid="home-ratio-forecast-bucket-link"', "Assign them ›");
  return `<span class="home-note">Plan items are not in a bucket. ${link}</span>`;
}

// The Breakdown opens the block Actual reads from; with no spending it opens the Plan's.
function ratioBreakdownLink({ month, forecast, current, currentBlendsPlan }: HomeRatio): string {
  if (current) return breakdownLink(month, actualBreakdownKey(currentBlendsPlan), "home-ratio-current-link");
  return forecast ? breakdownLink(month, "forecast", "home-ratio-forecast-link") : "";
}

// The targets are the rule's, so the card's Budget Rules link leads to where they are set (#1559).
function renderRatioFooter(ratio: HomeRatio): string {
  const spent = `<span data-testid="home-ratio-spent">Spent ${formatMoney(ratio.spent)} of <span class="is-forecast">${formatMoney(ratio.planned)}</span> planned</span>`;
  if (!ratio.ruleActive || (!ratio.current && !ratio.forecast)) return `<p class="home-spent">${spent}</p>`;
  const rules = htmxLink(BUDGET_RULES_URL, 'data-testid="home-ratio-target-link"', "Budget Rules ›");
  const links = [ratioBreakdownLink(ratio), rules].filter(Boolean).map((link) => `<span class="home-card-link">${link}</span>`);
  return `<p class="home-spent home-ratio-footer">${spent}${links.join("")}</p>`;
}

function renderRatioViews(ratio: HomeRatio, view: RatioView): string {
  const bucketLink = bucketLinkFor(ratio);
  const noSpendingLabel = monthPhase(ratio.month) === "past" ? "no spending" : "no spending yet";
  const blendsPlan = ratio.currentBlendsPlan;
  const columns = renderRatioColumns({
    forecast: ratio.forecast?.ratios ?? null,
    actual: ratio.current?.ratios ?? null,
    forecastUnassigned: ratio.forecast?.unassignedAmount ?? 0,
    actualUnassigned: ratio.current?.unassignedAmount ?? 0,
    noSpendingLabel,
    blendsPlan,
    bucketLink,
  });
  return renderRatioViewSwitch(
    {
      targets: renderRatioTargets({ rows: ratio.dollars, blendsPlan, gap: ratio.largestGap, noSpendingLabel, bucketLink }),
      scorecard: renderRatioScorecard({ rows: ratio.dollars, blendsPlan, noSpendingLabel, bucketLink }),
      gap: renderRatioGap({ rows: ratio.dollars, bucketLink }),
      columns,
    },
    view,
    renderRatioImageControls(ratio),
  );
}

function renderRatioRows(ratio: HomeRatio, view: RatioView): string {
  if (!ratio.ruleActive) {
    return `<p class="home-note">No 50/30/20 rule is active. ${htmxLink(BUDGET_RULES_URL, 'data-testid="home-ratio-rule-link"', "Budget Rules ›")}</p>`;
  }
  if (!ratio.current && !ratio.forecast && ratio.planItemsOutsideBuckets) {
    return `<p class="home-note">${emptyRatioCopy(ratio.month, "spending", true)}</p>${unbucketedPlanNote()}`;
  }
  if (!ratio.current && !ratio.forecast) {
    return `<p class="home-note">${emptyRatioCopy(ratio.month, "spending or plan items", true)}</p>${cardLink(monthMixUrl(ratio.month), "home-ratio-mix-link", "How it adds up")}`;
  }
  return `
    <div class="home-ratio">
      ${renderRatioViews(ratio, view)}
      ${ratio.forecast ? "" : unbucketedNote(ratio)}
    </div>`;
}

export function renderHomeRatioCard(ratio: HomeRatio, view: RatioView = DEFAULT_RATIO_VIEW): string {
  if (!ratio.hasForecast) return renderNoPlan();
  return `
    ${renderRatioRows(ratio, view)}
    ${renderRatioFooter(ratio)}`;
}

const CASH_URL = daysUrl({ tab: "cash" });

type Tone = "good" | "attention" | "danger" | "muted";

const ICONS = {
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  inbox: "M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  plan: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
} as const;

function icon(name: keyof typeof ICONS): string {
  return `<svg class="home-icon-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONS[name]}"/></svg>`;
}

const VERDICT_LOOK: Record<HomeHeadline["kind"], { tone: Tone; icon: keyof typeof ICONS }> = {
  "on-plan": { tone: "good", icon: "shield" },
  "over-plan": { tone: "danger", icon: "alert" },
  "below-zero": { tone: "danger", icon: "alert" },
  "cushion-short": { tone: "attention", icon: "alert" },
  "no-plan": { tone: "muted", icon: "plan" },
};

function verdictText({ kind, month, overBy, cushionMonths, monthEnd }: HomeHeadline): string {
  const name = formatMonthDisplay(month, "name");
  if (kind === "over-plan") return `${name}'s money out is ${formatMoney(overBy)} over plan`;
  if (kind === "below-zero") return monthEnd < 0 ? `${name} ends below zero` : "Cash is below zero now";
  if (kind === "cushion-short") return `Cash covers ${(cushionMonths ?? 0).toFixed(1)} months of Needs`;
  if (kind === "no-plan") return `${name} has no plan yet`;
  return `${name} is on plan`;
}

function planGapText(gap: number): string {
  if (gap === 0) return "on plan";
  return `${formatMoney(Math.abs(gap))} ${gap < 0 ? "under" : "over"} plan`;
}

function headlineDetail({ kind, monthEnd, planGap, cushionMonths }: HomeHeadline): string {
  const end = planGap === null ? `Ends at ${formatMoney(monthEnd)}` : `Ends at ${formatMoney(monthEnd)}, ${planGapText(planGap)}`;
  return cushionMonths === null || kind === "cushion-short" ? end : `${end} · cash covers ${cushionMonths.toFixed(1)} months of Needs`;
}

function lastCheckInText(at: string | null): string {
  const text = at ? `Last check-in ${renderLocalAge(at)}` : "No check-in yet";
  return `<span class="home-last-checkin" data-testid="home-last-checkin">· ${text}</span>`;
}

/** One sentence on how the month is going, the month end and cushion under it, then Days' three Cash tiles, each opening Days › Cash (#2381) */
export function renderHomeHeadline(headline: HomeHeadline, cashStatus: CashStatusData, today: string, lastCheckInAt: string | null): string {
  const look = VERDICT_LOOK[headline.kind];
  const days = htmxLink("/days", 'class="home-headline-link" data-testid="home-headline-days-link"', "Open Check-in ›");
  return `
    <div class="home-headline-head" data-testid="home-headline" data-verdict="${headline.kind}">
      <span class="home-headline-icon home-headline-icon-${look.tone}">${icon(look.icon)}</span>
      <div class="home-headline-words">
        <h2 class="home-headline-text" data-testid="home-headline-text">${escapeHtml(verdictText(headline))}</h2>
        <p class="home-headline-detail" data-testid="home-headline-detail">${escapeHtml(headlineDetail(headline))} ${lastCheckInText(lastCheckInAt)}</p>
      </div>
      ${days}
    </div>
    ${generateCashTileLinks({ ...cashStatus, today }, CASH_URL)}`;
}

interface NeedsYouRow {
  icon: keyof typeof ICONS;
  /** An account's name, linking its own page ahead of the words (#2470) */
  account?: { name: string; url: string };
  text: string;
  source: string;
  action: { url: string; label: string; ariaLabel?: string; importWindowUrl?: string; waitHours?: number };
}

type AccountItem = Extract<NeedsYouItem, { kind: "account" }>;

function accountSource({ source, bankName }: AccountItem): string {
  if (source === "sync") return bankName ? `SimpleFIN · ${bankName}` : "SimpleFIN";
  if (source === "bank-site") return bankName ? `${bankName} website` : "Bank website";
  return bankName ? `CSV from ${bankName}` : "CSV import";
}

function accountRow(item: AccountItem, hoursUntilNextSync: number): NeedsYouRow {
  const action = updateActionLink(item.action, item.accountId, hoursUntilNextSync);
  const word = item.attention.word;
  return {
    icon: "alert",
    account: { name: item.name, url: accountPageUrl(item.accountId) },
    text: `${word.charAt(0).toLowerCase()}${word.slice(1)}`,
    source: action.waitHours > 0 ? `${accountSource(item)} · held so SimpleFIN doesn't disable the token` : accountSource(item),
    action: { ...action, ariaLabel: attentionLabel(item.name, item.attention, action.label) },
  };
}

function linkAccountsText(transactionCount: number, accountCount: number): string {
  const what = accountCount === 1 ? "an account" : "accounts";
  return transactionCount === 1
    ? `1 transaction names ${what} you don't have yet`
    : `${transactionCount.toLocaleString("en-US")} transactions name ${what} you don't have yet`;
}

// The year only when the month is from another year than the household's.
function reviewMonthName(month: string, current: string): string {
  return formatMonthDisplay(month, month.slice(0, 4) === current.slice(0, 4) ? "name" : "long");
}

function needsYouRow(item: NeedsYouItem, current: string, hoursUntilNextSync: number): NeedsYouRow {
  if (item.kind === "review") {
    return {
      icon: "inbox",
      text: `${item.count} to review in ${reviewMonthName(item.month, current)}`,
      source: "Check-in › Needs review",
      action: { url: daysUrl({ month: item.month, tab: "review" }), label: "Review" },
    };
  }
  if (item.kind === "link-accounts") {
    return {
      icon: "link",
      text: linkAccountsText(item.transactionCount, item.accountCount),
      source: "Accounts",
      action: { url: ACCOUNTS_URL, label: item.hasAccounts ? "Link them" : "Seed accounts" },
    };
  }
  return accountRow(item, hoursUntilNextSync);
}

function needsYouAccount(row: NeedsYouRow): string {
  return row.account ? htmxLink(row.account.url, 'data-testid="home-needs-you-account"', escapeHtml(row.account.name)) + ": " : "";
}

function renderNeedsYouRow(row: NeedsYouRow): string {
  const aria = row.action.ariaLabel ? ` aria-label="${escapeHtml(row.action.ariaLabel)}"` : "";
  const label = escapeHtml(row.action.label);
  const importWindow = row.action.importWindowUrl ? ` data-import-window-url="${escapeHtml(row.action.importWindowUrl)}"` : "";
  const button = row.action.waitHours
    ? `<button type="button" class="btn btn-secondary btn-sm" data-testid="home-needs-you-action" disabled${aria}>${label}</button>`
    : htmxLink(row.action.url, `class="btn btn-secondary btn-sm" data-testid="home-needs-you-action"${aria}${importWindow}`, label);
  return `
      <li class="home-needs-you-row" data-testid="home-needs-you-row">
        <span class="home-needs-you-icon">${icon(row.icon)}</span>
        <span class="home-needs-you-words"><span class="home-needs-you-text">${needsYouAccount(row)}${escapeHtml(row.text)}</span><span class="home-needs-you-source">${escapeHtml(row.source)}</span></span>
        ${button}
      </li>`;
}

/** One list of everything that needs you, one button per row; nothing at all when the list is empty (#2381). A Sync row waits out `hoursUntilNextSync`, the request guard (#2396, #2441). */
export function renderHomeNeedsYou(items: NeedsYouItem[], month: string, hoursUntilNextSync = 0): string {
  if (items.length === 0) return "";
  return `
    <section class="home-card home-needs-you" data-testid="home-needs-you" aria-labelledby="home-needs-you-heading">
      <h3 id="home-needs-you-heading">Needs you</h3>
      <ul class="home-needs-you-rows">${items.map((item) => renderNeedsYouRow(needsYouRow(item, month, hoursUntilNextSync))).join("")}</ul>
    </section>`;
}

export function renderHomeCardError(): string {
  return `<p class="home-note" data-testid="home-card-error">${escapeHtml(HOME_CARD_ERROR_TEXT)}</p>`;
}

/** The Ratio card's look, shared by Home and Days (#1291) */
export function getHomeRatioStyles(): string {
  return `
    ${getRatioBarStyles()}
    ${getRatioColumnsStyles()}
    ${getRatioImageStyles()}
    ${getRatioTargetsStyles()}
    ${getRatioScorecardStyles()}
    ${getRatioGapStyles()}
    ${getRatioViewSwitchStyles()}
    .home-card { background: var(--surface); border: 1px solid transparent; border-radius: var(--card-radius); padding: 12px 16px; min-width: 0; box-shadow: var(--card-shadow); }
    .home-card h3 { margin: 0 0 8px; font-size: 1rem; }
    .home-card .loading-placeholder { padding: 16px; }
    .home-spent { margin: 8px 0 0; font-variant-numeric: tabular-nums; }
    .home-ratio-footer { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--space-3); }
    .home-ratio-footer .home-card-link { margin: 0; font-size: var(--text-sm); }
    .home-note { margin: 4px 0; color: var(--text-muted); }
    .home-card-link { margin: 8px 0 0; text-align: right; }
    .home-card a:not(.btn):not(.cash-tile) { color: var(--accent-hover); }
    .home-card .page-empty-state { padding: 1rem; }
  `;
}

function getHomeStyles(): string {
  return `
    ${getHomeRatioStyles()}
    ${getCashTilesStyles()}
    ${getFlowsChartStyles()}
    ${getLastMonthCardStyles()}
    .home-cards { display: grid; gap: 20px; }
    .home-headline { display: flex; flex-direction: column; gap: 14px; }
    .home-headline-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .home-headline-words { flex: 1 1 16rem; min-width: 0; }
    .home-headline-text { margin: 0; font-size: 1.25rem; font-weight: 700; color: var(--text); }
    .home-headline-detail { margin: 2px 0 0; font-size: var(--text-sm); color: var(--text-muted); font-variant-numeric: tabular-nums; }
    .home-last-checkin { white-space: nowrap; }
    .home-headline-link { font-size: var(--text-sm); }
    .home-headline-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 36px; height: 36px; border-radius: 10px; }
    .home-headline-icon-good { background: var(--good-tint); color: var(--good); }
    .home-headline-icon-attention { background: var(--attention-tint); color: var(--attention); }
    .home-headline-icon-danger { background: var(--danger-tint); color: var(--danger); }
    .home-headline-icon-muted { background: var(--surface-sunken); color: var(--text-muted); }
    .home-icon-svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .home-needs-you-rows { list-style: none; margin: 0; padding: 0; }
    .home-needs-you-row { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--border); }
    .home-needs-you-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 30px; height: 30px; border-radius: 8px; background: var(--attention-tint); color: var(--attention); }
    .home-needs-you-words { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
    .home-needs-you-text { font-weight: 600; overflow-wrap: anywhere; }
    .home-needs-you-source { font-size: var(--text-sm); color: var(--text-muted); }
    .home-needs-you-row .btn { flex: none; }
    @media (max-width: 767px) { .home-needs-you-row .btn { min-height: 44px; display: inline-flex; align-items: center; } }
  `;
}
