/** MonthDropdown Component - Reusable month dropdown generator */

import { escapeHtml } from "../BaseView";
import {
  getMonthOffset,
  formatMonthDisplay,
} from "../../utils/dateUtils";

export interface MonthDropdownConfig {
  startOffset?: number; // Months before current (default: 0)
  endOffset?: number; // Months after current (default: 36)
  selectedMonth?: string; // YYYY-MM format
  format?: "long" | "short"; // Display format (default: long)
}

/** Generates month dropdown options */
export function generateMonthOptions(config: MonthDropdownConfig): string {
  const {
    startOffset = 0,
    endOffset = 36,
    selectedMonth,
    format = "long",
  } = config;

  const options: string[] = [];

  // Generate options from startOffset to endOffset-1
  for (let i = startOffset; i < endOffset; i++) {
    const monthValue = getMonthOffset(i);
    const monthLabel = formatMonthDisplay(monthValue, format);
    const selected = monthValue === selectedMonth ? " selected" : "";

    options.push(
      `<option value="${escapeHtml(monthValue)}"${selected}>${escapeHtml(
        monthLabel
      )}</option>`
    );
  }

  return options.join("\n              ");
}
