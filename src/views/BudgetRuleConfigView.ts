import { BudgetRuleWithCategories } from "../models/BudgetRule";
import { renderPurposeLine } from "./components/PurposeLine";
import { Account, AccountWithStats } from "../models/Account";
import { wrapWithNavigation, escapeHtml } from "./BaseView";
import { bucketColor } from "./components/BucketColor";
import { CATEGORIES_PATH } from "../models/CategoriesPage";
import { MAX_OFF_AMOUNT_PERCENT, MIN_OFF_AMOUNT_PERCENT } from "../models/Reconciliation";

interface BudgetRuleConfigViewData {
  budgetRules: BudgetRuleWithCategories[];
  activeRule: BudgetRuleWithCategories | null;
  accounts: AccountWithStats[];
  offAmountPercent: number | string;
  offAmountSaved?: boolean;
  offAmountError?: string;
  message?: string;
  messageType?: "success" | "error" | "info";
}

const OFF_AMOUNT_URL = "/budget-rules/off-amount";

function renderOffAmountMessage(data: BudgetRuleConfigViewData): string {
  if (data.offAmountError) {
    return `<div class="alert alert-error" role="alert">${escapeHtml(data.offAmountError)}</div>`;
  }
  if (data.offAmountSaved) {
    return `<div class="alert alert-success" role="status" data-testid="surprise-settings-saved">Saved. The Check-in list uses it now.</div>`;
  }
  return "";
}

function renderOffAmountSection(data: BudgetRuleConfigViewData): string {
  return `
      <div class="config-section" data-testid="surprise-settings">
        <h2>
          <span>Surprises</span>
        </h2>
        <p class="help-text">Check-in › Needs Review lists matched charges that differ from their plan item by more than this under Off-amount.</p>
        ${renderOffAmountMessage(data)}
        <form method="post" action="${OFF_AMOUNT_URL}" hx-post="${OFF_AMOUNT_URL}" hx-target="#main">
          <div class="form-group">
            <label class="form-label" for="off-amount-percent">Off-amount threshold (%)</label>
            <input class="form-input off-amount-input" type="number" id="off-amount-percent" name="off_amount_percent"
              min="${MIN_OFF_AMOUNT_PERCENT}" max="${MAX_OFF_AMOUNT_PERCENT}" step="1" required
              value="${escapeHtml(String(data.offAmountPercent))}">
          </div>
          <button type="submit" class="btn btn-primary">Save</button>
        </form>
      </div>`;
}

export function generateBudgetRuleConfigView(
  data: BudgetRuleConfigViewData
): string {
  const { activeRule, accounts, message, messageType } = data;

  // Create account default lookup
  const accountDefaults = new Map<number, number | null>();
  for (const account of accounts) {
    const defaultRuleCategoryId = (
      account as Account & { default_rule_category_id?: number | null }
    ).default_rule_category_id;
    accountDefaults.set(account.id, defaultRuleCategoryId || null);
  }

  const content = `
    <style>
      .budget-rule-config {
        max-width: 1400px;
        margin: 0 auto;
        padding: 20px;
      }

      .config-section {
        background: var(--surface);
        border: 1px solid transparent;
        border-radius: 8px;
        padding: 25px;
        margin-bottom: 30px;
        box-shadow: var(--card-shadow);
      }

      .config-section h2 {
        margin-top: 0;
        margin-bottom: 20px;
        border-bottom: 2px solid var(--primary-color);
        padding-bottom: 10px;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }

      .rule-list {
        display: flex;
        flex-direction: column;
        gap: 15px;
      }

      .rule-item {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 15px;
        background: var(--bg-color);
        border-radius: 6px;
        border: 2px solid var(--surface-sunken);
      }

      .rule-item.active {
        border-color: var(--success-color);
        background: var(--success-bg);
      }

      .rule-info {
        flex: 1;
      }

      .rule-name {
        font-size: 1.2em;
        font-weight: 600;
        margin-bottom: 5px;
      }

      .rule-description {
        color: var(--muted-color);
        font-size: 0.9em;
      }

      .rule-categories {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        margin-top: 10px;
      }

      .rule-category-badge {
        padding: 4px 10px;
        border-radius: 4px;
        font-size: 0.85em;
        color: var(--text-on-color);
      }

      .rule-actions {
        display: flex;
        gap: 10px;
      }

      .account-table {
        width: 100%;
        border-collapse: collapse;
      }

      .account-table th,
      .account-table td {
        padding: 10px;
        text-align: left;
        border-bottom: 1px solid var(--surface-sunken);
      }

      .account-table th {
        background: var(--bg-color);
        font-weight: 600;
      }

      /* An account type is not a status, so no status color (#1250) */
      .account-type-badge {
        padding: 3px 8px;
        border-radius: 4px;
        font-size: 0.85em;
        text-transform: uppercase;
        background: var(--surface-sunken);
        color: var(--text-muted);
      }

      .off-amount-input { max-width: 8rem; }

      @media (max-width: 767.98px) {
        .budget-rule-config { padding: 12px; }
        .config-section { padding: 16px; }
        .account-table thead { display: none; }
        .account-table, .account-table tbody { display: block; }
        .account-table tr {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          grid-template-areas: "name type" "rule rule";
          gap: 6px 10px;
          padding: 10px 0;
          border-bottom: 1px solid var(--surface-sunken);
        }
        .account-table td { padding: 0; border: 0; min-width: 0; overflow-wrap: anywhere; }
        .account-table td:nth-child(1) { grid-area: name; }
        .account-table td:nth-child(2) { grid-area: type; }
        .account-table td:nth-child(3) { grid-area: rule; }
        .account-table select { width: 100%; min-height: 44px; }
      }

      .help-text {
        color: var(--muted-color);
        font-size: 0.9em;
        font-style: italic;
        margin-top: 10px;
      }

      .btn {
        padding: 8px 16px;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        font-size: 0.9em;
        transition: all 0.2s;
      }

    </style>

    <div class="budget-rule-config" data-controller="budget-rule-config">
      ${message ? `<div class="alert alert-${messageType || "info"}">${escapeHtml(message)}</div>` : ""}

      ${renderPurposeLine("budget-rules")}

      <!-- Active Budget Rule Section -->
      <div class="config-section">
        <h2>
          <span>Active Budget Rule</span>
        </h2>
        ${
          activeRule
            ? `
          <div class="rule-item active">
            <div class="rule-info">
              <div class="rule-name">${escapeHtml(activeRule.name)}</div>
              <div class="rule-description">${escapeHtml(activeRule.description || "")}</div>
              <div class="rule-categories">
                ${activeRule.categories
                  .map(
                    (cat) => `
                  <span class="rule-category-badge" style="background-color: ${bucketColor(cat.name, cat.color_code)}">
                    ${escapeHtml(cat.name)}: ${cat.percentage}%
                  </span>
                `
                  )
                  .join("")}
              </div>
              <p class="help-text" data-testid="budget-rules-categories-link">Buckets are set on <a href="${CATEGORIES_PATH}" hx-get="${CATEGORIES_PATH}" hx-target="#main" hx-push-url="true">Categories ›</a></p>
            </div>
          </div>
        `
            : `
          <p style="color: var(--muted-color); font-style: italic;">No active budget rule. Please create or activate a rule below.</p>
        `
        }
      </div>

      ${renderOffAmountSection(data)}

      <!-- Account Defaults Section -->
      ${
        activeRule
          ? `
      <div class="config-section" id="account-defaults">
        <h2>
          <span>Account Defaults</span>
        </h2>
        <p class="help-text">
          Set a default rule category for specific accounts. This overrides category mappings for all transactions in the account.
          Useful for savings/investment accounts.
        </p>

        <table class="account-table">
          <thead>
            <tr>
              <th>Account Name</th>
              <th>Type</th>
              <th>Default Rule Category</th>
            </tr>
          </thead>
          <tbody>
            ${accounts
              .map(
                (account) => `
              <tr>
                <td>${escapeHtml(account.name)}</td>
                <td>
                  <span class="account-type-badge account-type-${account.account_type.toLowerCase()}">
                    ${escapeHtml(account.account_type)}
                  </span>
                </td>
                <td>
                  <select
                    data-change-action="update-account-default"
                    data-account-id="${account.id}"
                    aria-label="Default rule category for ${escapeHtml(account.name)}"
                  >
                    <option value="">-- Use Category Mapping --</option>
                    ${activeRule.categories
                      .map(
                        (ruleCat) => `
                      <option
                        value="${ruleCat.id}"
                        ${accountDefaults.get(account.id) === ruleCat.id ? "selected" : ""}
                      >
                        ${escapeHtml(ruleCat.name)}
                      </option>
                    `
                      )
                      .join("")}
                  </select>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
      `
          : ""
      }
    </div>

    <script src="/budget-rule-config-controller.js"></script>
  `;

  return wrapWithNavigation("Budget Rules", content, "budget-rules");
}
