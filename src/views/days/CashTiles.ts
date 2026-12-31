import { escapeHtml, formatMoney } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";
import { cashStatusTotals, moneyOutPastPlan, shownCashStatusCells } from "../../utils/cashStatusMath";
import { cashStatusCellTitle, type CashPlanRow, type CashStatusCell, type CashStatusData, type CashStatusTotals, type ProjectionBasis } from "../../models/CashStatusBreakdown";
import { categoryIconFor, renderRowIcon, type RowIconName } from "../components/RowIcons";
import { htmxLink } from "../components/MonthLensBar";
import { accountPageUrl } from "../../models/AccountPage";
import { breakdownOpenAttrs, type BreakdownLink, getCashBreakdownStyles, renderCashBreakdownDialog } from "./CashBreakdown";
import { cashFreshnessGroup, getCashFreshnessStyles } from "./CashFreshness";
import { getPendingSpendStyles, pendingSpendGroup } from "./PendingSpend";
import { cashBankGapGroup, getCashBankGapStyles } from "./CashBankGap";
import { getOverduePlanItemsStyles, overduePlanItemsGroup } from "./OverduePlanItems";
import { getCashNotesStyles, renderCashNotes } from "./CashNotes";

// Keeps a tile's height bounded; the rest open from the "+ N more" link (#2337).
export const CASH_TILE_ITEMS_SHOWN = 5;

const TILE_ICONS = {
  in: "M17 7 7 17M17 17H7V7",
  out: "M7 7h10v10M7 17 17 7",
  cash: "M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4",
} as const;

type ShownCells = ReadonlySet<CashStatusCell>;

type TileName = keyof typeof TILE_ICONS;

interface ToCome {
  label: string;
  total: string;
  cell: CashStatusCell;
  rows: CashPlanRow[];
  note?: string;
}

interface Tile {
  name: TileName;
  label: string;
  actual: string;
  actualCell: CashStatusCell;
  plan: string;
  planCell?: CashStatusCell;
  overPlan?: boolean;
  belowZero?: boolean;
  toCome: ToCome | null;
}

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${formatMoney(value === 0 ? 0 : value)}`;
}

// Every figure opens the rows that make it in the breakdown dialog (#1287).
function opener(cell: CashStatusCell, link: BreakdownLink, text: string, className: string, label: string): string {
  return `<button type="button" class="${className}" ${breakdownOpenAttrs(cell, link)} data-testid="${cell}-open" aria-label="${escapeHtml(`${label}: show what makes it`)}">${text}</button>`;
}

function tileIcon(name: TileName): string {
  return `<svg class="cash-tile-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${TILE_ICONS[name]}"/></svg>`;
}

function itemIcon(row: CashPlanRow): RowIconName {
  return row.kind === "card-payment" ? "loans" : categoryIconFor(row.detail ?? row.label);
}

// Dated items first, by day; a budget's unspent part has no day, so it follows.
function byDate(rows: CashPlanRow[]): CashPlanRow[] {
  return [...rows].sort((a, b) => {
    if (a.date === null || b.date === null) return Number(a.date === null) - Number(b.date === null);
    return a.date.localeCompare(b.date);
  });
}

// An inferred card payment says so in words and links its card's page (#1865, #2365, #2470).
function renderName(row: CashPlanRow, inferred: boolean, late: string): string {
  const named = inferred ? `${row.label} (inferred)${row.detail ? ` from ${row.detail}` : ""}` : row.label;
  const title = escapeHtml(late ? `${named} ${late}` : named);
  if (!inferred || !row.card) return `<span class="cash-tile-item-name" title="${title}">${escapeHtml(row.label)}</span>`;
  const link = htmxLink(accountPageUrl(row.card.id), "", escapeHtml(row.label));
  return `<span class="cash-tile-item-name" title="${title}" data-testid="inferred-card-payment-${row.card.id}">${link}<span class="sr-only"> (inferred)</span></span>`;
}

function renderItem(row: CashPlanRow): string {
  const date = row.date ? escapeHtml(formatShortDate(row.date)) : "";
  const late = row.kind === "card-payment" ? `was expected ${date}, not seen yet` : `was due ${date}, not matched yet`;
  const pastDue = Boolean(row.overdue && date);
  const overdue = pastDue ? ' data-overdue="true"' : "";
  const hidden = pastDue ? `<span class="sr-only">past due: </span>` : "";
  const inferred = row.kind === "card-payment" && !row.paid;
  const amount = `${inferred ? "~" : ""}${signed(row.amount)}`;
  return `<li class="cash-tile-item"${overdue} data-testid="cash-tile-item"><span class="cash-tile-item-icon">${renderRowIcon(itemIcon(row))}</span><span class="cash-tile-item-date">${hidden}${date}</span>${renderName(row, inferred, pastDue ? late : "")}<span class="cash-tile-item-amount cash-tile-money is-forecast">${amount}</span></li>`;
}

function renderMore(toCome: ToCome, link: BreakdownLink, tileLabel: string): string {
  const rest = toCome.rows.length - CASH_TILE_ITEMS_SHOWN;
  if (rest <= 0) return "";
  const label = escapeHtml(`${tileLabel}: ${rest} more still to come`);
  return `<button type="button" class="cash-tile-more" ${breakdownOpenAttrs(toCome.cell, link)} data-testid="${toCome.cell}-more" aria-label="${label}">+ ${rest} more</button>`;
}

function renderToCome(toCome: ToCome | null, link: BreakdownLink, tileLabel: string): string {
  if (!toCome) return "";
  const rows = byDate(toCome.rows);
  const items = rows.length ? `<ul class="cash-tile-items">${rows.slice(0, CASH_TILE_ITEMS_SHOWN).map(renderItem).join("")}</ul>` : "";
  return `
        <div class="cash-tile-to-come" data-cell="${toCome.cell}" data-testid="${toCome.cell === "projected-eom" ? "projected-cash-card" : `${toCome.cell}-card`}">
          <div class="cash-tile-come-head"><span>${toCome.label}</span>${opener(toCome.cell, link, toCome.total, "cash-tile-come-total cash-tile-money is-forecast", `${tileLabel}: ${toCome.label} ${toCome.total}`)}</div>
          ${items}
          ${renderMore(toCome, link, tileLabel)}
          ${toCome.note ? `<div class="cash-tile-come-note">${toCome.note}</div>` : ""}
        </div>`;
}

function renderTile(tile: Tile, link: BreakdownLink): string {
  const classes = ["cash-tile", `cash-tile-${tile.name}`, ...(tile.overPlan ? ["cash-tile-over"] : []), ...(tile.belowZero ? ["cash-tile-below"] : [])];
  return `
      <section class="${classes.join(" ")}" data-testid="cash-tile-${tile.name}" aria-label="${escapeHtml(tile.label)}">
        <div class="cash-tile-body"${tile.name === "cash" ? ' data-testid="current-cash-card"' : ""}>
          <div class="cash-tile-label"><span class="cash-tile-icon">${tileIcon(tile.name)}</span>${tile.label}</div>
          ${opener(tile.actualCell, link, tile.actual, "cash-tile-actual cash-tile-money", `${tile.label} ${tile.actual}`)}
          <div class="cash-tile-plan">${tile.planCell ? opener(tile.planCell, link, tile.plan, "cash-tile-plan-open", `${tile.label}, ${tile.plan}`) : tile.plan}</div>
          ${tile.overPlan ? `<div class="cash-tile-flag">Over plan</div>` : ""}
          ${tile.belowZero ? `<div class="cash-tile-flag">Below zero</div>` : ""}
        </div>
        ${renderToCome(tile.toCome, link, tile.label)}
      </section>`;
}

function endNote(totals: CashStatusTotals, link: BreakdownLink, tileLabel: string, shown: ShownCells): string | undefined {
  if (totals.projectedCash < 0) return "Below zero";
  if (totals.plannedCash === null || !shown.has("planned-eom")) return undefined;
  const gap = Math.round((totals.projectedCash - totals.plannedCash) * 100) / 100;
  const amount = formatMoney(totals.plannedCash);
  const plan = opener("planned-eom", link, amount, "cash-tile-plan-open cash-tile-money", `${tileLabel}: the plan of ${amount}`);
  if (gap === 0) return `On the plan of ${plan}`;
  return `${formatMoney(Math.abs(gap))} ${gap < 0 ? "under" : "over"} the plan of ${plan}`;
}

function cashTile(totals: CashStatusTotals, today: string, link: BreakdownLink, shown: ShownCells): Tile {
  const basis = totals.projection.basis;
  if (basis === "closed") {
    const plan = !shown.has("planned-eom") || totals.plannedCash === null ? "" : `of ${formatMoney(totals.plannedCash)} planned`;
    return {
      name: "cash",
      label: cashStatusCellTitle("current-cash", basis),
      actual: formatMoney(totals.currentCash),
      actualCell: "current-cash",
      plan,
      planCell: plan ? "planned-eom" : undefined,
      belowZero: totals.currentCash < 0,
      toCome: null,
    };
  }
  const label = cashStatusCellTitle("current-cash", basis);
  return {
    name: "cash",
    label,
    actual: formatMoney(totals.currentCash),
    actualCell: "current-cash",
    plan: `as of ${escapeHtml(formatShortDate(today))}`,
    belowZero: totals.currentCash < 0,
    toCome: { label: cashStatusCellTitle("projected-eom", basis), total: formatMoney(totals.projectedCash), cell: "projected-eom", rows: [], note: endNote(totals, link, label, shown) },
  };
}

function flowTiles(data: CashStatusData, totals: CashStatusTotals, shown: ShownCells): Tile[] {
  const basis = totals.projection.basis;
  const plan = data.rows?.plan;
  const toCome = (cell: CashStatusCell, total: number, rows: CashPlanRow[] | undefined): ToCome | null =>
    shown.has(cell) ? { label: "Still to come", total: signed(total), cell, rows: rows ?? [] } : null;
  return [
    {
      name: "in",
      label: cashStatusCellTitle("actual-revenue", basis),
      actual: signed(totals.actualRevenue),
      actualCell: "actual-revenue",
      plan: `of ${signed(totals.originalRevenue)} planned`,
      planCell: "original-revenue",
      toCome: toCome("remaining-revenue", totals.projection.incomeTotal, plan?.projectionIncome),
    },
    {
      name: "out",
      label: cashStatusCellTitle("actual-expense", basis),
      actual: signed(totals.actualExpense),
      actualCell: "actual-expense",
      plan: `of ${signed(totals.originalExpense)} planned`,
      planCell: "original-expense",
      overPlan: moneyOutPastPlan(totals),
      toCome: toCome("remaining-expense", totals.projection.expenseTotal, plan?.projectionExpense),
    },
  ];
}

function subtitle(data: CashStatusData, totals: CashStatusTotals, link: BreakdownLink, shown: ShownCells): string {
  const parts: string[] = [];
  if (totals.startingCash !== null && shown.has("starting-cash")) {
    const day = formatShortDate(`${data.currentMonth}-01`);
    const amount = formatMoney(totals.startingCash);
    const figure = opener("starting-cash", link, amount, "cash-tiles-link cash-tile-money", `${cashStatusCellTitle("starting-cash", totals.projection.basis)} ${amount}`);
    parts.push(data.projectedStart ? `Starts ${day} at ${figure}, projected` : `Started ${day} at ${figure}`);
  }
  if (totals.projection.basis === "remaining") parts.push("solid = so far");
  if (totals.projection.basis !== "closed") parts.push("dashed = still to come");
  return parts.join(" · ");
}


function alsoLine(data: CashStatusData, link: BreakdownLink, basis: ProjectionBasis): string {
  const balances = data.accountTypes
    .filter((type): type is "credit" | "investment" => type === "credit" || type === "investment")
    .flatMap((type) => {
      const balance = data.accountBalances[type];
      if (!balance || Math.round(balance.actual * 100) === 0) return [];
      const words = type === "investment" ? "investment" : balance.actual > 0 ? "cards in credit" : "cards owe";
      return [`${words} ${formatMoney(balance.actual)}`];
    });
  const howItAddsUp = opener("actual-net", link, "How it adds up", "cash-tiles-link", `${cashStatusCellTitle("actual-net", basis)}, against the plan`);
  return `<p class="cash-tiles-also" data-testid="cash-tiles-also">Also: ${[...balances, howItAddsUp].join(" · ")}</p>`;
}

const CASH_DEFINITION = "Money in and out count cash accounts: a card payment or a move to savings is money out.";

function definitionLine(): string {
  return `<p class="cash-tiles-definition" data-testid="cash-tiles-definition">${CASH_DEFINITION}</p>`;
}

function churnWarning(totals: CashStatusTotals): string {
  if (!totals.churnWarning) return "";
  return `<div class="alert alert-warning" data-testid="cash-churn-warning">Outflows exceed the cash on hand — payment timing within the month matters</div>`;
}

/** Days' Cash tab: Money in, Money out and Cash now, each with its plan and a dashed still-to-come area (#2337) */
export function generateCashTiles(data: CashStatusData & { today: string }): string {
  const totals = cashStatusTotals(data);
  const link = { month: data.currentMonth, accountTypes: data.accountTypes };
  const shown = shownCashStatusCells(data);
  const tiles = [...flowTiles(data, totals, shown), cashTile(totals, data.today, link, shown)];
  return `
    <div class="days-widget cash-tiles-section" data-testid="cash-status-section" data-controller="cash-status">
      <div class="cash-tiles-head">
        <h2 class="cash-tiles-title">Cash</h2>
        <span class="cash-tiles-sub" data-testid="cash-tiles-sub">${subtitle(data, totals, link, shown)}</span>
      </div>
      <div class="cash-tiles" data-testid="cash-tiles">${tiles.map((tile) => renderTile(tile, link)).join("")}
      </div>
      ${definitionLine()}
      ${alsoLine(data, link, totals.projection.basis)}
      ${renderCashNotes([cashFreshnessGroup(data, data.today), pendingSpendGroup(data), cashBankGapGroup(data), overduePlanItemsGroup(data)])}
      ${churnWarning(totals)}
      ${renderCashBreakdownDialog()}
    </div>`;
}

function planGapWords(gap: number): string {
  if (gap === 0) return "on plan";
  return `${formatMoney(Math.abs(gap))} ${gap < 0 ? "under" : "over"} plan`;
}

// The cash tile's plan line in words, for a tile that is a link and so holds no buttons.
function cashLinkPlan(totals: CashStatusTotals, tile: Tile): string {
  if (totals.projection.basis === "closed") return tile.plan;
  const end = `Month ends at ${formatMoney(totals.projectedCash)}`;
  if (totals.projectedCash < 0) return `${end}, below zero`;
  if (totals.plannedCash === null) return end;
  return `${end}, ${planGapWords(Math.round((totals.projectedCash - totals.plannedCash) * 100) / 100)}`;
}

function linkPlan(tile: Tile, totals: CashStatusTotals): string {
  if (tile.name === "cash") return cashLinkPlan(totals, tile);
  return tile.toCome ? `${tile.plan} · ${tile.toCome.total} to come` : tile.plan;
}

function renderLinkTile(tile: Tile, totals: CashStatusTotals, href: string): string {
  const classes = ["cash-tile", "cash-tile-link", `cash-tile-${tile.name}`, ...(tile.overPlan ? ["cash-tile-over"] : []), ...(tile.belowZero ? ["cash-tile-below"] : [])];
  const url = escapeHtml(href);
  return `
      <a class="${classes.join(" ")}" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="cash-tile-${tile.name}">
        <span class="cash-tile-body">
          <span class="cash-tile-label"><span class="cash-tile-icon">${tileIcon(tile.name)}</span>${tile.label}</span>
          <span class="cash-tile-actual cash-tile-money">${tile.actual}</span>
          <span class="cash-tile-plan">${linkPlan(tile, totals)}</span>
          ${tile.overPlan ? `<span class="cash-tile-flag">Over plan</span>` : ""}
          ${tile.belowZero ? `<span class="cash-tile-flag">Below zero</span>` : ""}
          <span class="sr-only">, open Check-in › Cash</span>
        </span>
      </a>`;
}

/** Days' three Cash tiles as links into Days › Cash, without their Still to come lists (Home, #2381) */
export function generateCashTileLinks(data: CashStatusData & { today: string }, href: string): string {
  const totals = cashStatusTotals(data);
  const link = { month: data.currentMonth, accountTypes: data.accountTypes };
  const shown = shownCashStatusCells(data);
  const tiles = [...flowTiles(data, totals, shown), cashTile(totals, data.today, link, shown)];
  return `<div class="cash-tiles" data-testid="cash-tiles">${tiles.map((tile) => renderLinkTile(tile, totals, href)).join("")}
      </div>
      ${definitionLine()}`;
}

/** CSS for the Cash tiles, the notes under them and the breakdown dialog */
export function getCashTilesStyles(): string {
  return `${getOverduePlanItemsStyles()}${getCashFreshnessStyles()}${getPendingSpendStyles()}${getCashBankGapStyles()}${getCashNotesStyles()}${getCashBreakdownStyles()}
    .cash-tiles-section { display: flex; flex-direction: column; gap: 16px; background: var(--surface); box-shadow: var(--card-shadow); }
    .cash-tiles-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; }
    .cash-tiles-title { margin: 0; font-size: 1.25rem; color: var(--text); }
    .cash-tiles-sub { font-size: 0.8125rem; color: var(--text-muted); }
    .cash-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .cash-tile { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    .cash-tile-cash { background: var(--accent-tint); }
    .cash-tile-body { display: flex; flex-direction: column; gap: 6px; padding: 16px; }
    .cash-tile-label { display: flex; align-items: center; gap: 8px; font-size: 0.8125rem; font-weight: 600; color: var(--text-muted); }
    .cash-tile-icon { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 8px; background: var(--surface-sunken); color: var(--text-muted); }
    .cash-tile-in .cash-tile-icon { background: var(--good-tint); color: var(--good); }
    .cash-tile-cash .cash-tile-icon { background: var(--surface); color: var(--accent-hover); }
    .cash-tile-svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .cash-tile-money { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .cash-tile-actual { align-self: flex-start; padding: 0; border: 0; background: none; font: inherit; font-size: 1.5rem; font-weight: 750; color: var(--text); text-align: left; cursor: pointer; border-radius: 4px; }
    .cash-tile-plan { font-size: 0.8125rem; color: var(--text-muted); font-variant-numeric: tabular-nums; }
    .cash-tile-over { border-color: var(--danger-border); }
    .cash-tile-over .cash-tile-body { background: var(--danger-tint); }
    .cash-tile-below { border-color: var(--danger-border); background: var(--danger-tint); }
    .cash-tile-over .cash-tile-actual, .cash-tile-below .cash-tile-actual, .cash-tile-flag { color: var(--danger); }
    .cash-tile-item[data-overdue] .cash-tile-item-date { color: var(--attention); font-weight: 700; }
    .cash-tile-item[data-overdue] .cash-tile-item-date::after { content: "!"; margin-left: 2px; }
    .cash-tile-flag { font-size: 0.8125rem; font-weight: 700; }
    .cash-tile-link { color: inherit; text-decoration: none; }
    .cash-tile-link:not(.cash-tile-cash) { background: var(--surface); }
    .cash-tile-link:hover { border-color: var(--accent-hover); }
    .cash-tile-link:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: 2px; }
    .cash-tile-link .cash-tile-actual { cursor: inherit; }
    .cash-tile-link:hover .cash-tile-actual { text-decoration: none; }
    .cash-tile-to-come { display: flex; flex-direction: column; gap: 4px; margin-top: auto; padding: 10px 16px 12px; border-top: 2px dashed var(--border-strong); background: var(--page-bg); }
    .cash-tile-come-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 0.75rem; font-weight: 700; color: var(--text-muted); }
    .cash-tile-come-total, .cash-tile-plan-open { padding: 0; border: 0; background: none; font: inherit; cursor: pointer; border-radius: 4px; }
    .cash-tile-come-total { color: var(--text); }
    .cash-tile-plan-open { color: inherit; text-align: left; }
    .cash-tile-come-total:hover, .cash-tile-plan-open:hover, .cash-tile-actual:hover { text-decoration: underline; }
    .cash-tile-to-come .is-forecast { font-style: italic; }
    .cash-tile-items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .cash-tile-item { display: grid; grid-template-columns: 22px 52px minmax(0, 1fr) auto; gap: 8px; align-items: center; font-size: 0.8125rem; color: var(--text-muted); }
    .cash-tile-item-icon { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: var(--surface-sunken); color: var(--text-muted); }
    .cash-tile-in .cash-tile-item-icon { background: var(--good-tint); color: var(--good); }
    .cash-tile-item-icon svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .cash-tile-item-name a { color: inherit; text-decoration: underline; }
    .cash-tile-item-name { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cash-tile-more, .cash-tiles-link { align-self: flex-start; padding: 0; border: 0; background: none; font: inherit; font-size: 0.8125rem; font-weight: 600; color: var(--accent-hover); cursor: pointer; }
    .cash-tile-more:hover, .cash-tiles-link:hover { text-decoration: underline; }
    .cash-tile-come-note { font-size: 0.8125rem; color: var(--text-muted); }
    .cash-tiles-definition { margin: 0; font-size: 0.8125rem; color: var(--text-muted); }
    .cash-tiles-also { margin: 0; font-size: 0.8125rem; color: var(--text-muted); font-variant-numeric: tabular-nums; }
    @media (max-width: 860px) {
      .cash-tiles { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 768px) {
      .cash-tile-more, .cash-tiles-also .cash-tiles-link, .cash-tile-actual { min-height: 44px; }
      .cash-tile-plan-open, .cash-tile-come-total, .cash-tiles-sub .cash-tiles-link { padding-block: 13px; margin-block: -13px; }
      .cash-tile-body { gap: 16px; }
      .cash-tile-link .cash-tile-body { gap: 4px; padding: 12px 16px; }
      .cash-tile-link .cash-tile-actual { min-height: 0; }
    }
  `;
}
