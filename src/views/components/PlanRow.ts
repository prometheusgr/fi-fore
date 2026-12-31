/** The compact plan row (#2462): Transactions' shared row for a plan line, its state as a tag, one filled button where there is work */

import type { ForecastItem } from "../../models/Forecast";
import { planItemLabel } from "../../models/Forecast";
import type { PlanLine, PlanLineStatus } from "../../models/PlanItems";
import type { WhatIfLineData } from "../../models/WhatIfPage";
import { whatIfPageUrl } from "../../models/WhatIfPage";
import type { RecurringProposal } from "../../models/RecurringProposal";
import { accountTypeOf } from "../../models/Account";
import { escapeHtml, formatDate, formatMoney, getAmountClass, jsonAttr, plural } from "../BaseView";
import { addMonths, formatMonthDisplay, formatShortDate } from "../../utils/dateUtils";
import { chip, renderRow } from "./TransactionRow";
import { renderRowMenu, rowMenuItem } from "./RowMenu";
import { renderRowIcon } from "./RowIcons";
import { renderRowSelect } from "./BulkLabelBar";
import { confirmMatchButton } from "../reconciliation/shared/ReviewRowActions";
import { occurrenceAttribute } from "../reconciliation/shared/ManualMatchControls";

export interface PlanRowOptions {
  month: string;
  thisMonth: string;
  // Where Add and Dismiss land after they write: this page, with its filters.
  returnUrl: string;
}

export type PlanTone = "good" | "info" | "attention" | "neutral";

const MINUS = "−";
const RECURRING_URL = "/api/forecasts/recurring";
export const PLAN_RESULTS_ID = "plan-results";

function dollars(amount: number): string {
  return formatMoney(Math.abs(amount), { whole: true });
}

function signedCents(amount: number): string {
  return `${amount < 0 ? MINUS : "+"}${formatMoney(Math.abs(amount))}`;
}

function monthName(month: string): string {
  return formatMonthDisplay(month, "name").slice(0, 3);
}

export function frequencyWords(item: Pick<ForecastItem, "frequency" | "interval_months" | "target_month">): string {
  if (item.frequency === "monthly" && item.interval_months) return `Every ${item.interval_months} months`;
  if (item.frequency === "yearly") return item.target_month ? `Yearly · ${monthName(item.target_month)}` : "Yearly";
  if (item.frequency === "once") return item.target_month ? `Once · ${formatMonthDisplay(item.target_month)}` : "Once";
  return item.frequency === "quarterly" ? "Quarterly" : "Monthly";
}

/** How often, in one muted cell; a start or end shows only when it isn't the default */
export function howOftenWords(item: ForecastItem, thisMonth: string): string {
  const repeats = item.frequency !== "once" && item.frequency !== "yearly";
  const from = repeats && item.target_month && item.target_month > thisMonth ? ` · from ${formatMonthDisplay(item.target_month)}` : "";
  const until = item.frequency !== "once" && item.end_month ? ` · until ${formatMonthDisplay(item.end_month)}` : "";
  return `${frequencyWords(item)}${from}${until}`;
}

const runsEveryMonth = (item: ForecastItem) => item.frequency === "monthly" && !item.interval_months;

function notDueWords(line: PlanLine, month: string, next: string | null): string {
  const start = line.item.target_month;
  if (!next) return start && start > month ? `Starts ${formatMonthDisplay(start)}` : "Ended";
  const monthly = runsEveryMonth(line.item) || line.monthly === 0 ? "" : ` · about ${dollars(line.monthly)} a month`;
  return `Next in ${formatMonthDisplay(next)}${monthly}`;
}

/** The row's state in words, and how loud */
export function planLineTag(line: PlanLine, month: string): { text: string; tone: PlanTone } {
  const s = line.status;
  switch (s.kind) {
    case "off-plan":
      return { text: `Ran ${dollars(s.drift.gap)} ${s.drift.direction} ${s.drift.monthsRunning} months running · avg ${dollars(s.drift.average)}`, tone: "attention" };
    case "suggested":
      return { text: `Match suggested: ${s.description} ${signedCents(s.amount)}`, tone: "attention" };
    case "matched":
      return { text: s.date ? `Matched ${formatShortDate(s.date)}` : "Matched", tone: "good" };
    case "budget":
      return { text: `${dollars(s.spent)} of ${dollars(line.item.amount)}${s.soFar ? " so far" : ""}`, tone: "good" };
    case "reviewed":
      return { text: "Reviewed, no match needed", tone: "good" };
    case "not-seen":
      return { text: s.delayedFrom ? `Delayed in from ${formatMonthDisplay(s.delayedFrom)} · not seen yet` : "Not seen yet", tone: "neutral" };
    case "upcoming":
      return { text: `Expected in ${formatMonthDisplay(month)}`, tone: "neutral" };
    case "delayed":
      return { text: `Delayed to ${formatMonthDisplay(s.to)}`, tone: "neutral" };
    case "skipped":
      return { text: `Skipped in ${formatMonthDisplay(month)}`, tone: "neutral" };
    case "not-due":
      return { text: notDueWords(line, month, s.next), tone: "neutral" };
    case "unavailable":
      return { text: "Status unavailable", tone: "neutral" };
    case "what-if":
      return { text: `What-if: ${s.scenarioName}`, tone: "info" };
  }
}

function tag(text: string, tone: PlanTone): string {
  return `<span class="txn-row-tag is-${tone}" data-testid="plan-row-tag" title="${escapeHtml(text)}">${escapeHtml(text)}</span>`;
}

function desc(label: string, tagHtml: string): string {
  return `<span class="txn-row-desc-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>${tagHtml}`;
}

function amountCell(amount: number, monthly?: number): string {
  const perMonth =
    monthly !== undefined && monthly !== 0 && Math.abs(monthly) !== Math.abs(amount)
      ? `<span class="plan-row-monthly" data-testid="plan-row-monthly">${dollars(monthly)} a month</span>`
      : "";
  return `<span class="txn-row-amount ${getAmountClass(amount)}">${formatMoney(amount)}${perMonth}</span>`;
}

function monthsStrip(lands: string[] | undefined, from: string): string {
  if (!lands) return "";
  const landing = new Set(lands);
  const months = Array.from({ length: 12 }, (_, offset) => addMonths(from, offset));
  const letters = months.map((m) => `<li${landing.has(m) ? ' class="is-lands"' : ""}>${monthName(m).charAt(0)}</li>`).join("");
  const words = lands.length ? `Lands in ${lands.map(monthName).join(", ")}` : "Not in the next 12 months";
  return `<ol class="plan-row-strip" role="img" aria-label="${words}" data-testid="plan-row-strip">${letters}</ol>`;
}

function accountWords(type: string | undefined): string {
  const t = accountTypeOf(type);
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}` : "";
}

/** What the shared plan item form opens with (forecast-form-controller.js openEdit) */
export function planItemEditData(item: ForecastItem): Record<string, unknown> {
  return {
    id: item.id,
    category: item.category,
    amount: item.amount,
    frequency: item.frequency,
    forecast_type: item.forecast_type || "transaction",
    account_type: accountTypeOf(item.account_type),
    target_month: item.target_month || "",
    end_month: item.end_month || "",
    interval_months: item.interval_months || null,
    notes: item.notes || "",
    title: item.title || "",
    scenario_id: item.scenario_id || null,
  };
}

function categoryPencil(item: ForecastItem, label: string): string {
  const name = escapeHtml(`Change category of ${label}`);
  return `<button type="button" class="txn-row-pencil" data-action="plan-edit-category" data-item="${jsonAttr(planItemEditData(item))}" data-testid="plan-category-button" aria-label="${name}" title="${name}">✏️</button>`;
}

// A what-if line's tag already says its months, so its how-often cell leaves them out.
function planFacts(line: Pick<PlanLine, "item" | "lands" | "earlier">, label: string, options: Pick<PlanRowOptions, "month" | "thisMonth">, editable: boolean, months = true): string {
  const { item } = line;
  const account = accountWords(item.account_type);
  const category = `<span class="txn-row-value">${escapeHtml(item.category)}</span>${editable ? categoryPencil(item, label) : ""}`;
  const words = months ? howOftenWords(item, options.thisMonth) : frequencyWords(item.frequency === "once" ? { ...item, target_month: undefined } : item);
  const was = (line.earlier ?? []).map((e) => `<span class="plan-row-monthly" data-testid="plan-was">was ${formatMoney(e.amount)} until ${formatMonthDisplay(e.until)}</span>`).join("");
  const often = `<span class="txn-row-value">${escapeHtml(words)}</span>${was}${monthsStrip(line.lands, options.month)}`;
  return [
    chip("frequency", "How often", often, "calendar"),
    account ? chip("account", "Account", escapeHtml(account), "bank") : "",
    chip("category", "Category", category, "tag"),
  ].join("");
}

function primaryFor(line: PlanLine, label: string, month: string): string {
  const s = line.status;
  if (s.kind === "off-plan") {
    return `<button type="button" class="btn btn-primary btn-sm" data-action="plan-update" data-testid="plan-update" data-item="${jsonAttr(planItemEditData(line.item))}" data-forecast-id="${line.item.id}" data-label="${escapeHtml(label)}" aria-haspopup="dialog" aria-label="${escapeHtml(`Update plan for ${label}`)}">Update plan</button>`;
  }
  if (s.kind === "suggested") {
    return confirmMatchButton({ forecastId: line.item.id, delayedFrom: s.delayedFrom, transactionId: s.transactionId, month, suggested: false }, "Accept");
  }
  return "";
}

function moreMenu(items: string[], label: string): string {
  return renderRowMenu(items, { html: "⋯", label: `Other actions for ${label}`, className: "txn-row-more" });
}

const NOTHING_TO_MATCH = new Set<PlanLineStatus["kind"]>(["not-due", "skipped", "delayed", "unavailable", "what-if"]);

const delayedFromOf = (line: PlanLine) => ("delayedFrom" in line.status ? line.status.delayedFrom : undefined);

function findMatchItem(line: PlanLine, month: string): string {
  if (NOTHING_TO_MATCH.has(line.status.kind)) return "";
  const delayedFrom = delayedFromOf(line);
  return rowMenuItem(
    `data-action="open-match-modal" data-match-type="forecast" data-item-id="${line.item.id}" data-month="${escapeHtml(month)}"${occurrenceAttribute(delayedFrom)} data-testid="plan-find-match"`,
    `${renderRowIcon("link")} Find match in ${formatMonthDisplay(month)}`,
  );
}

// A month the line is planned in on its own, not yet matched: one a skip takes out.
const SKIPPABLE = new Set<PlanLineStatus["kind"]>(["off-plan", "suggested", "not-seen", "upcoming", "budget"]);

const runsFrom = (item: ForecastItem, month: string) => item.frequency !== "once" && (!item.end_month || item.end_month >= month);

function lineAttributes(action: string, item: ForecastItem, label: string, month: string): string {
  return `data-action="${action}" data-testid="${action}" data-forecast-id="${item.id}" data-month="${escapeHtml(month)}" data-label="${escapeHtml(label)}"`;
}

function skipItem(line: PlanLine, label: string, month: string): string {
  if (!SKIPPABLE.has(line.status.kind) || delayedFromOf(line)) return "";
  return rowMenuItem(lineAttributes("plan-skip", line.item, label, month), `${renderRowIcon("skip")} Skip ${formatMonthDisplay(month)}`);
}

// A line starting at or after the month has no earlier months for Change from to keep.
const notStartedBy = (item: ForecastItem, month: string) => (item.target_month && item.target_month >= month ? item.target_month : null);

function changeFromItem({ item }: PlanLine, label: string, month: string): string {
  if (!runsFrom(item, month)) return "";
  return rowMenuItem(
    `${lineAttributes("plan-change-from", item, label, month)} data-amount="${item.amount}" data-starts="${escapeHtml(notStartedBy(item, month) ?? "")}" aria-haspopup="dialog"`,
    `${renderRowIcon("offPlan")} Change from ${formatMonthDisplay(month)}…`,
  );
}

function endAfterItem({ item }: PlanLine, label: string, month: string): string {
  const started = !item.target_month || item.target_month <= month;
  if (!started || !runsFrom(item, month) || item.end_month === month) return "";
  return rowMenuItem(
    `${lineAttributes("plan-end-after", item, label, month)} data-end-month="${escapeHtml(item.end_month ?? "")}"`,
    `${renderRowIcon("endAfter")} End after ${formatMonthDisplay(month)}`,
  );
}

/** ⋯ on a plan line (#2463): the period month's lifecycle steps, then Find match, Edit and Delete */
function periodMenuItems(line: PlanLine, label: string, month: string): string[] {
  return [skipItem(line, label, month), changeFromItem(line, label, month), endAfterItem(line, label, month), findMatchItem(line, month)];
}

function lineMenu(item: ForecastItem, label: string, extra: string[] = []): string {
  const edit = rowMenuItem(`data-action="plan-edit" data-testid="plan-edit" data-item="${jsonAttr(planItemEditData(item))}"`, `${renderRowIcon("check")} Edit`);
  const remove = rowMenuItem(
    `data-action="plan-delete" data-testid="plan-delete" data-forecast-id="${item.id}" data-label="${escapeHtml(label)}"`,
    `${renderRowIcon("ban")} Delete`,
  );
  return moreMenu([...extra, edit, remove].filter(Boolean), label);
}

function whatIfLink(scenarioId: number): string {
  const href = whatIfPageUrl({ compare: [scenarioId], together: false });
  return `<a class="plan-row-link" href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true" data-testid="plan-whatif-link">Open in What-if ›</a>`;
}

/** One plan line on the compact row; What-if's lines reuse it (#2466) */
export function renderPlanLineRow(line: PlanLine, options: PlanRowOptions): string {
  const { item } = line;
  const label = line.label ?? planItemLabel(item);
  const words = planLineTag(line, options.month);
  const whatIf = line.status.kind === "what-if" ? line.status : null;
  return renderRow({
    kind: "plan",
    idAttributes: `data-forecast-id="${item.id}" data-state="${line.status.kind}"`,
    options: { surface: "plan", month: options.month },
    category: item.category,
    bucket: line.bucket === "Income" ? undefined : line.bucket,
    desc: desc(label, tag(words.text, words.tone)),
    // A Not due tag already says what the line costs a month.
    amount: amountCell(item.amount, line.status.kind === "not-due" ? undefined : line.monthly),
    facts: planFacts(line, label, options, !whatIf),
    state: "",
    gutter: renderRowSelect(label),
    actions: whatIf ? whatIfLink(whatIf.scenarioId) : primaryFor(line, label, options.month) + lineMenu(item, label, periodMenuItems(line, label, options.month)),
  });
}

function runsWords({ item, from, until }: WhatIfLineData): string {
  const start = formatMonthDisplay(from);
  if (item.frequency === "once") return start;
  return `${start} → ${until ? formatMonthDisplay(until) : "ongoing"}`;
}

/** A what-if's line on What-if (#2466): the months it runs as its tag, edited in place like any plan line */
export function renderWhatIfLineRow(line: WhatIfLineData, options: Pick<PlanRowOptions, "month" | "thisMonth">): string {
  const { item } = line;
  const label = planItemLabel(item);
  return renderRow({
    kind: "plan",
    idAttributes: `data-forecast-id="${item.id}" data-state="what-if-line"`,
    options: { surface: "plan", month: options.month },
    category: item.category,
    desc: desc(label, tag(runsWords(line), "neutral")),
    amount: amountCell(item.amount, line.monthly),
    facts: planFacts({ item }, label, options, true, false),
    state: "",
    actions: lineMenu(item, label),
  });
}

function historyButton(action: "accept" | "dismiss", proposal: RecurringProposal, options: PlanRowOptions, body: string, attributes: string): string {
  const vals = jsonAttr({ keys: proposal.key, return: options.returnUrl });
  return `<button type="button" ${attributes} hx-post="${RECURRING_URL}/${action}" hx-vals="${vals}" hx-target="#${PLAN_RESULTS_ID}" hx-select="#${PLAN_RESULTS_ID}" hx-select-oob="#plan-answer" hx-swap="outerHTML" hx-disabled-elt="this">${body}</button>`;
}

function historyFacts(p: RecurringProposal): string {
  return [
    chip("frequency", "How often", escapeHtml(frequencyWords({ frequency: p.frequency, target_month: p.startMonth })), "calendar"),
    chip("account", "Account", escapeHtml(p.accountName), "bank"),
    chip("category", "Category", `<span class="txn-row-value">${escapeHtml(p.category)}</span>`, "tag"),
  ].join("");
}

function historyEvidence(p: RecurringProposal): string {
  const words = `Not in the plan · seen ${plural(p.evidence.length, "time", "times")}`;
  const seen = p.evidence.map((e) => `<li>${escapeHtml(formatDate(e.date))} · ${formatMoney(e.amount)}</li>`).join("");
  return `<details class="plan-row-evidence" data-testid="history-evidence"><summary class="txn-row-tag is-neutral" data-testid="plan-row-tag">${words}</summary><ul>${seen}</ul></details>`;
}

/** A charge or deposit that repeats in the history but has no plan line: Add puts it in the plan */
export function renderHistoryRow(p: RecurringProposal, options: PlanRowOptions): string {
  const label = escapeHtml(p.label);
  const add = historyButton("accept", p, options, "Add", `class="btn btn-primary btn-sm" data-testid="history-add" aria-label="Add ${label} to your plan"`);
  const dismiss = historyButton("dismiss", p, options, `${renderRowIcon("close")} Dismiss`, `class="row-menu-item" role="menuitem" data-testid="history-dismiss"`);
  return renderRow({
    kind: "plan",
    idAttributes: `data-history-key="${escapeHtml(p.key)}" data-state="history"`,
    options: { surface: "plan", month: options.month },
    category: p.category,
    desc: desc(p.label, historyEvidence(p)),
    amount: amountCell(p.amount),
    facts: historyFacts(p),
    state: "",
    actions: add + moreMenu([dismiss], p.label),
  });
}

const ROW = `.txn-row[data-surface="plan"]`;

/** One markup, three densities, as Transactions' row: one line from 1000 px, two from 768, three on phones */
export function getPlanRowStyles(): string {
  return `
    ${ROW} {
      --txn-row-icon-size: 28px;
      display: grid;
      grid-template-columns: var(--txn-row-icon-size) minmax(0, 1fr) auto auto;
      grid-template-areas: "icon desc amount more" ". tag tag tag" ". facts primary primary";
      align-items: center;
      gap: var(--space-1) var(--space-2);
      padding: var(--space-1) var(--space-3);
    }
    ${ROW}.has-gutter {
      grid-template-columns: var(--target-min) var(--txn-row-icon-size) minmax(0, 1fr) auto auto;
      grid-template-areas: "gutter icon desc amount more" ". . tag tag tag" ". . facts primary primary";
    }
    ${ROW} .txn-row-gutter { grid-area: gutter; padding-top: 0; align-self: center; }
    ${ROW} .txn-row-icon { grid-area: icon; align-self: start; }
    ${ROW} .txn-row-icon .txn-row-svg { width: 16px; height: 16px; }
    ${ROW} .txn-row-body,
    ${ROW} .txn-row-primary,
    ${ROW} .txn-row-state,
    ${ROW} .txn-row-actions,
    ${ROW} .txn-row-desc { display: contents; }
    ${ROW} .txn-row-desc-text { grid-area: desc; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
    ${ROW} .txn-row-tag,
    ${ROW} .plan-row-evidence { grid-area: tag; justify-self: start; min-width: 0; }
    ${ROW} .plan-row-evidence > summary { cursor: pointer; }
    ${ROW} .plan-row-evidence > ul { margin: var(--space-1) 0 0; padding-left: var(--space-4); color: var(--text-muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
    ${ROW} .txn-row-amount { grid-area: amount; align-self: start; }
    ${ROW} .txn-row-facts { grid-area: facts; }
    ${ROW} .txn-row-actions > .row-menu { grid-area: more; justify-self: end; }
    ${ROW} .txn-row-actions > .btn,
    ${ROW} .txn-row-actions > .plan-row-link { grid-area: primary; justify-self: end; align-self: end; min-height: var(--target-min); }
    ${ROW} .plan-row-link { display: inline-flex; align-items: center; font-size: var(--text-sm); }
    ${ROW} .plan-row-monthly { display: block; color: var(--text-muted); font-size: var(--text-xs); font-weight: 400; }
    ${ROW} .plan-row-strip { display: inline-flex; gap: 1px; list-style: none; margin: 0 0 0 var(--space-1); padding: 0; font-size: var(--text-xs); line-height: 1; }
    ${ROW} .plan-row-strip > li { width: 0.8em; text-align: center; color: var(--text-muted); }
    ${ROW} .plan-row-strip > .is-lands { color: var(--text); font-weight: 700; background: var(--accent-tint); outline: 1px dashed var(--accent-border); }

    @media (max-width: 767.98px) {
      ${ROW} .txn-row-actions > .row-menu { display: inline-block; }
      ${ROW} .txn-row-actions .row-menu-list { position: absolute; }
      ${ROW} .txn-row-more { min-width: 44px; min-height: 44px; }
      ${ROW} .txn-row-actions > .btn { min-height: 44px; }
    }

    @media (min-width: 768px) {
      ${ROW} {
        grid-template-columns: var(--txn-row-icon-size) minmax(0, 1fr) auto 8rem var(--target-min);
        grid-template-areas: "icon desc amount primary more" ". facts facts facts facts";
      }
      ${ROW}.has-gutter {
        grid-template-columns: var(--target-min) var(--txn-row-icon-size) minmax(0, 1fr) auto 8rem var(--target-min);
        grid-template-areas: "gutter icon desc amount primary more" ". . facts facts facts facts";
      }
      ${ROW} .txn-row-desc { grid-area: desc; display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
      ${ROW} .txn-row-desc-text { max-width: 100%; }
      ${ROW} .txn-row-actions > .btn,
      ${ROW} .txn-row-actions > .plan-row-link { justify-self: end; align-self: center; }
      ${ROW} .txn-row-icon,
      ${ROW} .txn-row-amount { align-self: center; }
    }

    @media (min-width: 1000px) {
      ${ROW} {
        grid-template-columns:
          var(--txn-row-icon-size) minmax(0, 2fr) minmax(0, 7.5rem) minmax(0, 6.5rem) minmax(0, 1fr)
          6.5rem 6.5rem var(--target-min);
        grid-template-areas: "icon desc frequency account category amount primary more";
        min-height: 42px;
        padding-block: 2px;
      }
      ${ROW}.has-gutter {
        grid-template-columns:
          var(--target-min) var(--txn-row-icon-size) minmax(0, 2fr) minmax(0, 7.5rem) minmax(0, 6.5rem) minmax(0, 1fr)
          6.5rem 6.5rem var(--target-min);
        grid-template-areas: "gutter icon desc frequency account category amount primary more";
      }
      ${ROW} .txn-row-facts { display: contents; }
      ${ROW} .txn-row-desc-text,
      ${ROW} .txn-row-tag { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      ${ROW} .txn-row-chip { display: flex; align-items: center; min-width: 0; white-space: nowrap; color: var(--text-muted); font-size: var(--text-sm); }
      ${ROW} .txn-row-chip > .txn-row-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      ${ROW} .txn-row-chip > :is(.txn-row-svg, .txn-row-pencil) { flex: none; }
      ${ROW} .txn-row-amount { text-align: right; }
      ${ROW} [data-fact="frequency"] { grid-area: frequency; }
      ${ROW} [data-fact="frequency"] > .txn-row-value { white-space: normal; }
      ${ROW} [data-fact="frequency"]:has(.plan-row-strip) { flex-wrap: wrap; }
      ${ROW} [data-fact="frequency"] > .plan-row-strip { margin: 2px 0 0; flex-basis: 100%; }
      ${ROW} [data-fact="account"] { grid-area: account; display: block; overflow: hidden; text-overflow: ellipsis; }
      ${ROW} [data-fact="account"] > .txn-row-svg { vertical-align: -2px; }
      ${ROW} [data-fact="category"] { grid-area: category; }
    }
  `;
}
