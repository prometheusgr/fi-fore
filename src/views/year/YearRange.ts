/** Year's range (#2485): the period chip reads "2026 to 2036" and its picker offers 5, 10 or 20 years */

import { YEAR_RANGES, type YearRange } from "../../models/YearPage";
import { jsonAttr } from "../BaseView";

export function rangeLabel(fromYear: number, range: number): string {
  return `${fromYear} to ${fromYear + range}`;
}

export function renderRangePickerList(range: YearRange, thisYear: number): string {
  const items = YEAR_RANGES.map((option) => {
    const current = option === range ? ' aria-current="true"' : "";
    return `<li><button type="button" class="month-option year-range-option" hx-put="/years/range" hx-vals="${jsonAttr({ range: String(option) })}" hx-target="#main" data-testid="year-range-${option}"${current}><span class="month-option-name">${option} years</span><span class="period-relative is-future">${rangeLabel(thisYear, option)}</span></button></li>`;
  }).join("");
  return `<ul class="month-picker-list">${items}</ul>`;
}

export function getYearRangeStyles(): string {
  return `
    .year-range-option { width: 100%; background: var(--surface); font: inherit; text-align: left; cursor: pointer; }
  `;
}
