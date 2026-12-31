import { escapeHtml } from "../../BaseView";

export function generateAccountTypeFilter(
  accountTypes: string[],
  currentMonth: string,
): string {
  return `
    <div id="filter-section" class="filter-section">
      <h3 style="margin: 0 0 15px 0; font-size: 16px; font-weight: 600;">Account Type Filter</h3>
      <form id="account-type-filter-form" data-action="filter-account-types" data-month="${escapeHtml(currentMonth)}" style="display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; align-items: center;">
        <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
          <input 
            type="checkbox" 
            name="accountTypes" 
            value="cash"
            ${accountTypes.includes("cash") ? "checked" : ""}
            style="cursor: pointer;">
          <span>Cash</span>
        </label>
        <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
          <input 
            type="checkbox" 
            name="accountTypes" 
            value="credit"
            ${accountTypes.includes("credit") ? "checked" : ""}
            style="cursor: pointer;">
          <span>Credit</span>
        </label>
        <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
          <input 
            type="checkbox" 
            name="accountTypes" 
            value="investment"
            ${accountTypes.includes("investment") ? "checked" : ""}
            style="cursor: pointer;">
          <span>Investment</span>
        </label>
      </form>
    </div>
  `;
}
