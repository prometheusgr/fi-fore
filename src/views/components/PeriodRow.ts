import { escapeHtml } from "../BaseView";
import type { MonthRelation } from "../../utils/dateUtils";

export interface PeriodStep {
  url: string | null;
  name: string;
  reason?: string;
}

export interface PeriodRowOptions {
  idPrefix: string;
  label?: string;
  relative?: { text: string; relation: MonthRelation };
  steps?: { previous: PeriodStep; next: PeriodStep };
  htmx?: boolean;
  picker?: string;
  pickerNoun?: "month" | "year" | "range";
  note?: string;
  extras?: string;
  dialog?: string;
  tabs?: string;
  attributes?: string;
}

const CHEVRON = '<svg class="period-chip-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg>';

function renderStep(step: PeriodStep, testId: string, glyph: string, htmx: boolean): string {
  const name = escapeHtml(step.name);
  if (!step.url) {
    const title = step.reason ? ` title="${escapeHtml(step.reason)}"` : "";
    return `<a class="period-step" role="link" aria-disabled="true" data-testid="${testId}" aria-label="${name}"${title}>${glyph}</a>`;
  }
  const href = escapeHtml(step.url);
  const swap = htmx ? ` hx-get="${href}" hx-target="#main" hx-push-url="true"` : "";
  return `<a href="${href}"${swap} class="period-step" data-testid="${testId}" aria-label="${name}" title="${name}">${glyph}</a>`;
}

function renderChip(label: string, prefix: string, picker?: string, noun = "month"): string {
  const text = `<span class="period-chip-label" data-testid="${prefix}-label">${escapeHtml(label)}</span>`;
  if (!picker) return `<span class="period-chip is-static">${text}</span>`;
  return `<button type="button" class="period-chip" data-action="open-month-picker" data-testid="${prefix}-picker-open" aria-haspopup="dialog" ${picker}>${text}<span class="sr-only">, choose a ${noun}</span>${CHEVRON}</button>`;
}

function renderContext(prefix: string, relative: PeriodRowOptions["relative"], reason?: string, note = ""): string {
  const words = relative ? `<span class="period-relative is-${relative.relation}" data-testid="${prefix}-relative">${escapeHtml(relative.text)}</span>` : "";
  const why = reason ? `<span class="period-disabled-reason" data-testid="${prefix}-disabled-reason">${escapeHtml(reason)}</span>` : "";
  return words || why || note ? `<span class="period-context">${words}${why}${note}</span>` : "";
}

function renderPeriod(options: PeriodRowOptions): string {
  const { idPrefix: prefix, label, relative, steps, htmx = true } = options;
  if (!label) return "";
  const reasons = steps ? [steps.previous, steps.next].filter((step) => !step.url && step.reason).map((step) => step.reason) : [];
  const reason = [...new Set(reasons)].join(" · ");
  return `<div class="period-row-period">
      ${steps ? renderStep(steps.previous, `${prefix}-prev`, "‹", htmx) : ""}
      ${renderChip(label, prefix, options.picker, options.pickerNoun)}
      ${steps ? renderStep(steps.next, `${prefix}-next`, "›", htmx) : ""}
      ${renderContext(prefix, relative, reason, options.note)}
      ${options.extras ?? ""}
    </div>`;
}

/** The period row shared by Days, Month, Year and Home (K3, #2374): ‹ chip › and relative words, then the page's tabs */
export function renderPeriodRow(options: PeriodRowOptions): string {
  const attributes = options.attributes ? ` ${options.attributes}` : "";
  const tabs = options.tabs ? `<div class="period-row-tabs">${options.tabs}</div>` : "";
  return `<div class="period-row"${attributes}>
    ${renderPeriod(options)}
    ${tabs}
    ${options.dialog ?? ""}
  </div>`;
}

export function getPeriodRowStyles(): string {
  return `
    .period-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: var(--space-2) var(--space-3);
      margin-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }
    .period-row-period {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      min-width: 0;
      min-height: 44px;
      padding-bottom: 8px;
    }
    .period-row-tabs { margin-left: auto; min-width: 0; }
    .period-row-tabs .lens-tabs { display: flex; flex-wrap: wrap; gap: 2px; }
    .period-row-tabs .lens-tab { padding-left: 10px; padding-right: 10px; }
    .period-chip {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      min-height: var(--target-min);
      padding: 0 var(--space-3);
      border: 1px solid var(--border-strong);
      border-radius: var(--card-radius);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-size: var(--text-lg);
      font-weight: 700;
      white-space: nowrap;
      box-sizing: border-box;
    }
    button.period-chip { cursor: pointer; }
    button.period-chip:hover { border-color: var(--accent); }
    button.period-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .period-chip.is-static { border-color: transparent; background: none; padding: 0; }
    .period-chip-chevron {
      width: 18px;
      height: 18px;
      flex: none;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .period-step {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: var(--target-min);
      min-height: var(--target-min);
      box-sizing: border-box;
      font-size: 1.25rem;
      line-height: 1;
      color: var(--accent-hover);
      text-decoration: none;
      border: 1px solid var(--border-strong);
      border-radius: var(--card-radius);
    }
    .period-step:hover, .period-step:focus-visible { border-color: var(--accent); }
    .period-step[aria-disabled="true"] { color: var(--text-disabled); background: var(--page-bg); border-color: var(--border); cursor: not-allowed; }
    .period-context { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; line-height: 1.25; }
    .period-relative { font-size: var(--text-sm); font-weight: 600; color: var(--text-muted); }
    .period-relative.is-current { color: var(--good); }
    .period-relative.is-past { color: var(--attention); }
    .period-disabled-reason { color: var(--text-muted); font-size: var(--text-xs); }
    @media (max-width: 999.98px) {
      .period-row-tabs { flex-basis: 100%; margin-left: 0; }
    }
    @media (max-width: 767.98px) {
      .period-row-tabs .lens-tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
      .period-row-tabs .lens-tabs::-webkit-scrollbar { display: none; }
      .period-row-tabs .lens-tab { flex: none; white-space: nowrap; }
    }
  `;
}
