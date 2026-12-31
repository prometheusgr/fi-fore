/** A loan's page: What it paid for (#2501, design B), each thing's value with an equity bar against what is owed */

import { ACCOUNTS_PATH } from "../../models/AccountsPage";
import type { PaidForData, PaidForMember } from "../../models/OwnedAsset";
import { escapeHtml, formatMoney } from "../BaseView";
import { ownedRowId } from "./OwnedGroup";

const whole = (amount: number) => formatMoney(amount, { whole: true });

function renderEquityBar(paid: PaidForData): string {
  const label = `Equity ${whole(paid.equity)} of ${whole(paid.value)}`;
  return `<div class="paid-for-bar" role="img" aria-label="${escapeHtml(label)}" data-testid="paid-for-bar-${paid.id}">
      <span class="paid-for-equity" style="width: ${paid.equityPercent}%"></span>
    </div>
    <p class="paid-for-key num">
      <span><span class="paid-for-swatch is-equity" aria-hidden="true"></span>Equity ${escapeHtml(whole(paid.equity))} (${paid.equityPercent}%)</span>
      <span class="paid-for-owed"><span class="paid-for-swatch is-owed" aria-hidden="true"></span>Owed ${escapeHtml(whole(paid.owed))}</span>
    </p>`;
}

// A full navigation, not htmx, so the row's #owned-<id> is there when the Owned controller starts.
function renderMember(member: PaidForMember): string {
  const edit = `${ACCOUNTS_PATH}#${ownedRowId(member.id)}`;
  return `<p class="paid-for-value">${escapeHtml(member.name)}: <span class="num" title="${escapeHtml(formatMoney(member.value))}">${escapeHtml(whole(member.value))}</span>
          <span class="paid-for-as-of">${escapeHtml(member.valueWords)} · <a href="${edit}" data-testid="paid-for-edit-${member.id}">Edit</a></span></p>`;
}

function renderOne(paid: PaidForData): string {
  const [only] = paid.members;
  const values = paid.members.length === 1 ? renderValue(paid, only) : `${paid.members.map(renderMember).join("")}<p class="paid-for-value">Together <span class="num" title="${escapeHtml(formatMoney(paid.value))}">${escapeHtml(whole(paid.value))}</span></p>`;
  return `<section class="card account-section paid-for" aria-labelledby="paid-for-title-${paid.id}" data-testid="paid-for-${paid.id}">
      <div class="paid-for-body">
        <h3 id="paid-for-title-${paid.id}">What it paid for: ${escapeHtml(paid.name)}</h3>
        ${values}
        ${renderEquityBar(paid)}
        <p class="paid-for-payoff" data-testid="paid-for-payoff-${paid.id}">${escapeHtml(paid.payoff)}</p>
      </div>
    </section>`;
}

function renderValue(paid: PaidForData, member: PaidForMember): string {
  const edit = `${ACCOUNTS_PATH}#${ownedRowId(member.id)}`;
  return `<p class="paid-for-value"><span class="num" title="${escapeHtml(formatMoney(paid.value))}">${escapeHtml(whole(paid.value))}</span>
          <span class="paid-for-as-of">${escapeHtml(paid.valueWords)} · <a href="${edit}" data-testid="paid-for-edit-${member.id}">Edit</a></span></p>`;
}

export function renderPaidFor(paidFor: PaidForData[]): string {
  return paidFor.map(renderOne).join("");
}

export function getPaidForStyles(): string {
  return `
    .paid-for-body { display: grid; gap: var(--space-2); padding: var(--space-3) var(--space-4); min-width: 0; }
    .paid-for-body h3 { margin: 0; font-size: var(--text-base); overflow-wrap: anywhere; }
    .paid-for-value { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-2); margin: 0; }
    .paid-for-value > .num { font-size: var(--text-xl); font-weight: 700; }
    .paid-for-as-of { font-size: var(--text-sm); color: var(--text-muted); }
    .paid-for-as-of a { color: var(--accent); }
    .paid-for-bar { display: flex; height: 14px; border-radius: 7px; overflow: hidden; background: var(--border); }
    .paid-for-equity { display: block; height: 100%; background: var(--good); }
    .paid-for-key { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: 0; font-size: var(--text-sm); }
    .paid-for-owed { color: var(--text-muted); }
    .paid-for-swatch { display: inline-block; width: 10px; height: 10px; margin-right: var(--space-1); border-radius: 2px; vertical-align: baseline; }
    .paid-for-swatch.is-equity { background: var(--good); }
    .paid-for-swatch.is-owed { background: var(--border); border: 1px solid var(--border-strong); }
    .paid-for-payoff { margin: 0; font-size: var(--text-sm); }
    @media (max-width: 767.98px) {
      .paid-for-body { padding: var(--space-3); }
      .paid-for-as-of a { display: inline-flex; align-items: center; min-height: 44px; }
    }
  `;
}
