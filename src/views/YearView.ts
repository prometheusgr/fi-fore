/** Year (Y2, #2485): one long-view page, no lenses: the range, the plan's net worth beside its split by year, and a row per year */

import type { YearPageData } from "../models/YearPage";
import { escapeHtml, wrapWithNavigation } from "./BaseView";
import { renderEmptyState } from "./components/EmptyState";
import { renderPeriodRow } from "./components/PeriodRow";
import { getMonthPickerStyles, monthPickerChipAttributes, renderMonthPickerDialog } from "./components/MonthPicker";
import { getNetWorthChartStyles } from "./components/NetWorthChart";
import { getRatioBarStyles } from "./components/RatioBar";
import { renderYearLongView } from "./year/YearLongView";
import { getYearRangeStyles, rangeLabel } from "./year/YearRange";
import { renderYearRows } from "./year/YearRows";
import { getYearStyles } from "./year/YearStyles";

export interface YearPageOptions {
  // The chip just saved, so focus returns to it after the page swaps in.
  focus?: string;
}

function periodRow(data: YearPageData): string {
  return `${renderPeriodRow({
    idPrefix: "period",
    label: rangeLabel(data.rows[0].year, data.range),
    relative: { text: `Next ${data.range} years`, relation: "current" },
    picker: monthPickerChipAttributes(new URLSearchParams({ period: "range" })),
    pickerNoun: "range",
    dialog: renderMonthPickerDialog("range"),
    attributes: 'data-testid="period-row" data-controller="month-header"',
  })}<script src="/month-header-controller.js"></script>`;
}

function styles(): string {
  return `<style>${getMonthPickerStyles()}${getRatioBarStyles()}${getNetWorthChartStyles()}${getYearRangeStyles()}${getYearStyles()}</style>`;
}

export function renderYearPage(data: YearPageData, today: string, options: YearPageOptions = {}): string {
  const focus = options.focus ? ` data-focus="${escapeHtml(options.focus)}"` : "";
  const content = `${styles()}
    ${periodRow(data)}
    <div class="year-page" data-controller="year" data-testid="year-page"${focus}>
      ${renderYearLongView(data)}
      ${renderYearRows(data, today)}
    </div>
    <script src="/year-controller.js"></script>`;
  return wrapWithNavigation("Outlook", content, "years");
}

export function renderYearEmptyPage(): string {
  const content = `${styles()}
    <div class="year-page" data-testid="year-page">
      ${renderEmptyState({ message: "Your year fills in once your plan has recurring items.", actionLabel: "Add a plan item", actionUrl: "/api/forecasts" })}
    </div>`;
  return wrapWithNavigation("Outlook", content, "years");
}
