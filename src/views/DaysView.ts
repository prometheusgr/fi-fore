/** DaysView - Unified Days dashboard view combining dashboard and reconciliation */

import { wrapWithNavigation } from "./BaseView";
import { CategoryWithPath } from "../models/Category";
import { formatMonthDisplay, getCurrentDate, getMonthEndDate, getMonthStartDate, type MonthRange } from "../utils/dateUtils";
import { renderUncategorizedMerchantsLine } from "./components/MerchantList";
import {
  MonthlyReconciliation,
  CategoryReconciliation,
  MatchSuggestion,
  PastCharge,
} from "../models/Reconciliation";
import { getRuleOfferStyles, renderRuleOfferSlot } from "./components/RuleOffer";
import { countNeedsReview, generateNeedsReviewSection, isEmptyMonth } from "./reconciliation/sections";
import { generateForecastForm } from "./components/ForecastForm";
import { generateMatchModal } from "./reconciliation/shared/ManualMatchControls";
import type { Scenario } from "../models/Scenario";
import { generateAccountTypeFilter } from "./reconciliation/components/AccountTypeFilter";
import { getReconciliationStyles } from "./reconciliation/styles/ReconciliationStyles";
import { generateCategoryViewSection } from "./reconciliation/sections/CategoryViewSection";
import { getCategoryViewStyles } from "./reconciliation/styles/CategoryViewStyles";
import { generateCashTiles, getCashTilesStyles } from "./days/CashTiles";
import { getMonthLensBarStyles, htmxLink } from "./components/MonthLensBar";
import { daysUrl, getDaysTabsStyles, renderDaysTabs } from "./days/DaysTabs";
import { getMonthHeaderStyles, renderMonthHeader } from "./days/MonthHeader";
import { defaultDaysTab, type DaysTab } from "../models/DaysTab";
import { getUnplannedRecurringStyles, renderUnplannedRecurringSlot } from "./components/UnplannedRecurringLine";
import type { OffAmountSurprise } from "../services/SurpriseService";
import type { CashStatusData } from "../models/CashStatusBreakdown";
import { getHomeRatioStyles, renderLazyCard, renderLazyRatioCard } from "./HomeView";
import { getRoomToSpendStyles } from "./MonthMixView";
import { getCategoryNotesStyles } from "./days/CategoryNotes";
import { getCheckedInStyles, renderCheckedInStrip } from "./components/CheckedIn";

/** The Cash tab's figures; the page carries them only when Cash is open (#2349). */
type DaysCashPosition = Pick<
  CashStatusData,
  | "accountBalances"
  | "priorMonthCashBalance"
  | "cashChurnData"
  | "cashForecastData"
  | "projectedStart"
  | "cardPayments"
  | "pendingSpend"
  | "freshness"
  | "cashGaps"
  | "rows"
>;

export interface DaysViewData extends Partial<DaysCashPosition> {
  currentMonth: string;
  categories: CategoryWithPath[];
  scenarios?: Scenario[];
  accountTypes: string[];
  reconciliation: MonthlyReconciliation;
  /** Categories' spending rows; set when Categories is open (#2349). */
  categoryReconciliation?: CategoryReconciliation[];
  /** Income categories, shown as their own group in Categories (#1354). */
  incomeReconciliation?: CategoryReconciliation[];
  matchSuggestions?: MatchSuggestion[];
  /** Matched charges off their plan amount; Needs Review lists them (#1428). */
  offAmount: OffAmountSurprise[];
  /** The Needs review tab's pill, counted on every tab; absent, counted from the reconciliation here. */
  reviewCount?: number;
  /** Each unmatched plan item's earlier matched charges, newest first (#1554). */
  pastCharges?: Map<number, PastCharge[]>;
  /** This month's category budgets; No plan item yet offers no second one (#2557). */
  budgetedCategories?: string[];
  /** The month's charges with no category; Needs review links them to the merchant list (#2425). */
  uncategorizedCount?: number;
  /** First and last month with transactions; the month arrows stop there. Absent or null leaves them unbounded. */
  monthRange?: MonthRange | null;
  /** The household's YYYY-MM-DD; absent, the process's day (#1343). */
  today?: string;
  /** The tab the URL asked for; absent, `defaultDaysTab()` picks one (#2336). */
  tab?: DaysTab;
  /** Last month, once it is checked in; set only on this month (#2630). */
  checkedInMonth?: string;
}

function cashPositionOf(data: DaysViewData): DaysCashPosition {
  const { accountBalances, priorMonthCashBalance, cashChurnData, cashForecastData } = data;
  if (!accountBalances || priorMonthCashBalance === undefined || !cashChurnData || !cashForecastData) {
    throw new Error("Days' Cash tab rendered without its cash position");
  }
  return { ...data, accountBalances, priorMonthCashBalance, cashChurnData, cashForecastData };
}

function renderCashTab(data: DaysViewData, today: string): string {
  const { currentMonth, accountTypes } = data;
  const cash = cashPositionOf(data);
  return `
    ${generateAccountTypeFilter(accountTypes, currentMonth)}
    <div id="cash-position" data-testid="cash-position-section">
      ${generateCashTiles({
        currentMonth,
        today,
        accountBalances: cash.accountBalances,
        priorMonthCashBalance: cash.priorMonthCashBalance,
        cashChurnData: cash.cashChurnData,
        cashForecastData: cash.cashForecastData,
        accountTypes,
        projectedStart: cash.projectedStart,
        cardPayments: cash.cardPayments,
        pendingSpend: cash.pendingSpend,
        freshness: cash.freshness,
        cashGaps: cash.cashGaps,
        rows: cash.rows,
        needsReviewHref: daysUrl({ month: currentMonth, tab: "review", accountTypes }),
      })}
    </div>
  `;
}

function renderUncategorizedLine(data: DaysViewData): string {
  const month = data.currentMonth;
  return renderUncategorizedMerchantsLine(data.uncategorizedCount ?? 0, {
    importedFrom: getMonthStartDate(month),
    importedTo: getMonthEndDate(month),
  });
}

function renderReviewTab(data: DaysViewData, isThisMonth: boolean, today: string): string {
  const { reconciliation, currentMonth, accountTypes } = data;
  return `
    ${isThisMonth ? renderUnplannedRecurringSlot() : ""}
    ${renderRuleOfferSlot()}
    ${renderUncategorizedLine(data)}
    ${generateAccountTypeFilter(accountTypes, currentMonth)}
    <div id="needs-review">
      ${generateNeedsReviewSection(
        reconciliation.unmatched_forecasts,
        reconciliation.unmatched_transactions,
        currentMonth,
        data.matchSuggestions,
        {
          forecasts: reconciliation.reviewed_forecasts,
          transactions: reconciliation.reviewed_transactions,
          transfers: reconciliation.transfer_transactions,
          transferSuggestions: reconciliation.transfer_suggestions,
        },
        {
          monthIsEmpty: isEmptyMonth(reconciliation),
          offAmount: data.offAmount,
          pastCharges: data.pastCharges,
          accountTypes,
          categories: data.categories,
          budgetedCategories: data.budgetedCategories,
          monthRunning: isThisMonth,
          monthEnded: data.currentMonth < today.slice(0, 7),
        },
      )}
    </div>
  `;
}

// Room to spend and the category notes moved here from Month's Mix and Month in Review (#2431).
function renderRatioTab(month: string): string {
  const label = formatMonthDisplay(month, "long");
  return `<div id="ratio" class="days-ratio">
    ${renderLazyRatioCard("days-ratio-card", month)}
    ${renderLazyCard("days-room", `Room to spend · ${label}`, `/api/month/room?month=${month}`)}
    ${renderLazyCard("days-category-notes", `Category notes · ${label}`, `/api/reconciliation/${month}/notes`)}
  </div>`;
}

function renderCategoriesTab(data: DaysViewData): string {
  const { currentMonth, accountTypes, reconciliation, categoryReconciliation } = data;
  if (!categoryReconciliation) throw new Error("Days' Categories tab rendered without its rows");
  return `
    ${renderRuleOfferSlot()}
    ${generateAccountTypeFilter(accountTypes, currentMonth)}
    <div id="categories">
      ${generateCategoryViewSection(categoryReconciliation, currentMonth, accountTypes, {
        income: data.incomeReconciliation,
        crossMonth: reconciliation.summary.cross_month_matches,
      })}
    </div>
  `;
}

function renderTabPanel(tab: DaysTab, data: DaysViewData, today: string): string {
  const isThisMonth = data.currentMonth === today.slice(0, 7);
  const body =
    tab === "review"
      ? renderReviewTab(data, isThisMonth, today)
      : tab === "ratio"
        ? renderRatioTab(data.currentMonth)
        : tab === "categories"
          ? renderCategoriesTab(data)
          : renderCashTab(data, today);
  return `<div class="days-tab-panel" data-testid="days-panel-${tab}">${body}</div>`;
}

/** Generates the unified Days view HTML */
export function renderDaysView(data: DaysViewData): string {
  const { currentMonth, categories, accountTypes, reconciliation, monthRange } = data;

  const today = data.today ?? getCurrentDate();
  const reviewCount =
    data.reviewCount ??
    countNeedsReview(
      reconciliation.unmatched_forecasts,
      reconciliation.unmatched_transactions,
      data.matchSuggestions,
      data.offAmount,
      reconciliation.transfer_suggestions,
      currentMonth < today.slice(0, 7),
    );
  const tab = data.tab ?? defaultDaysTab(reviewCount);
  // Build query string for account types to pass to JS functions
  const accountTypesQuery = accountTypes
    .map((t) => `accountTypes=${t}`)
    .join("&");

  const daysContent = `
    <style>
      ${generateDaysViewStyles()}
      ${getMonthLensBarStyles()}
      ${getMonthHeaderStyles()}
      ${getDaysTabsStyles()}
      ${getCashTilesStyles()}
      ${getUnplannedRecurringStyles()}
      ${getHomeRatioStyles()}
      ${getRoomToSpendStyles()}
      ${getCategoryNotesStyles()}
      ${getCheckedInStyles()}
      .days-ratio { display: flex; flex-direction: column; gap: 16px; margin-bottom: 20px; }
      .days-home-link { margin: 0 0 12px; font-size: 0.85rem; text-align: right; }
    </style>

    <div class="reconciliation-container" data-recon-month="${currentMonth}" data-recon-account-types="${accountTypesQuery}" data-days-tab="${tab}">
      <section class="page-section days-view">
        <p class="days-home-link">${htmxLink("/home", 'data-testid="days-home-link"', "Overview on Home ›")}</p>

        ${renderMonthHeader({
          month: currentMonth,
          today,
          range: monthRange ?? null,
          tab: data.tab,
          accountTypes,
          tabs: renderDaysTabs(tab, { month: currentMonth, accountTypes, reviewCount }),
        })}
        ${renderCheckedInStrip(data.checkedInMonth)}
        ${renderTabPanel(tab, data, today)}
      </section>

      ${generateForecastForm({ categories, scenarios: data.scenarios })}
      ${generateMatchModal()}
    </div>

    ${getReconciliationStyles()}
    ${getCategoryViewStyles()}
    ${getRuleOfferStyles()}
    
    <script src="/days.js"></script>
    <script src="/month-header-controller.js"></script>
    <script src="/category-view-controller.js"></script>
    <script src="/category-rules-controller.js"></script>
    <script src="/transaction-row-controller.js"></script>
    <script src="/needs-review-category-controller.js"></script>
    <script src="/ask-about-controller.js"></script>
  `;

  return wrapWithNavigation("Check-in", daysContent, "days");
}

function generateDaysViewStyles(): string {
  return `
    .days-view {
      max-width: 1400px;
      margin: 0 auto;
    }

    .days-tab-panel > .filter-section {
      margin-bottom: 16px;
    }

    .summary-card {
      background: var(--surface);
      padding: 20px;
      border-radius: 8px;
      box-shadow: var(--card-shadow);
    }

    .summary-card h3 {
      margin-top: 0;
      margin-bottom: 15px;
      color: var(--text);
      font-size: 1.3rem;
    }

    .days-widget {
      background: var(--surface);
      padding: 20px;
      border-radius: 8px;
      box-shadow: var(--card-shadow);
    }

    .days-widget h3 {
      margin-top: 0;
      margin-bottom: 15px;
      color: var(--text);
      font-size: 1.2rem;
      border-bottom: 2px solid var(--accent);
      padding-bottom: 8px;
    }

    .positive {
      color: var(--text);
    }

    .negative {
      color: var(--text);
    }
  `;
}
