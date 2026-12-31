import { MAX_COMPARED_WHAT_IFS } from "../models/WhatIfEffects";
import { whatIfPageUrl, type WhatIfPageData } from "../models/WhatIfPage";
import { escapeHtml, jsonAttr, wrapWithNavigation } from "./BaseView";
import { generateForecastForm } from "./components/ForecastForm";
import { getNetWorthChartStyles } from "./components/NetWorthChart";
import { getPlanRowStyles } from "./components/PlanRow";
import { getRatioBarStyles } from "./components/RatioBar";
import { getRowMenuStyles } from "./components/RowMenu";
import { getTransactionRowStyles } from "./components/TransactionRow";
import { getModalStyles } from "./SharedStyles";
import { renderWhatIfBar, renderWhatIfStarters } from "./whatif/WhatIfBar";
import { renderWhatIfComparison } from "./whatif/WhatIfComparison";
import { renderWhatIfDialog, renderWhatIfGroups } from "./whatif/WhatIfGroups";
import { renderWhatIfLead } from "./whatif/WhatIfLead";
import { getWhatIfPlanStyles } from "./whatif/WhatIfPlan";
import { getWhatIfPlanItemChangeStyles } from "./whatif/WhatIfPlanItemChange";
import { getWhatIfStyles } from "./whatif/WhatIfStyles";

function styles(): string {
  return `<style>
    ${getTransactionRowStyles()}
    ${getRowMenuStyles()}
    ${getPlanRowStyles()}
    ${getRatioBarStyles()}
    ${getNetWorthChartStyles()}
    ${getWhatIfStyles()}
    ${getWhatIfPlanStyles()}
    ${getWhatIfPlanItemChangeStyles()}
  </style>${getModalStyles()}`;
}

function renderBody(data: WhatIfPageData): string {
  if (data.whatIfs.length === 0) return renderWhatIfStarters(data.starters);
  return `
    ${renderWhatIfBar(data)}
    ${renderWhatIfLead(data)}
    ${renderWhatIfComparison(data)}
    ${renderWhatIfGroups(data)}
  `;
}

export function renderWhatIfPage(data: WhatIfPageData): string {
  const reloadUrl = whatIfPageUrl({ compare: data.compare, together: data.together });
  const content = `
    ${styles()}
    <div class="whatif-page" data-controller="whatif" data-testid="whatif-page" data-reload-url="${escapeHtml(reloadUrl)}" data-new-month="${escapeHtml(data.newWhatIfMonth)}" data-compare="${escapeHtml(data.compare.join(","))}" data-together="${data.together}" data-max-compare="${MAX_COMPARED_WHAT_IFS}" data-line-signs="${jsonAttr(data.lineSigns)}">
      ${renderBody(data)}
    </div>
    ${generateForecastForm({ categories: data.categories, scenarios: data.whatIfs })}
    ${renderWhatIfDialog()}
    <script src="/whatif-controller.js"></script>
  `;
  return wrapWithNavigation("What-if", content, "whatif");
}
