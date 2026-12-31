/** ReconciliationView - View for comparing forecasts with actual transactions */

import type { NeedsReviewExtras } from "./reconciliation/sections/NeedsReviewSection";
import {
  MonthlyReconciliation,
  CategoryReconciliation,
  MatchSuggestion,
} from "../models/Reconciliation";
import { escapeHtml, wrapWithNavigation } from "./BaseView";
import { CategoryWithPath } from "../models/Category";
import { getCurrentMonth } from "../utils/dateUtils";
import { getReconciliationStyles } from "./reconciliation/styles/ReconciliationStyles";
import { generateCategoryViewSection } from "./reconciliation/sections/CategoryViewSection";
import { getCategoryViewStyles } from "./reconciliation/styles/CategoryViewStyles";
import { generateForecastForm } from "./components/ForecastForm";
import { generateMatchModal } from "./reconciliation/shared/ManualMatchControls";
import type { Scenario } from "../models/Scenario";
import { generateMonthSelector } from "./reconciliation/components/MonthSelector";
import { generateSummarySection } from "./reconciliation/components/SummarySection";
import { generateAccountTypeFilter } from "./reconciliation/components/AccountTypeFilter";
import { getRuleOfferStyles, renderRuleOfferSlot } from "./components/RuleOffer";
import { generateNeedsReviewSection, isEmptyMonth } from "./reconciliation/sections";

import { DEFAULT_ACCOUNT_TYPES } from "../models/Account";
/** Generate the main reconciliation view */
export function generateReconciliationView(
  reconciliation: MonthlyReconciliation,
  categoryReconciliation: CategoryReconciliation[],
  month: string = getCurrentMonth(),
  accountTypes: string[] = [...DEFAULT_ACCOUNT_TYPES],
  categories?: CategoryWithPath[],
  ruleCategories?: { id: number; name: string; color_code?: string }[],
  matchSuggestions?: MatchSuggestion[],
  review: NeedsReviewExtras = {},
  scenarios: Scenario[] = [],
): string {
  const { summary, unmatched_forecasts, unmatched_transactions } =
    reconciliation;

  // Build query string for account types to pass to JS functions
  const accountTypesQuery = accountTypes
    .map((t) => `accountTypes=${t}`)
    .join("&");

  const content = `
    <div class="reconciliation-container" data-recon-month="${escapeHtml(month)}" data-recon-account-types="${accountTypesQuery}">
      ${generateMonthSelector(month, accountTypes)}
      ${renderRuleOfferSlot()}
      ${generateSummarySection(summary)}
      ${generateAccountTypeFilter(accountTypes, month)}
      ${generateNeedsReviewSection(
        unmatched_forecasts,
        unmatched_transactions,
        month,
        matchSuggestions,
        {
          forecasts: reconciliation.reviewed_forecasts,
          transactions: reconciliation.reviewed_transactions,
          transfers: reconciliation.transfer_transactions,
          transferSuggestions: reconciliation.transfer_suggestions,
        },
        { monthIsEmpty: isEmptyMonth(reconciliation), ...review, accountTypes },
      )}
      ${generateCategoryViewSection(categoryReconciliation, month, accountTypes)}
    </div>
    ${generateForecastForm({ categories, scenarios })}
    ${generateMatchModal()}

    ${getReconciliationStyles()}
    ${getCategoryViewStyles()}
    ${getRuleOfferStyles()}
    <script src="/category-view-controller.js"></script>
    <script src="/category-rules-controller.js"></script>
    <script src="/transaction-row-controller.js"></script>
    <script src="/needs-review-category-controller.js"></script>
    <script src="/ask-about-controller.js"></script>
  `;

  return wrapWithNavigation("Reconciliation", content, "reconciliation");
}
