/** What the household owns (#2501, design B): the Owned group on Accounts, each row editing in place */

import { OWNED_ADDRESS_MAX, OWNED_GROWTH_RATE_MAX, OWNED_GROWTH_RATE_MIN, OWNED_KINDS, OWNED_KIND_LABELS, OWNED_NAME_MAX, OWNED_VEHICLE_TEXT_MAX, type OwnedAssetFields, type OwnedGroupData, type OwnedKind, type OwnedLoanChoice, type OwnedLoanGroupData, type OwnedRateData, type OwnedRowData } from "../../models/OwnedAsset";
import { DEFAULT_LOAN_TERM_YEARS, LOAN_TERM_YEARS_CHOICES } from "../../models/Loan";
import { escapeHtml, formatMoney, jsonAttr } from "../BaseView";
import { RowIconName, renderRowIcon } from "../components/RowIcons";
import { htmxLink } from "./AccountsList";
import { signedRate } from "../components/YearsOwned";

export const OWNED_GROUP_ID = "owned-group";

const NEW_LOAN_CHOICE = "new";

const OWNED_ICONS: Record<OwnedKind, RowIconName> = { home: "home", car: "transportation", other: "tag" };

export function ownedRowId(id: number): string {
  return `owned-${id}`;
}

/** Lands on Accounts with the thing's rate open, as Year's Own rates line links it (#2611) */
export function ownedRateAnchor(id: number): string {
  return `${ownedRowId(id)}-rate`;
}

const PENCIL = '<svg class="owned-rate-pencil" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

function wholeMoney(amount: number): string {
  return `<span class="num" title="${escapeHtml(formatMoney(amount))}">${formatMoney(amount, { whole: true })}</span>`;
}

function loanOptions(choices: OwnedLoanChoice[], selected: number | null): string {
  const options = choices.map((c) => `<option value="${c.id}"${c.id === selected ? " selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
  return `<option value="">No loan</option>${options}<option value="${NEW_LOAN_CHOICE}">+ New loan</option>`;
}

function field(label: string, control: string, className = "", hidden = false): string {
  return `<label class="owned-field${className}"${hidden ? " hidden" : ""}><span>${label}</span>${control}</label>`;
}

// A car's year, make and model, all optional; the year is four digits.
function vehicleFields(hidden: boolean, fields: { vehicle_year?: string | null; vehicle_make?: string | null; vehicle_model?: string | null }): string {
  const text = (name: string, value: string | null | undefined) => `<input class="form-input" type="text" name="${name}" maxlength="${OWNED_VEHICLE_TEXT_MAX}" value="${escapeHtml(value ?? "")}" data-testid="owned-${name.replace("_", "-")}">`;
  const year = `<input class="form-input" type="text" name="vehicle_year" inputmode="numeric" pattern="\\d{4}" minlength="4" maxlength="4" value="${escapeHtml(fields.vehicle_year ?? "")}" data-testid="owned-vehicle-year">`;
  return [
    field("Year (optional)", year, " owned-car-only", hidden),
    field("Make (optional)", text("vehicle_make", fields.vehicle_make), " owned-car-only", hidden),
    field("Model (optional)", `${text("vehicle_model", fields.vehicle_model)}<small class="owned-field-hint" data-testid="owned-model-hint">Type it as KBB lists it, like C-Class, not C 300.</small>`, " owned-car-only", hidden),
  ].join("");
}

// One set of fields for Add and Edit; Add also asks the kind and the name.
function valueFields(fields: Pick<OwnedAssetFields, "value" | "value_month" | "loan_account_id"> & { purchase_month?: string | null; address?: string | null; vehicle_year?: string | null; vehicle_make?: string | null; vehicle_model?: string | null }, choices: OwnedLoanChoice[], kind: OwnedKind | null): string {
  const isHome = kind === null || kind === "home";
  const isCar = kind === null || kind === "car";
  const value = Number.isFinite(fields.value) ? String(fields.value) : "";
  return [
    isHome ? field("Address (optional)", `<input class="form-input" type="text" name="address" maxlength="${OWNED_ADDRESS_MAX}" value="${escapeHtml(fields.address ?? "")}" data-testid="owned-address">`, " owned-home-only is-wide") : "",
    isCar ? vehicleFields(kind === null, fields) : "",
    field("Value", `<input class="form-input" type="number" name="value" min="0" step="1" inputmode="decimal" value="${escapeHtml(value)}" required data-testid="owned-value">`),
    field("As of", `<input class="form-input" type="month" name="value_month" value="${escapeHtml(fields.value_month)}" required data-testid="owned-month">`),
    isHome ? field("Purchased (optional)", `<input class="form-input" type="month" name="purchase_month" value="${escapeHtml(fields.purchase_month ?? "")}" data-testid="owned-purchased">`, " owned-home-only owned-purchased") : "",
    field("Paid for by", `<select class="form-input" name="loan_account_id" data-testid="owned-loan-select">${loanOptions(choices, fields.loan_account_id)}</select>`),
    newLoanFields(),
  ].join("");
}

function termOptions(): string {
  return LOAN_TERM_YEARS_CHOICES.map((years) => `<option value="${years}"${years === DEFAULT_LOAN_TERM_YEARS ? " selected" : ""}>${years} years</option>`).join("");
}

// Years projects a loan from its rate; a home's purchase month adds the term and the payoff month, the rest is on the loan's own page.
function newLoanFields(): string {
  return `<div class="owned-new-loan" data-testid="owned-new-loan" hidden>
      ${field("Loan name", `<input class="form-input" type="text" name="new_loan_name" maxlength="${OWNED_NAME_MAX}" data-testid="owned-new-loan-name">`)}
      ${field("Interest rate (% a year)", `<input class="form-input" type="number" name="new_loan_rate" min="0" max="99.999" step="0.001" inputmode="decimal" placeholder="e.g., 6.5" data-testid="owned-new-loan-rate">`)}
      ${field("Loan term", `<select class="form-input" name="loan_term_years" data-testid="owned-term">${termOptions()}</select>`, " owned-term")}
      <p class="owned-payoff" data-testid="owned-payoff" aria-live="polite"></p>
    </div>`;
}

function kindSelect(): string {
  const options = OWNED_KINDS.map((kind) => `<option value="${kind}">${OWNED_KIND_LABELS[kind]}</option>`).join("");
  return `<select class="form-input" name="kind" data-testid="owned-kind">${options}</select>`;
}

function renderAddForm(group: OwnedGroupData): string {
  return `<form class="owned-form owned-add-form" data-testid="owned-add-form" aria-label="Add something you own" hidden>
      ${field("Kind", kindSelect())}
      ${field("Name", `<input class="form-input" type="text" name="name" maxlength="${OWNED_NAME_MAX}" required data-testid="owned-name">`, " is-wide")}
      ${valueFields({ value: Number.NaN, value_month: group.thisMonth, loan_account_id: null }, group.loanChoices, null)}
      <div class="owned-form-actions">
        <button type="submit" class="btn btn-primary btn-sm" data-testid="owned-add-save">Add</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="owned-cancel">Cancel</button>
      </div>
    </form>`;
}

function renderEditForm(row: OwnedRowData, choices: OwnedLoanChoice[]): string {
  return `<form class="owned-form" data-testid="owned-form-${row.id}" aria-label="${escapeHtml(`Edit ${row.name}`)}" hidden>
      ${valueFields(row.edit, choices, row.kind)}
      <div class="owned-form-actions">
        <button type="submit" class="btn btn-primary btn-sm" data-testid="owned-save">Save</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="owned-cancel">Cancel</button>
        <button type="button" class="btn btn-secondary btn-sm owned-remove" data-action="owned-remove" data-testid="owned-remove">Remove</button>
      </div>
    </form>`;
}

// A closed loan stays named and linked, with no equity, as it no longer owes anything today.
function loanWords(row: OwnedRowData): string {
  if (!row.loan) return "no loan";
  const link = htmxLink(row.loan.href, `data-testid="owned-loan-${row.id}"`, `${escapeHtml(row.loan.name)} ›`);
  if (row.sharesLoanWith.length) return `${link} · shared with ${escapeHtml(row.sharesLoanWith.join(", "))}`;
  return row.equity === null ? link : `${link} · equity ${formatMoney(row.equity, { whole: true })}`;
}

// Things one loan paid for read equity once, as a group, not per thing (#2614).
function renderLoanGroup(group: OwnedLoanGroupData): string {
  const link = htmxLink(group.loan.href, `data-testid="owned-loan-group-link-${group.loan.accountId}"`, `${escapeHtml(group.loan.name)} ›`);
  return `<li class="owned-loan-group" data-testid="owned-loan-group-${group.loan.accountId}">${escapeHtml(group.names)}: worth ${wholeMoney(group.value)} together, ${link} owes ${wholeMoney(group.owed)}, equity ${wholeMoney(group.equity)}</li>`;
}

// The rate reads as a fact on a button; its pencil opens a labelled field in place, blank for the kind's default.
function renderRate(id: number, rate: OwnedRateData): string {
  const [verb, ...rest] = rate.words.split(" ");
  const own = rate.own === null ? "" : String(rate.own);
  const editId = `owned-rate-edit-${id}`;
  const inputId = `owned-rate-input-${id}`;
  return `<form class="owned-rate" id="${ownedRateAnchor(id)}" data-testid="owned-rate-${id}" data-default="${rate.isDefault}" novalidate>
      <button type="button" class="owned-rate-show" data-action="owned-rate-edit" aria-expanded="false" aria-controls="${editId}">${escapeHtml(verb)} <b>${escapeHtml(rest.join(" "))}</b>${PENCIL}<span class="sr-only">, change</span></button>
      <div class="owned-rate-edit" id="${editId}" hidden>
        <label for="${inputId}">Gains or loses</label>
        <input id="${inputId}" class="form-input owned-rate-input" type="number" name="growth_rate" value="${escapeHtml(own)}" step="0.1" min="${OWNED_GROWTH_RATE_MIN}" max="${OWNED_GROWTH_RATE_MAX}" placeholder="${rate.defaultRate}" aria-describedby="${inputId}-hint">
        <span class="owned-rate-unit">% a year</span>
        <button type="submit" class="btn btn-primary btn-sm" data-testid="owned-rate-save">Save</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="owned-rate-cancel">Cancel</button>
        <p class="owned-rate-hint" id="${inputId}-hint">Leave it blank for the default for ${escapeHtml(rate.kindWords)}, ${escapeHtml(signedRate(rate.defaultRate))} a year. Type a loss as a negative number.</p>
        <div class="owned-rate-error" data-testid="owned-rate-error-${id}"></div>
      </div>
    </form>`;
}

// A home's address or a car's year, make and model reads muted under the name; the lookups are plain links the browser opens in a new tab.
function renderAddress(row: OwnedRowData): string {
  const detail = row.address ?? row.vehicle;
  if (!detail) return "";
  const links = row.lookups.map((link) => `<a href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer" data-testid="owned-lookup-${link.label.toLowerCase()}-${row.id}" aria-label="${escapeHtml(`Look up ${detail} on ${link.label} (opens in a new tab)`)}">${link.label} ↗</a>`).join(" · ");
  return `<span class="owned-row-address" data-testid="owned-address-${row.id}">${escapeHtml(detail)}${links ? ` · ${links}` : ""}</span>`;
}

function renderRow(row: OwnedRowData, choices: OwnedLoanChoice[]): string {
  return `<li class="owned-row" id="${ownedRowId(row.id)}" data-testid="owned-row" data-owned-id="${row.id}" data-owned-name="${escapeHtml(row.name)}" data-owned="${jsonAttr(row.edit)}">
      <span class="txn-row-icon" aria-hidden="true">${renderRowIcon(OWNED_ICONS[row.kind])}</span>
      <div class="owned-row-name"><span class="account-row-title">${escapeHtml(row.name)}</span>${renderAddress(row)}<span class="owned-row-facts" data-testid="owned-facts-${row.id}">${escapeHtml(row.valueWords)} · ${loanWords(row)}</span></div>
      <div class="owned-row-value num" data-testid="owned-value-${row.id}">${wholeMoney(row.value)}</div>
      <div class="owned-row-edit"><button type="button" class="btn btn-secondary btn-sm" data-action="owned-edit" aria-expanded="false" aria-label="${escapeHtml(`Edit ${row.name}`)}" data-testid="owned-edit-${row.id}">Edit</button></div>
      ${renderRate(row.id, row.rate)}
      ${renderEditForm(row, choices)}
    </li>`;
}

function renderBody(group: OwnedGroupData): string {
  if (group.rows.length === 0) return `<p class="owned-empty" data-testid="owned-empty">Add a home, a car or anything else you own to count it in net worth.</p>`;
  const groups = group.loanGroups.length ? `<ul class="owned-loan-groups" aria-label="Equity for things sharing a loan">${group.loanGroups.map(renderLoanGroup).join("")}</ul>` : "";
  return `<ul class="owned-rows">${group.rows.map((row) => renderRow(row, group.loanChoices)).join("")}</ul>${groups}`;
}

export function renderOwnedGroup(group: OwnedGroupData): string {
  const total = group.rows.length ? `<span class="accounts-group-total">${wholeMoney(group.total)}</span>` : "";
  return `<section class="card owned-group" id="${OWNED_GROUP_ID}" data-testid="owned-group" aria-labelledby="owned-title">
      <div class="owned-head">
        <h2 id="owned-title" class="owned-title">Owned <span class="accounts-group-count">${group.rows.length}</span></h2>
        ${total}
        <button type="button" class="btn btn-secondary btn-sm" data-action="owned-add" aria-expanded="false" data-testid="owned-add">Add something you own</button>
      </div>
      ${renderAddForm(group)}
      ${renderBody(group)}
    </section>`;
}

export function getOwnedGroupStyles(): string {
  return `
    .owned-group { padding: 0; min-width: 0; }
    .owned-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-3) var(--space-4); }
    .owned-title { margin: 0; font-size: var(--text-base); }
    .owned-head .accounts-group-total { margin-left: auto; font-weight: 700; }
    .owned-head .btn { min-height: var(--target-min); }
    .owned-empty { margin: 0; padding: 0 var(--space-4) var(--space-3); color: var(--text-muted); }
    .owned-rows { list-style: none; margin: 0; padding: 0; }
    .owned-row {
      display: grid;
      grid-template-columns: var(--txn-row-icon-size, 40px) minmax(0, 1fr) auto auto;
      grid-template-areas: "icon name value edit";
      align-items: center;
      gap: var(--space-1) var(--space-3);
      padding: var(--space-2) var(--space-4);
      border-top: 1px solid var(--border);
    }
    .owned-row .txn-row-icon { grid-area: icon; }
    .owned-row-name { grid-area: name; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .owned-row-name .account-row-title { overflow-wrap: anywhere; }
    .owned-row-address { font-size: var(--text-sm); color: var(--text-muted); overflow-wrap: anywhere; }
    .owned-row-address a { color: var(--accent); white-space: nowrap; }
    .owned-row-facts { font-size: var(--text-sm); color: var(--text-muted); overflow-wrap: anywhere; }
    .owned-row-facts a { color: var(--accent); }
    .owned-loan-groups { list-style: none; margin: 0; padding: 0; }
    .owned-loan-group { padding: var(--space-2) var(--space-4); border-top: 1px solid var(--border); font-size: var(--text-sm); overflow-wrap: anywhere; }
    .owned-loan-group a { color: var(--accent); }
    .owned-row-value { grid-area: value; text-align: right; font-weight: 700; white-space: nowrap; }
    .owned-row-edit { grid-area: edit; }
    .owned-row-edit .btn { min-height: var(--target-min); }
    .owned-row > .owned-form, .owned-row > .undo-notice { grid-column: 1 / -1; }
    .owned-row > .owned-rate { grid-column: 2 / -1; }
    .owned-rate { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: 0; font-size: var(--text-sm); min-width: 0; }
    .owned-rate-show { display: inline-flex; align-items: center; gap: 6px; min-height: var(--target-min); padding: 0 var(--space-3); border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
    .owned-rate-show:hover { border-color: var(--accent); }
    .owned-rate-show[hidden] { display: none; }
    .owned-rate-pencil { width: 14px; height: 14px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .owned-rate-edit { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-2); border: 1px solid var(--accent); border-radius: 8px; background: var(--surface); min-width: 0; }
    .owned-rate-edit[hidden] { display: none; }
    .owned-rate-edit label { font-weight: 700; }
    .owned-rate-input { box-sizing: border-box; width: 5.5rem; min-height: var(--target-min); }
    .owned-rate-unit { color: var(--text-muted); }
    .owned-field-hint { display: block; color: var(--text-muted); font-size: var(--text-xs); }
    .owned-rate-hint { flex-basis: 100%; margin: 0; color: var(--text-muted); font-size: var(--text-xs); }
    .owned-rate-error { flex-basis: 100%; }
    .owned-rate-error:empty { display: none; }
    .owned-rate-error .alert { margin: 0; }
    .owned-row.is-editing { background: var(--page-bg); }
    .owned-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-2) var(--space-3); min-width: 0; }
    .owned-form[hidden] { display: none; }
    .owned-add-form { padding: var(--space-2) var(--space-4) var(--space-3); border-top: 1px solid var(--border); background: var(--page-bg); }
    .owned-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-sm); font-weight: 700; min-width: 0; }
    .owned-field .form-input { box-sizing: border-box; min-height: var(--target-min); width: 9.5rem; font-weight: 400; }
    .owned-field.is-wide .form-input { width: 14rem; }
    .owned-new-loan { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-2) var(--space-3); flex: 1 1 100%; min-width: 0; }
    .owned-new-loan[hidden], .owned-field[hidden] { display: none; }
    .owned-payoff { flex: 1 1 100%; margin: 0; font-size: var(--text-sm); color: var(--text-muted); }
    .owned-payoff:empty { display: none; }
    .owned-field select.form-input { width: auto; max-width: 100%; }
    .owned-form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); flex: 1 1 100%; }
    .owned-form-actions .btn { min-height: var(--target-min); }
    .owned-form-actions .owned-remove { margin-left: auto; }
    @media (max-width: 767.98px) {
      .owned-row { grid-template-columns: 36px minmax(0, 1fr) auto; grid-template-areas: "icon name value" "icon name edit"; align-items: start; padding: var(--space-2) var(--space-3); }
      .owned-row .txn-row-icon { --txn-row-icon-size: 36px; }
      .owned-row-edit { justify-self: end; }
      .owned-row-edit .btn, .owned-head .btn, .owned-form-actions .btn, .owned-rate .btn, .owned-rate-show, .owned-rate-input { min-height: 44px; }
      .owned-head { padding: var(--space-3); }
      .owned-loan-group { padding: var(--space-2) var(--space-3); }
      .owned-add-form { padding: var(--space-2) var(--space-3) var(--space-3); }
      .owned-field { flex: 1 1 8rem; }
      .owned-field .form-input, .owned-field.is-wide .form-input, .owned-field select.form-input { width: 100%; }
      .owned-field.is-wide { flex-basis: 100%; }
    }
  `;
}
