/** CategoryViewSection - the single Categories section (docs/CATEGORY_VIEW_SPEC.md) */

import {
  CategoryForecast,
  CategoryItemStatus,
  CategoryReconciliation,
  CategoryTransaction,
  CategoryBudget,
  CrossMonthMatch,
  isActiveBudget,
  ownBudgetName,
  wordList,
} from "../../../models/Reconciliation";
import { planItemLabel } from "../../../models/Forecast";
import { CROSS_MONTH_ICON, renderCrossMonthNote } from "../components/CrossMonthNote";
import { escapeHtml, formatDate, formatMoney, plural } from "../../BaseView";
import { formatMonthDisplay, getCurrentDate } from "../../../utils/dateUtils";
import { Pace, paceOf } from "../../../utils/pace";
import { generateCategoryNotesEditor } from "../shared/CategoryNotesEditor";
import { generateForecastContextInfo } from "../shared/ForecastContextInfo";
import { generateMarkAsTransferButton } from "../shared/TransferControls";
import { formatBudgetAmount } from "../shared/CategoryBudgetLabel";
import {
  generateCreateForecastButton,
  generateMissedForecastMatchControls,
  generateTransactionMatchControls,
  occurrenceAttribute,
} from "../shared/ManualMatchControls";

const COLUMN_COUNT = 6;

const GROUPS: { status: CategoryItemStatus; label: string }[] = [
  { status: "open", label: "Open" },
  { status: "matched", label: "Matched" },
  { status: "covered", label: "In budget" },
  { status: "reviewed", label: "Reviewed" },
];

interface Deposits {
  planned: number;
  arrived: number;
  notYetDue: number;
  overdue: number;
}

interface Totals {
  spent: number;
  plan: number;
  charges: number;
  open: number;
  openCharges: number;
  deposits?: Deposits;
}

interface ItemLine {
  key: string;
  status: CategoryItemStatus;
  amount: number;
  html: string;
}

/** Which way money moves in a group: spending (the default) or income on Days (#1354). */
interface Flow {
  sign: 1 | -1;
  above: string;
  below: string;
  flagsAbove: boolean;
  verb: string;
  column: string;
  count: [string, string];
  budgets: boolean;
  table: {
    attributes: string;
    caption: string;
    countHeading: string;
    totalLabel: string;
    totalTestId: string;
  };
}

const SPENDING: Flow = {
  sign: -1,
  above: "over",
  below: "under",
  flagsAbove: true,
  verb: "Went out",
  column: "Went out",
  count: ["charge", "charges"],
  budgets: true,
  table: {
    attributes: 'class="data-table category-view-table"',
    caption: "",
    countHeading: "Charges",
    totalLabel: "Total",
    totalTestId: "category-total",
  },
};

// Income is not a budget: less than planned is a shortfall, and no difference takes the danger colour.
const INCOME: Flow = {
  sign: 1,
  above: "extra",
  below: "short",
  flagsAbove: false,
  verb: "Arrived",
  column: "Arrived",
  count: ["deposit", "deposits"],
  budgets: false,
  table: {
    attributes: 'class="data-table category-view-table category-income-table" data-testid="category-income"',
    caption: '<caption class="category-group-caption">Income</caption>',
    countHeading: "Deposits",
    totalLabel: "Total income",
    totalTestId: "category-income-total",
  },
};

/** Both flows show as positive amounts; 0 + x avoids "-$0.00". */
function shown(flow: Flow, amount: number): number {
  return 0 + flow.sign * amount;
}

function addDeposits(a: Deposits, b: Deposits): Deposits {
  return { planned: a.planned + b.planned, arrived: a.arrived + b.arrived, notYetDue: a.notYetDue + b.notYetDue, overdue: a.overdue + b.overdue };
}

function depositsOf(cat: CategoryReconciliation): Deposits {
  const own = (cat.forecasts ?? []).filter((f) => f.status === "open" || f.status === "matched");
  const ownDeposits = {
    planned: own.length,
    arrived: own.filter((f) => f.status === "matched").length,
    notYetDue: own.filter((f) => f.status === "open" && f.not_yet_due).length,
    overdue: own.filter((f) => f.status === "open" && !f.not_yet_due).length,
  };
  return (cat.children ?? []).map(depositsOf).reduce(addDeposits, ownDeposits);
}

function totalsOf(cat: CategoryReconciliation, flow: Flow): Totals {
  return {
    deposits: flow.budgets ? undefined : depositsOf(cat),
    spent: shown(flow, cat.actual_total),
    plan: shown(flow, cat.forecasted_total),
    charges: cat.transaction_count,
    open: cat.open_count,
    openCharges: cat.open_charge_count,
  };
}

function rowKey(cat: CategoryReconciliation): string {
  return cat.category_id !== undefined
    ? String(cat.category_id)
    : `name-${cat.category}`;
}

function sortBySpent(categories: CategoryReconciliation[]): CategoryReconciliation[] {
  return [...categories].sort(
    (a, b) =>
      Math.abs(b.actual_total) - Math.abs(a.actual_total) ||
      a.category.localeCompare(b.category),
  );
}

function roundsToZero(amount: number): boolean {
  return Math.round(amount * 100) === 0;
}

/** Below plan only because every unmatched deposit is still to come: not a shortfall yet (#2314). */
function stillArriving(deposits: Deposits | undefined): deposits is Deposits {
  return deposits !== undefined && deposits.notYetDue > 0 && deposits.overdue === 0;
}

function arrivedWords({ planned, arrived }: Deposits): string {
  return `${arrived} of ${planned} ${planned === 1 ? "deposit" : "deposits"} arrived`;
}

function difference({ spent, plan, deposits }: Totals, flow: Flow, closed = false): { text: string; over: boolean } {
  if (roundsToZero(plan)) return { text: "no plan", over: false };
  const prefix = closed ? "Closed " : "";
  const diff = spent - plan;
  if (roundsToZero(diff)) return { text: `${prefix}on plan`, over: false };
  if (diff < 0 && stillArriving(deposits)) return { text: arrivedWords(deposits), over: false };
  const word = diff > 0 ? flow.above : flow.below;
  return { text: `${prefix}${formatMoney(Math.abs(diff))} ${word}`, over: flow.flagsAbove && diff > 0 };
}

function percent(part: number, whole: number): number {
  return Math.max(0, Math.min(100, (part / whole) * 100));
}

/** Thin meter: fill = spent, tick = plan, on a scale of whichever is larger. */
function meter({ spent, plan }: Totals, flow: Flow, pace: Pace | null): string {
  if (plan <= 0 || roundsToZero(plan)) return "";
  const scale = Math.max(spent, plan);
  const ofPlan = Math.round((spent / plan) * 100);
  const label = pace ? paceLabel(pace) : `${flow.verb} ${ofPlan}% of plan`;
  const todayTick = pace
    ? `<span class="category-meter-today" data-testid="category-pace-tick" style="left: ${percent((plan * pace.elapsedPercent) / 100, scale).toFixed(1)}%"></span>`
    : "";
  return `<span class="category-meter" role="img" aria-label="${label}" title="${label}">
      <span class="category-meter-fill" style="width: ${percent(spent, scale).toFixed(1)}%"></span>
      <span class="category-meter-tick" style="left: ${percent(plan, scale).toFixed(1)}%"></span>
      ${todayTick}
    </span>`;
}

/** Pace only reads for the month in progress, against an active budget. */
function paceFor(cat: CategoryReconciliation, totals: Totals, month: string, today: string, flow: Flow): Pace | null {
  if (!flow.budgets || !cat.budget || !isActiveBudget(cat.budget) || today.slice(0, 7) !== month) return null;
  const [year, monthNumber, day] = today.split("-").map(Number);
  return paceOf(totals.plan, totals.spent, day, new Date(year, monthNumber, 0).getDate());
}

/** A past month's active budget is settled: its final variance replaces pace. */
function isClosedBudget(cat: CategoryReconciliation, month: string, today: string, flow: Flow): boolean {
  return flow.budgets && !!cat.budget && isActiveBudget(cat.budget) && month < today.slice(0, 7);
}

function paceWords({ state, amount }: Pace): string {
  if (state === "on") return "on pace";
  return `${formatMoney(Math.round(amount)).replace(/\.00$/, "")} ${state === "ahead" ? "ahead of" : "under"} pace`;
}

function paceLabel(pace: Pace): string {
  return `${pace.spentPercent}% of plan went out, ${pace.elapsedPercent}% through the month, ${paceWords(pace)}`;
}

function paceCell(pace: Pace | null): string {
  if (!pace) return "";
  return `<span class="category-pace-text" data-testid="category-pace">${pace.spentPercent}% went out · ${pace.elapsedPercent}% through month</span>
        <span class="category-pace-words" data-testid="category-pace-words">${paceWords(pace)}</span>`;
}

/** Names each kind of open item, so the count never exceeds the things it names; the summary already names charges. */
function openWords(totals: Totals, chargesNamed: boolean): string {
  const planItems = totals.open - totals.openCharges;
  const parts = [
    totals.openCharges > 0
      ? chargesNamed || planItems === 0
        ? `${totals.openCharges} open`
        : plural(totals.openCharges, "charge", "charges")
      : "",
    planItems > 0 ? plural(planItems, "plan item", "plan items") : "",
  ].filter(Boolean);
  const text = parts.join(" · ");
  return planItems > 0 ? `${text} open` : text;
}

function statusCell(totals: Totals): string {
  return totals.open > 0
    ? `<span class="badge badge-warning category-open-badge">${openWords(totals, false)}</span>`
    : `<span class="category-done">✓ Reviewed</span>`;
}

/** The open count as text; no open items reads as done, like the status cell. */
function openText(totals: Totals): string {
  return totals.open > 0 ? openWords(totals, true) : "✓ Reviewed";
}

function planText(plan: number): string {
  return roundsToZero(plan) ? "—" : formatMoney(plan);
}

/** Phone-width second line: "of $600 plan · $42 over · 12 charges · 3 open · budget". */
function rowSummary(
  totals: Totals,
  flow: Flow,
  openText: string,
  tail = "",
  pace: Pace | null = null,
  closed = false,
): string {
  const diff = difference(totals, flow, closed);
  const planPart = roundsToZero(totals.plan)
    ? "no plan"
    : `of ${formatMoney(totals.plan)} plan · ${diff.text}${pace ? ` · ${paceWords(pace)}` : ""}`;
  const tailPart = tail ? ` · ${tail}` : "";
  return `${planPart} · ${plural(totals.charges, ...flow.count)} · ${openText}${tailPart}`;
}

function totalsCells(
  totals: Totals,
  flow: Flow,
  statusHtml: string,
  planHtml = planText(totals.plan),
  pace: Pace | null = null,
  closed = false,
): string {
  const diff = difference(totals, flow, closed);
  return `
      <td class="amount" data-testid="category-spent">${formatMoney(totals.spent)}</td>
      <td class="amount category-plan" data-testid="category-plan">${planHtml}</td>
      <td class="category-difference${diff.over ? " is-over" : ""}" data-testid="category-difference">
        <span class="category-difference-text">${diff.text}</span>
        ${paceCell(pace)}
        ${meter(totals, flow, pace)}
      </td>
      <td class="amount" data-testid="category-charges">${totals.charges}</td>
      <td class="category-status" data-testid="category-open">${statusHtml}</td>`;
}

/** Spending with no plan of any kind, in a category a budget can be set for. */
function canSetPlan(cat: CategoryReconciliation, totals: Totals, flow: Flow): boolean {
  return (
    flow.budgets &&
    cat.category_id !== undefined &&
    roundsToZero(totals.plan) &&
    totals.spent > 0 &&
    !roundsToZero(totals.spent)
  );
}

interface BudgetAction {
  name: string;
  testId?: string;
  label: string;
  title: string;
}

// public/category-view-controller.js opens the budget modal from data-action.
function budgetAction(cat: CategoryReconciliation, action: BudgetAction): string {
  const forecastId = cat.budget ? ` data-forecast-id="${cat.budget.forecast_id}"` : "";
  const testId = action.testId ? ` data-testid="${action.testId}"` : "";
  return `<button type="button" class="btn btn-secondary category-item-btn category-budget-action"${testId}
         data-action="${action.name}" data-category="${escapeHtml(cat.category)}"
         data-category-id="${cat.category_id}"${forecastId}
         title="${escapeHtml(action.title)}">${escapeHtml(action.label)}</button>`;
}

function setPlanButton(cat: CategoryReconciliation, testId?: string): string {
  return budgetAction(cat, {
    name: "set-category-budget",
    testId,
    label: "Set plan",
    title: `Set a budget for ${cat.category}`,
  });
}

function planCell(cat: CategoryReconciliation, totals: Totals, flow: Flow): string {
  if (flow.budgets && cat.budget && isActiveBudget(cat.budget)) {
    const label = escapeHtml(`Category budget: ${nestedNamePrefix(cat)}${formatBudgetAmount(cat.budget)}`);
    return `<span class="category-budget-marker" data-testid="category-budget-marker" role="img"
          aria-label="${label}" title="${label}">◆</span> ${planText(totals.plan)}`;
  }
  return canSetPlan(cat, totals, flow) ? setPlanButton(cat, "category-set-plan") : planText(totals.plan);
}

function summaryTail(cat: CategoryReconciliation, totals: Totals, flow: Flow): string {
  if (flow.budgets && cat.budget && isActiveBudget(cat.budget)) return "budget";
  return canSetPlan(cat, totals, flow) ? setPlanButton(cat) : "";
}

// Beside subcategory budgets the parent's own one is "Food, other" (#2556).
function nestedNamePrefix(cat: CategoryReconciliation): string {
  const held = cat.budget?.held_elsewhere;
  return held?.length ? `${ownBudgetName(cat.category, held)} ` : "";
}

function heldElsewhereWords(held: string[]): string {
  return held.length === 1 ? `${held[0]} has its own budget` : `${wordList(held)} have their own budgets`;
}

function budgetSummary(category: string, budget: CategoryBudget): string {
  const held = budget.held_elsewhere ?? [];
  const name = escapeHtml(held.length > 0 ? ownBudgetName(category, held) : "Budget");
  if (budget.cancelled) {
    return `<span class="category-budget-summary is-paused">${name}: cancelled</span>`;
  }
  if (budget.delayed_to) {
    const to = formatMonthDisplay(budget.delayed_to, "long");
    return `<span class="category-budget-summary is-paused">${name}: ${formatBudgetAmount(budget)} · delayed to ${to}</span>`;
  }
  const holds = held.length > 0 ? ` · ${escapeHtml(heldElsewhereWords(held))}` : "";
  return `<span class="category-budget-summary category-plan">${name}: ${formatBudgetAmount(budget)}${holds}</span>`;
}

/** Delay and cancel are undone where they were set, so a paused budget offers Edit only. */
function budgetActions(cat: CategoryReconciliation): string {
  if (!cat.budget) {
    return budgetAction(cat, {
      name: "set-category-budget",
      testId: "category-set-budget",
      label: `+ Set a budget for ${cat.category}`,
      title: `Set a budget for ${cat.category}`,
    });
  }
  const name = ownBudgetName(cat.category, cat.budget.held_elsewhere);
  const edit = budgetAction(cat, {
    name: "edit-category-budget",
    testId: "category-budget-edit",
    label: "Edit",
    title: `Edit the ${name} budget`,
  });
  if (!isActiveBudget(cat.budget)) return edit;
  return (
    edit +
    budgetAction(cat, {
      name: "remove-category-budget",
      testId: "category-budget-remove",
      label: "Remove",
      title: `Remove the ${name} budget`,
    })
  );
}

function budgetLine(cat: CategoryReconciliation): string {
  const summary = cat.budget ? budgetSummary(cat.category, cat.budget) : "";
  const item = cat.budget ? ` data-item="b${cat.budget.forecast_id}"` : "";
  return `<div class="category-budget-line" data-testid="category-budget-line"${item}>${summary}<span class="category-budget-actions">${budgetActions(cat)}</span></div>`;
}

function transactionLine(t: CategoryTransaction, month: string, flow: Flow): ItemLine {
  const source = {
    transaction_id: t.transaction_id,
    category: t.category,
    amount: t.amount,
    description: t.description,
    date: t.date,
    account_type: t.account_type,
  };
  let chip = "";
  let plan = "";
  let actions = "";
  switch (t.status) {
    case "open":
      chip = "No plan";
      actions =
        generateTransactionMatchControls(
          t.transaction_id,
          month,
          source,
          true,
          t.amount,
          t.description,
        ) +
        generateMarkAsTransferButton(t.transaction_id, t.account) +
        markReviewedButton("transaction", t.transaction_id);
      break;
    case "matched":
      chip = t.match_type === "suggested" ? "Auto-matched" : "Matched";
      if (t.matched_forecast_month) chip = `${CROSS_MONTH_ICON} ${chip} to ${formatMonthDisplay(t.matched_forecast_month)} plan`;
      plan =
        t.forecasted_amount !== undefined
          ? `plan ${formatMoney(shown(flow, t.forecasted_amount))}`
          : "";
      actions =
        unmatchButton(t.match_id) +
        generateCreateForecastButton(source, true, "create-forecast-from-match");
      break;
    case "covered":
      chip = "In budget";
      actions = generateCreateForecastButton(source, true);
      break;
    case "reviewed":
      chip = "Reviewed";
      break;
  }
  return {
    key: `t${t.transaction_id}`,
    status: t.status,
    amount: t.amount,
    html: itemHtml({
      key: `t${t.transaction_id}`,
      status: t.status,
      date: formatDate(t.date),
      description: t.description,
      amount: shown(flow, t.amount),
      chip,
      plan,
      actions,
    }),
  };
}

function paidInAnotherMonth(f: CategoryForecast, month: string): boolean {
  return f.status === "matched" && !!f.transaction_date && !f.transaction_date.startsWith(month);
}

function forecastLine(f: CategoryForecast, month: string, flow: Flow): ItemLine {
  const description =
    planItemLabel(f) + (f.delayed_from ? ` (delayed from ${formatMonthDisplay(f.delayed_from)})` : "");
  const matched = f.status === "matched";
  const amount = matched && f.actual_amount !== undefined ? f.actual_amount : f.forecasted_amount;
  const actions =
    f.status === "open"
      ? generateMissedForecastMatchControls(
          f.forecast_id,
          month,
          f.forecasted_amount,
          f.notes,
          f.delayed_from,
        ) + markReviewedButton("forecast", f.forecast_id, f.delayed_from)
      : matched
        ? unmatchButton(f.match_id)
        : "";
  const chip = paidInAnotherMonth(f, month)
    ? `${CROSS_MONTH_ICON} Paid by a ${formatDate(f.transaction_date!)} transaction`
    : { open: "Missed", matched: "Matched", covered: "", reviewed: "Reviewed" }[f.status];
  const key = `f${f.forecast_id}${f.delayed_from ? `-${f.delayed_from}` : ""}`;
  return {
    key,
    status: f.status,
    amount,
    html: itemHtml({
      key,
      status: f.status,
      date: matched && f.transaction_date ? formatDate(f.transaction_date) : "planned",
      description: matched ? f.transaction_description || description : description,
      amount: shown(flow, amount),
      chip,
      plan: matched ? `plan ${formatMoney(shown(flow, f.forecasted_amount))}` : "",
      actions,
      forecast: !matched,
      descExtra: f.status === "open" ? forecastCategoryButton(f, month) : "",
    }),
  };
}

function itemHtml(item: {
  key: string;
  status: CategoryItemStatus;
  date: string;
  description: string;
  amount: number;
  chip: string;
  plan: string;
  actions: string;
  forecast?: boolean;
  descExtra?: string;
}): string {
  return `
      <li class="category-item" data-testid="category-item" data-status="${item.status}" data-item="${item.key}">
        <span class="category-item-date">${escapeHtml(item.date)}</span>
        <span class="category-item-desc">${escapeHtml(item.description)}${item.descExtra ?? ""}</span>
        <span class="category-item-amount amount${item.forecast ? " category-plan" : ""}">${formatMoney(item.amount)}</span>
        <span class="category-item-chip">
          <span class="category-chip category-chip-${item.status}">${item.chip}</span>
          ${item.plan ? `<span class="category-plan">${item.plan}</span>` : ""}
        </span>
        <span class="category-item-actions">${item.actions}</span>
      </li>`;
}

/** public/reconciliation-controller.js opens the picker; delayed-in and one-time lines have no single month to choose */
function forecastCategoryButton(f: CategoryForecast, month: string): string {
  const recurring = f.frequency !== "once" && !f.delayed_from;
  const name = escapeHtml(`Change category of ${planItemLabel(f)}`);
  return ` <button type="button" class="forecast-category-button" data-action="edit-forecast-category"
          data-testid="forecast-category-button" data-forecast-id="${f.forecast_id}"
          data-category="${escapeHtml(f.category)}" data-month="${escapeHtml(month)}"
          data-recurring="${recurring}" title="${name}" aria-label="${name}">✏️</button>`;
}

function markReviewedButton(kind: "transaction" | "forecast", id: number, delayedFrom?: string): string {
  return `<button type="button" class="btn btn-secondary category-item-btn"
          data-action="category-mark-reviewed" data-${kind}-id="${id}"${occurrenceAttribute(delayedFrom)}
          title="Mark reviewed" aria-label="Mark reviewed">✓</button>`;
}

function unmatchButton(matchId: number | undefined): string {
  if (matchId === undefined) return "";
  return `<button type="button" class="btn btn-secondary category-item-btn" data-action="remove-match" data-match-id="${matchId}"
          title="Unmatch" aria-label="Unmatch">✗</button>`;
}

/** Matched pairs list once, under the transaction, unless the forecast's transaction is in another category. */
function ownItems(cat: CategoryReconciliation, month: string, flow: Flow): ItemLine[] {
  const transactions = cat.transactions ?? [];
  const ownTransactionIds = new Set(transactions.map((t) => t.transaction_id));
  const forecasts = (cat.forecasts ?? []).filter(
    (f) =>
      f.status !== "covered" &&
      !(f.status === "matched" && f.transaction_id !== undefined && ownTransactionIds.has(f.transaction_id)),
  );
  return [
    ...transactions.map((t) => transactionLine(t, month, flow)),
    ...forecasts.map((f) => forecastLine(f, month, flow)),
  ];
}

function itemGroups(items: ItemLine[]): string {
  return GROUPS.map(({ status, label }) => {
    const lines = items
      .filter((item) => item.status === status)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    if (lines.length === 0) return "";
    return `
      <h4 class="category-item-group">${label} · ${lines.length}</h4>
      <ul class="category-items">${lines.map((l) => l.html).join("")}</ul>`;
  }).join("");
}

function renderCategory(
  cat: CategoryReconciliation,
  flow: Flow,
  month: string,
  today: string,
  depth: number,
  parentKey?: string,
): string {
  const key = escapeHtml(rowKey(cat));
  const items = ownItems(cat, month, flow);
  const children = sortBySpent(cat.children ?? []);
  const hasBudgetLine = flow.budgets && cat.budget !== undefined && cat.category_id !== undefined;
  const expandable = items.length > 0 || children.length > 0 || hasBudgetLine;
  const totals = totalsOf(cat, flow);
  const pace = paceFor(cat, totals, month, today, flow);
  const closed = isClosedBudget(cat, month, today, flow);
  const name = escapeHtml(cat.category);
  const parentAttr = parentKey ? ` data-parent-id="${parentKey}" hidden` : "";
  const ownParentAttr = ` data-parent-id="${key}" hidden`;

  const nameCell = expandable
    ? `<button type="button" class="category-toggle" data-testid="category-toggle"
              data-action="toggle-category" aria-expanded="false">
         <span class="category-toggle-icon" aria-hidden="true">▶</span><span class="category-name">${name}</span>
       </button>`
    : `<span class="category-toggle-spacer" aria-hidden="true"></span><span class="category-name">${name}</span>`;

  const openLabel = openText(totals);
  let html = `
    <tr class="category-row" data-testid="category-row" data-category-id="${key}"${parentAttr}>
      <td class="category-cell" style="--depth: ${depth}">
        <div class="category-cell-name">${nameCell}</div>
        <div class="category-row-summary">${rowSummary(totals, flow, openLabel, summaryTail(cat, totals, flow), pace, closed)}</div>
      </td>
      ${totalsCells(totals, flow, statusCell(totals), planCell(cat, totals, flow), pace, closed)}
    </tr>`;

  // "Other Categories" groups names outside the tree; it has no notes or budget of its own.
  if (expandable && cat.category_id !== undefined) {
    const notesId = `cv-${cat.category_id}`;
    if (flow.budgets) {
      html += `
    <tr class="category-budget-row"${ownParentAttr}>
      <td colspan="${COLUMN_COUNT}" style="--depth: ${depth + 1}">${budgetLine(cat)}</td>
    </tr>`;
    }
    html += `
    <tr class="category-notes-row"${ownParentAttr}>
      <td colspan="${COLUMN_COUNT}" style="--depth: ${depth + 1}">
        ${generateCategoryNotesEditor(notesId, cat.category, cat.notes || "", month, generateForecastContextInfo(cat, month))}
      </td>
    </tr>`;
  }

  html += children.map((child) => renderCategory(child, flow, month, today, depth + 1, key)).join("");

  if (items.length > 0) {
    html += `
    <tr class="category-detail-row" data-testid="category-detail" data-category-id="${key}"${ownParentAttr}>
      <td colspan="${COLUMN_COUNT}" style="--depth: ${depth + 1}">${itemGroups(items)}</td>
    </tr>`;
  }
  return html;
}

function sumTotals(categories: CategoryReconciliation[], flow: Flow): Totals {
  return categories.map((cat) => totalsOf(cat, flow)).reduce(
    (sum, t) => ({
      spent: sum.spent + t.spent,
      plan: sum.plan + t.plan,
      charges: sum.charges + t.charges,
      open: sum.open + t.open,
      openCharges: sum.openCharges + t.openCharges,
      deposits: sum.deposits && t.deposits ? addDeposits(sum.deposits, t.deposits) : (sum.deposits ?? t.deposits),
    }),
    { spent: 0, plan: 0, charges: 0, open: 0, openCharges: 0 },
  );
}

function categoryTable(categories: CategoryReconciliation[], flow: Flow, month: string, today: string): string {
  const copy = flow.table;
  const rows = sortBySpent(categories);
  const total = sumTotals(rows, flow);
  return `
      <table ${copy.attributes}>${copy.caption}
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" class="amount">${flow.column}</th>
            <th scope="col" class="amount">Plan</th>
            <th scope="col">Difference</th>
            <th scope="col" class="amount">${copy.countHeading}</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        ${rows
          .map(
            (cat) => `
        <tbody class="category-group" data-category-id="${escapeHtml(rowKey(cat))}" data-category-name="${escapeHtml(cat.category)}">
          ${renderCategory(cat, flow, month, today, 0)}
        </tbody>`,
          )
          .join("")}
        <tfoot>
          <tr class="category-total-row" data-testid="${copy.totalTestId}">
            <th scope="row" class="category-cell">
              <div class="category-cell-name">${copy.totalLabel}</div>
              <div class="category-row-summary">${rowSummary(total, flow, openText(total))}</div>
            </th>
            ${totalsCells(total, flow, statusCell(total))}
          </tr>
        </tfoot>
      </table>`;
}

function emptyState(month: string): string {
  return `
    <div class="category-empty" data-testid="category-empty">
      <p>No spending or plans for ${formatMonthDisplay(month, "long")} yet. Import transactions to see categories.</p>
      <a class="btn btn-primary" href="/api/bank-import" hx-get="/api/bank-import" hx-target="#main" hx-push-url="true">
        Import
      </a>
    </div>`;
}

function subtitleSubject(spending: boolean, income: boolean): string {
  if (spending && income) return "Spending and income";
  return income ? "Income" : "Spent";
}

// Open income sits outside the spending Total, so the header says it is there (#1419).
function openIncomeNote(income: CategoryReconciliation[]): string {
  const open = income.reduce((sum, cat) => sum + cat.open_count - cat.open_charge_count, 0);
  if (open === 0) return "";
  return `<p class="section-subtitle"><a href="#category-income-group" data-testid="category-income-open">${open} income open</a></p>`;
}

/** The Categories section; also the HTMX re-render response of GET /api/category-view/:month. Days passes income (#1354). */
export function generateCategoryViewSection(
  categories: CategoryReconciliation[],
  month: string,
  accountTypes: string[],
  {
    today = getCurrentDate(),
    income = [],
    crossMonth,
  }: { today?: string; income?: CategoryReconciliation[]; crossMonth?: CrossMonthMatch[] } = {},
): string {
  const query = accountTypes.map((t) => `accountTypes=${encodeURIComponent(t)}`).join("&");
  const refreshUrl = `/api/category-view/${month}${query ? `?${query}` : ""}`;
  const spending =
    categories.length > 0
      ? categoryTable(categories, SPENDING, month, today) + renderCrossMonthNote(crossMonth, "expenses")
      : "";
  const incomeGroup =
    income.length > 0
      ? `<div id="category-income-group">${categoryTable(income, INCOME, month, today)}${renderCrossMonthNote(crossMonth, "income")}</div>`
      : "";
  const body = spending || incomeGroup ? spending + incomeGroup : emptyState(month);

  return `
    <section class="section category-view" id="category-view-section" data-testid="category-view"
             data-month="${escapeHtml(month)}" data-refresh-url="${escapeHtml(refreshUrl)}">
      <div class="section-header">
        <div>
          <h2 class="section-title">Categories</h2>
          <p class="section-subtitle">${subtitleSubject(spending !== "", incomeGroup !== "")} against plan this month. Expand a row to see its items.</p>
          ${openIncomeNote(income)}
        </div>
      </div>
      ${body}
    </section>`;
}
