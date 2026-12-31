import { escapeHtml } from "../BaseView";
import { renderPeriodRow, type PeriodStep } from "./PeriodRow";
import { getMonthPickerStyles, monthPickerChipAttributes, renderMonthPickerDialog, type PickerNoun } from "./MonthPicker";
import { addMonths, formatMonthDisplay, monthWords, type MonthRelation } from "../../utils/dateUtils";

// Month's trends page (#2432); one month's 50/30/20 and the plan items that apply in a month hang off it.
export const MONTH_URL = "/api/month";

export function monthMixUrl(month: string): string {
  return `/api/month/mix?month=${encodeURIComponent(month)}`;
}

export function monthPlanUrl(month: string, category?: string): string {
  const query = new URLSearchParams({ applies: month });
  if (category) query.set("category", category);
  return `/api/forecasts?${query.toString()}`;
}

export function htmxLink(url: string, attrs: string, body: string): string {
  const href = escapeHtml(url);
  return `<a href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true" ${attrs}>${body}</a>`;
}

interface LensBarConfig<T extends string> {
  active: T;
  tabs: { id: T; label: string }[];
  navLabel: string;
  lensUrl: (lens: T) => string;
  label: string;
  steps: { previous: PeriodStep; next: PeriodStep };
  relative?: { text: string; relation: MonthRelation };
  picker?: URLSearchParams;
  pickerNoun?: PickerNoun;
  trailing?: string;
}

export interface LensBarOptions {
  today?: string;
}

function renderLensTabs<T extends string>({ active, tabs, navLabel, lensUrl }: LensBarConfig<T>): string {
  const links = tabs.map(({ id, label }) =>
    htmxLink(
      lensUrl(id),
      `class="lens-tab${id === active ? " active" : ""}" data-testid="lens-${id}"${id === active ? ' aria-current="page"' : ""}`,
      label,
    ),
  );
  return `<nav class="lens-tabs" aria-label="${navLabel}">${links.join("")}</nav>`;
}

// Year: the period row with the lens tabs at its end (K3, #2374).
function renderLensBar<T extends string>(config: LensBarConfig<T>): string {
  const row = renderPeriodRow({
    idPrefix: "period",
    label: config.label,
    relative: config.relative,
    steps: config.steps,
    picker: config.picker && monthPickerChipAttributes(config.picker),
    pickerNoun: config.pickerNoun,
    dialog: config.picker && renderMonthPickerDialog(config.pickerNoun),
    tabs: config.tabs.length > 0 ? renderLensTabs(config) : config.trailing,
    attributes: config.picker ? 'data-testid="period-row" data-controller="month-header"' : 'data-testid="period-row"',
  });
  return config.picker ? `${row}<script src="/month-header-controller.js"></script>` : row;
}

function step(url: string | null, name: string, reason?: string): PeriodStep {
  return url ? { url, name } : { url: null, name, reason };
}

/** One month's 50/30/20 (How it adds up): steps and the picker stay on it; Month's trends are a link away */
export function renderMonthMixBar(month: string, options: LensBarOptions = {}): string {
  const name = (offset: number) => `${formatMonthDisplay(addMonths(month, offset), "long")}, ${offset < 0 ? "previous" : "next"} month`;
  return renderLensBar({
    active: "mix",
    tabs: [],
    navLabel: "Trends",
    lensUrl: () => monthMixUrl(month),
    label: formatMonthDisplay(month, "long"),
    steps: { previous: step(monthMixUrl(addMonths(month, -1)), name(-1)), next: step(monthMixUrl(addMonths(month, 1)), name(1)) },
    relative: options.today ? monthWords(month, options.today) : undefined,
    picker: new URLSearchParams({ month, lens: "mix" }),
    trailing: htmxLink(MONTH_URL, 'class="period-review" data-testid="month-trends-link"', "Trends ›"),
  });
}

export function getMonthLensBarStyles(): string {
  return `
    ${getMonthPickerStyles()}
    .lens-page { max-width: 1200px; margin: 0 auto; padding: 20px; }
    @media (max-width: 767.98px) { .lens-page { padding: 12px 0; } }
    .lens-tabs { display: flex; gap: 4px; }
    .lens-tab {
      padding: 8px 14px;
      color: var(--text-muted);
      text-decoration: none;
      border-bottom: 3px solid transparent;
      margin-bottom: -1px;
    }
    .lens-tab:hover { color: var(--accent-hover); }
    .lens-tab.active {
      color: var(--accent-hover);
      font-weight: 600;
      border-bottom-color: var(--accent);
    }
    .period-review { color: var(--text-muted); font-size: 0.85em; }
    .period-review:hover, .period-review:focus-visible { color: var(--accent-hover); }
    .lens-note { margin: 8px 0; color: var(--text-muted); }
  `;
}
