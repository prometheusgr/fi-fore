/** Match suggested: the charge over its plan item, field under field, and chips saying what matched (#2383) */

import type { ForecastItemWithMatch, MatchEvidence, NameRun, TransactionWithMatch } from "../../models/Reconciliation";
import { escapeHtml, formatMoney, getAmountClass } from "../BaseView";
import { formatShortDate } from "../../utils/dateUtils";
import { rowIconMask } from "./RowIcons";
import { accountText } from "./TransactionRow";

interface Highlighted {
  html: string;
  span: string;
}

// The runs come from the scorer's own reading of the text, so nothing here re-tokenizes.
function highlight(text: string, runs: NameRun[] | undefined): Highlighted {
  const hits = [...(runs ?? [])].sort((a, b) => a.start - b.start);
  if (hits.length === 0) return { html: escapeHtml(text), span: "" };
  let html = "";
  let at = 0;
  for (const { start, end } of hits) {
    html += `${escapeHtml(text.slice(at, start))}<mark>${escapeHtml(text.slice(start, end))}</mark>`;
    at = end;
  }
  html += escapeHtml(text.slice(at));
  const firstSpelling = new Map<string, string>();
  for (const { word, start, end } of hits) if (!firstSpelling.has(word)) firstSpelling.set(word, text.slice(start, end));
  return { html, span: [...firstSpelling.values()].join(" ") };
}

const typeLabel = (type: string): string => accountText(undefined, type);

function chip(ok: boolean, words: string): string {
  return `<li class="${ok ? "is-ok" : "is-off"}">${escapeHtml(words)}</li>`;
}

function nameChip(name: MatchEvidence["name"], span: string): string {
  if (!name) return "";
  if (!name.plan.length) return chip(false, "different name");
  const words = span || name.plan.join(" ");
  return name.scored ? chip(true, `name: ${words}`) : chip(false, `name in part: ${words}`);
}

function amountChip(gap: number): string {
  if (gap === 0) return chip(true, "same amount");
  return chip(false, `${formatMoney(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than plan`);
}

function accountTypeChip(type: MatchEvidence["accountType"]): string {
  if (!type) return "";
  return type.plan === type.charge
    ? chip(true, `${typeLabel(type.charge)}, as planned`)
    : chip(false, `${typeLabel(type.charge)}, plan says ${typeLabel(type.plan)}`);
}

function verdict(evidence: MatchEvidence | undefined, nameSpan: string, badge: string): string {
  if (!evidence) return badge ? `<div class="match-verdict">${badge}</div>` : "";
  const chips = nameChip(evidence.name, nameSpan) + amountChip(evidence.amountGap) + accountTypeChip(evidence.accountType);
  return `<ul class="match-verdict" aria-label="Why it matches">${chips}${badge ? `<li>${badge}</li>` : ""}</ul>`;
}

// Cells carry no side or field name: the charge is cells 1-4 and the plan 5-8, which the grid places and names (#592 keeps rows lean).
const cell = (kind: string, body: string): string => `<span class="${kind}">${body}</span>`;

const amount = (value: number): string => cell(`txn-row-amount ${getAmountClass(value)}`, formatMoney(value));

/** Two full-strength lines in shared columns, then the verdict; the badge is the row's Accept all tag */
export function renderMatchCompare(
  t: TransactionWithMatch,
  f: ForecastItemWithMatch,
  evidence: MatchEvidence | undefined,
  badge = "",
): string {
  const charge = highlight(t.description, evidence?.name?.chargeRuns);
  const plan = highlight(f.notes?.trim() ? f.notes : f.category, evidence?.name?.planRuns);
  const when = escapeHtml([formatShortDate(t.date), accountText(t.account, t.account_type)].filter(Boolean).join(" · "));
  const planAccount = f.account_type ? escapeHtml(typeLabel(f.account_type)) : "";
  return (
    `<div class="match-cmp">` +
    cell("match-lbl", t.amount > 0 ? "Deposit" : "Charge") +
    cell("match-name", charge.html) +
    cell("match-when", `<span class="sr-only">Date and account: </span>${when}`) +
    amount(t.amount) +
    cell("match-lbl", "Plan") +
    cell("match-name", plan.html) +
    cell("match-when", planAccount && `<span class="sr-only">Account type: </span>${planAccount}`) +
    amount(f.forecasted_amount) +
    `</div>` +
    verdict(evidence, plan.span, badge)
  );
}

const CHIP_GLYPH = `content: ""; flex: none; width: 14px; height: 14px; background: currentColor; mask: center / contain no-repeat;`;

export function getMatchCompareStyles(): string {
  return `
    .match-cmp {
      display: grid;
      grid-template-columns: auto minmax(40%, 1fr) minmax(0, max-content) auto;
      align-items: baseline;
      gap: var(--space-1) var(--space-3);
    }
    .match-lbl {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      font-size: var(--text-xs);
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--text-muted);
    }
    .match-cmp > :nth-child(5) { color: var(--accent); }
    .match-cmp > :nth-child(5)::before { ${CHIP_GLYPH} mask-image: ${rowIconMask("link")}; }
    .match-name { min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
    .match-when { color: var(--text-muted); font-size: var(--text-sm); }
    .match-cmp mark { padding: 0 2px; border-radius: 3px; color: inherit; background: var(--good-tint); }
    .match-cmp > :nth-child(6) mark { background: var(--accent-tint); }
    .match-verdict {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-1) var(--space-2);
      margin: 0;
      padding: 0;
      list-style: none;
      font-size: var(--text-sm);
    }
    .match-verdict .is-ok,
    .match-verdict .is-off {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      padding: 2px var(--space-2);
      border: 1px solid;
      border-radius: 999px;
      font-weight: 600;
    }
    .match-verdict .is-ok { color: var(--good); background: var(--good-tint); border-color: var(--good-border); }
    .match-verdict .is-off { color: var(--attention); background: var(--attention-tint); border-color: var(--attention-border); }
    .match-verdict .is-ok::before { ${CHIP_GLYPH} mask-image: ${rowIconMask("check")}; }
    .match-verdict .is-off::before { ${CHIP_GLYPH} mask-image: ${rowIconMask("approx")}; }
    @media (max-width: 767.98px) {
      .match-cmp { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
      .match-cmp > :nth-child(-n + 4) { grid-column: 1; }
      .match-cmp > :nth-child(n + 5) { grid-column: 2; }
      .match-cmp > :is(:nth-child(1), :nth-child(5)) { grid-row: 1; }
      .match-cmp > :is(:nth-child(2), :nth-child(6)) { grid-row: 2; }
      .match-cmp > :is(:nth-child(3), :nth-child(7)) { grid-row: 3; }
      .match-cmp > :is(:nth-child(4), :nth-child(8)) { grid-row: 4; }
      .match-cmp .txn-row-amount { text-align: left; }
      .match-cmp .match-name { overflow-wrap: break-word; hyphens: auto; font-size: var(--text-sm); }
      .match-cmp > :is(:nth-child(2), :nth-child(3), :nth-child(4), :nth-child(6), :nth-child(7), :nth-child(8))::before {
        display: block;
        color: var(--text-muted);
        font-size: var(--text-sm);
        font-weight: 400;
      }
      .match-cmp > :nth-child(2)::before { content: "Name"; content: "Name" / ""; }
      .match-cmp > :nth-child(3)::before { content: "Date · account"; content: "Date · account" / ""; }
      .match-cmp > :nth-child(4)::before { content: "Amount"; content: "Amount" / ""; }
      .match-cmp > :is(:nth-child(6), :nth-child(7), :nth-child(8))::before { content: "\\a0"; content: "\\a0" / ""; }
    }
  `;
}
