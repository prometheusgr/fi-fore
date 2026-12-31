import { isDateOnly, parseDbTimestamp, toLocalDateString } from "../../utils/dateUtils";
import { htmxLink } from "../components/MonthLensBar";
import { renderLocalShortDate } from "../components/LocalDate";
import { staleAccountText } from "../components/StaleAccountText";
import { renderGroupUncapped, type CashNoteGroup } from "./CashNotes";
import type { CashStatusData, StaleCashAccount } from "../../models/CashStatusBreakdown";

const LIVE_CONNECTIONS_URL = "/api/live-connections";
const IMPORT_URL = "/api/import";

function staleAction(account: StaleCashAccount): string {
  const [url, label] =
    account.kind === "reauth" ? [LIVE_CONNECTIONS_URL, "Reconnect SimpleFIN"] : account.linked ? [IMPORT_URL, "Sync with SimpleFIN"] : [IMPORT_URL, "Import"];
  return htmxLink(url, 'data-testid="cash-stale-action"', label);
}

function staleLine(account: StaleCashAccount): string {
  return `<li class="cash-freshness-stale" data-testid="cash-stale" data-reason="${account.kind}">${staleAccountText(account.accountName, account.kind, account.linked, account.lastDataAt)} · ${staleAction(account)}</li>`;
}

// Days' Cash now already says "as of" today, so a figure from today needs no line of its own (#2366).
function isDay(value: string, day: string | undefined): boolean {
  const parsed = isDateOnly(value) ? null : parseDbTimestamp(value);
  return day !== undefined && (parsed ? toLocalDateString(parsed) : value) === day;
}

// "Current cash as of Nov 24", then per stale account the reason and the action, worded like Home's Next step (#1885).
export function cashFreshnessGroup(data: CashStatusData, today?: string): CashNoteGroup | null {
  const { freshness } = data;
  if (!freshness) return null;
  const asOf = freshness.asOf && !isDay(freshness.asOf, today) ? [`<li data-testid="cash-as-of">Current cash as of ${renderLocalShortDate(freshness.asOf)}</li>`] : [];
  return {
    lines: [...asOf, ...freshness.stale.map(staleLine)],
    list: (items, continued) =>
      `<ul class="cash-freshness"${continued ? "" : ' data-testid="cash-freshness"'} aria-label="How current the cash figure is">${items}</ul>`,
  };
}

export function renderCashFreshness(data: CashStatusData): string {
  return renderGroupUncapped(cashFreshnessGroup(data));
}

export function getCashFreshnessStyles(): string {
  return `
      .cash-freshness { list-style: none; margin: var(--space-2) 0 0; padding: 0; font-size: var(--text-sm); color: var(--text-muted); }
      .cash-freshness li + li { margin-top: var(--space-1); }
      .cash-freshness .cash-freshness-stale { color: var(--attention); }
      .cash-freshness a { color: var(--accent); }`;
}
