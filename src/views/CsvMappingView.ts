import { escapeHtml, createButton, jsonAttr, plural } from "./BaseView";
import { DetectedMapping, ColumnRole, CsvColumnMapping } from "../models/CsvColumnMapping";
import { Account, AccountType, isClosed } from "../models/Account";
import type { AccountMatchReason, AccountMatchSuggestion } from "../models/AccountMatch";
import {
  ImportFlow,
  ImportStep,
  renderBackButton,
  renderCancelButton,
  renderFileTag,
  renderImportStep,
} from "./import/ImportSteps";

/** The column layout a mapping names, without the fields that only a stored one has */
export type ColumnLayout = Pick<
  CsvColumnMapping,
  | "date_column"
  | "date_format"
  | "description_columns"
  | "amount_column"
  | "debit_column"
  | "credit_column"
  | "type_indicator_column"
  | "invert_sign"
  | "category_column"
  | "balance_column"
  | "account_column"
>;

const NEW_ACCOUNT_TYPES: Array<[AccountType, string]> = [
  [AccountType.CASH, "cash"],
  [AccountType.CREDIT, "credit card"],
  [AccountType.INVESTMENT, "investment"],
];

/** The select's value that asks for a new account's name and type */
export const NEW_ACCOUNT_CHOICE = "new";

function newAccountFields(hidden: boolean): string {
  const typeOptions = NEW_ACCOUNT_TYPES.map(
    ([type, label]) => `<option value="${type}">${escapeHtml(label)}</option>`,
  ).join("");
  return `<div class="new-account-fields" data-testid="new-account-fields"${hidden ? " hidden" : ""}>
      <label for="new-account-name">New account's name</label>
      <input type="text" name="newAccountName" id="new-account-name" data-testid="new-account-name" placeholder="e.g., Chase Checking" />
      <label for="new-account-type">Type</label>
      <select name="newAccountType" id="new-account-type" data-testid="new-account-type">${typeOptions}</select>
    </div>`;
}

/** The Accounts step's one question: an account of yours, or a new one named here; a lone account is preselected */
export function generateAccountPicker(
  accounts: Pick<Account, "id" | "name" | "account_type" | "closed_on">[],
  selectedId?: number,
): string {
  const open = accounts.filter((a) => !isClosed(a));
  if (open.length === 0) {
    return `<div class="form-group" id="account-picker">${newAccountFields(false)}</div>`;
  }
  const selected = selectedId ?? (open.length === 1 ? open[0].id : undefined);
  // A closed account stays last, so its older history can still come in (#1977).
  const options = [...open, ...accounts.filter(isClosed)]
    .map(
      (a) =>
        `<option value="${a.id}"${a.id === selected ? " selected" : ""}>${escapeHtml(a.name)} (${escapeHtml(a.account_type)}${isClosed(a) ? ", closed" : ""})</option>`,
    )
    .join("");
  return `
    <div class="form-group" id="account-picker">
      <label for="account-select">Account</label>
      <select name="accountId" id="account-select" data-testid="account-select" data-change-action="import-account-choice">
        <option value="">Choose an account…</option>
        ${options}
        <option value="${NEW_ACCOUNT_CHOICE}">A new account…</option>
      </select>
      ${newAccountFields(true)}
    </div>`;
}

export interface AccountStepData {
  flow: ImportFlow;
  answered: ImportStep[];
  accounts: Pick<Account, "id" | "name" | "account_type" | "closed_on">[];
  selectedId?: number;
  error?: string;
}

/** Step 2 for a file of one account's rows: which account it is */
export function renderAccountStep(data: AccountStepData): string {
  const error = data.error
    ? `<div class="alert alert-error" role="alert" data-testid="import-account-error">${escapeHtml(data.error)}</div>`
    : "";
  const body = `
    ${renderFileTag(data.flow.filename)}
    <h2>Which account is this file for?</h2>
    <p class="import-step-hint">fi-fore keeps its columns for that account, so its next file skips this step.</p>
    ${error}
    <form class="import-account-form" data-testid="import-account-form"
      hx-post="/api/bank-import/step" hx-vals='{"to":"next"}' hx-target="closest .import-flow">
      ${generateAccountPicker(data.accounts, data.selectedId)}
      <div class="import-step-actions">
        ${renderBackButton(data.flow, "accounts")}
        ${renderCancelButton()}
        <button type="submit" class="btn btn-primary" data-testid="import-account-next">Next</button>
      </div>
    </form>`;
  return renderImportStep("accounts", data.answered, body, data.flow);
}

export interface AccountMatchStepData {
  flow: ImportFlow;
  answered: ImportStep[];
  values: AccountMatchSuggestion[];
  accounts: Pick<Account, "id" | "name" | "account_type" | "closed_on">[];
  /** The apply-mapping fields that reproduce the columns, so the match saves with them. */
  mappingFields: Record<string, string>;
  /** The kept layout whose remembered matches this step can forget. */
  rememberedMappingId?: number;
}

const TYPE_WORDS: Record<AccountType, string> = {
  [AccountType.CASH]: "cash account",
  [AccountType.CREDIT]: "credit card",
  [AccountType.INVESTMENT]: "investment account",
};

const REASON_TAGS: Record<AccountMatchReason, [string, string]> = {
  remembered: ["good", "Remembered"],
  "same-name": ["good", "Same name"],
  "only-of-type": ["info", "Your one"],
  none: ["attention", "No match"],
};

function suggestionTag(entry: AccountMatchSuggestion): string {
  const [tone, words] = REASON_TAGS[entry.reason];
  const said = entry.reason === "only-of-type" ? `${words} ${TYPE_WORDS[entry.type]}` : words;
  return `<span class="txn-row-tag is-${tone}" data-testid="account-match-reason">${said}</span>`;
}

// Your accounts first, open before closed; a closed one stays so its older rows can still come in (#1977).
function yourAccountOptions(accounts: AccountMatchStepData["accounts"], selectedId: number | undefined): string {
  const ordered = [...accounts.filter((a) => !isClosed(a)), ...accounts.filter(isClosed)];
  return ordered
    .map((a) => `<option value="${a.id}"${a.id === selectedId ? " selected" : ""}>${escapeHtml(a.name)}${isClosed(a) ? " (closed)" : ""}</option>`)
    .join("");
}

function createOptions(entry: AccountMatchSuggestion): string {
  // A blank Account cell has no name to create an account from.
  if (!entry.value) return "";
  const preselect = entry.reason === "none" ? entry.type : undefined;
  const options = NEW_ACCOUNT_TYPES.map(
    ([type, label]) => `<option value="new:${type}"${type === preselect ? " selected" : ""}>New ${label} account “${escapeHtml(entry.value)}”</option>`,
  ).join("");
  return `<optgroup label="Create">${options}</optgroup>`;
}

function matchSelect(entry: AccountMatchSuggestion, i: number, accounts: AccountMatchStepData["accounts"]): string {
  const label = entry.value ? escapeHtml(entry.value) : "(blank)";
  const yours = yourAccountOptions(accounts, entry.accountId);
  return `<select name="accountMatch_${i}" required data-testid="account-match-${i}" aria-label="Rows for ${label} go to">
      <option value="">Choose…</option>
      ${yours ? `<optgroup label="Your accounts">${yours}</optgroup>` : ""}
      ${createOptions(entry)}
    </select>`;
}

function rememberLine(rememberedMappingId: number | undefined): string {
  const forget = rememberedMappingId
    ? `<button type="button" class="btn btn-secondary btn-sm" data-testid="forget-matches"
        hx-post="/api/bank-import/forget-matches" hx-vals='${jsonAttr({ mappingId: String(rememberedMappingId) })}'
        hx-target="closest .import-flow">Forget these matches</button>`
    : "";
  return `<div class="import-match-remember">
      <label><input type="checkbox" name="rememberMatches" value="on" checked data-testid="remember-matches" /> Remember these for the next file with these accounts</label>
      ${forget}
    </div>`;
}

/** Step 2 for a file whose Account column names several: where each one's rows go, a suggestion picked for each (#2474) */
export function renderAccountMatchStep(data: AccountMatchStepData): string {
  const hidden = Object.entries(data.mappingFields)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`)
    .join("");
  const matched = data.values.filter((v) => v.accountId).length;
  const lead = matched > 0 ? `fi-fore matched ${matched} of ${data.values.length}. Check them, then pick for the rest.` : "Pick an account of yours for each, or a new one.";
  const offersNew = data.values.some((v) => v.reason === "none" && v.value);
  const rows = data.values
    .map((entry, i) => `<li class="import-match-row">
        <input type="hidden" name="accountValue_${i}" value="${escapeHtml(entry.value)}" />
        <span class="import-match-value">${entry.value ? escapeHtml(entry.value) : "<em>(blank)</em>"}</span>
        <span class="import-match-arrow" aria-hidden="true">→</span>
        <span class="import-match-choice">${matchSelect(entry, i, data.accounts)}${suggestionTag(entry)}</span>
      </li>`)
    .join("");
  const body = `
    ${renderFileTag(data.flow.filename, plural(data.values.length, "account", "accounts"))}
    <h2>Where does each account in the file go?</h2>
    <p class="import-step-hint">${lead}${offersNew ? " A new account is added only when you import." : ""}</p>
    <form class="account-match-form" data-testid="account-match-form"
      hx-post="/api/bank-import/apply-mapping" hx-target="closest .import-flow">
      ${hidden}
      <input type="hidden" name="accountValueCount" value="${data.values.length}" />
      <ul class="import-match-list">${rows}</ul>
      ${rememberLine(data.rememberedMappingId)}
      <div class="import-step-actions">
        ${renderBackButton(data.flow, "accounts")}
        ${renderCancelButton()}
        <button type="submit" class="btn btn-primary" data-testid="account-match-next">Next</button>
      </div>
    </form>`;
  return renderImportStep("accounts", data.answered, body, data.flow);
}

/** Back on step 1 with the file still in hand: go on with it, or choose another */
export function renderFileKeptStep(flow: ImportFlow): string {
  const body = `
    ${renderFileTag(flow.filename)}
    <p>This file is still here. Go on with it, or choose another.</p>
    <div class="import-step-actions">
      <button type="button" class="btn btn-primary" data-testid="import-file-next"
        hx-post="/api/bank-import/step" hx-vals='{"to":"resume"}' hx-target="closest .import-flow">Next</button>
      <button type="button" class="btn btn-secondary" data-action="import-another" data-testid="import-choose-another">Choose another file</button>
    </div>`;
  return renderImportStep("file", [], body, flow);
}

const MONEY_ROLES: ColumnRole[] = ["amount", "debit", "credit", "balance"];

const ROLE_LABELS: Record<ColumnRole, string> = {
  date: "Date",
  account: "Account",
  description: "Description",
  amount: "Amount",
  debit: "Debit",
  credit: "Credit",
  type_indicator: "Debit/credit type",
  category: "Category",
  balance: "Balance",
  reference: "Reference",
  skip: "Skip",
};

export function rolesFromMapping(mapping: ColumnLayout): Map<number, ColumnRole> {
  const roles = new Map<number, ColumnRole>([[mapping.date_column, "date"]]);
  for (const i of mapping.description_columns) roles.set(i, "description");
  const optional: Array<[number | null | undefined, ColumnRole]> = [
    [mapping.amount_column, "amount"],
    [mapping.debit_column, "debit"],
    [mapping.credit_column, "credit"],
    [mapping.type_indicator_column, "type_indicator"],
    [mapping.category_column, "category"],
    [mapping.balance_column, "balance"],
    [mapping.account_column, "account"],
  ];
  for (const [index, role] of optional) {
    if (index != null) roles.set(index, role);
  }
  return roles;
}

/** "Transaction Date (MM/DD/YYYY) · Description · Amount, saved for Rewards Card": the columns on one line */
export function describeColumns(mapping: ColumnLayout, headerRow: string[] | null, savedFor?: string): string {
  const labels = [...rolesFromMapping(mapping)]
    .sort(([a], [b]) => a - b)
    .map(([index, role]) => {
      const name = headerRow?.[index]?.trim() || ROLE_LABELS[role];
      if (role === "date") return `${name} (${mapping.date_format})`;
      if (role === "amount" && mapping.invert_sign) return `${name} (signs flipped)`;
      return name;
    });
  const saved = savedFor ? `, saved for ${savedFor}` : "";
  return `${labels.join(" · ")}${saved}`;
}

export interface ColumnsStepData {
  flow: ImportFlow;
  answered: ImportStep[];
  detected: DetectedMapping;
  accountId: number;
  accountName: string;
  /** The layout the editor opens on: the saved one, else detection's. */
  layout?: ColumnLayout;
  /** A stored layout this step can forget. */
  savedMappingId?: number;
  error?: string;
}

const DATE_FORMATS = [
  "YYYY-MM-DD",
  "YYYY/MM/DD",
  "MM/DD/YYYY",
  "MM-DD-YYYY",
  "DD/MM/YYYY",
  "DD-MM-YYYY",
  "M/D/YYYY",
  "M/D/YY",
];

const ROLE_ORDER: ColumnRole[] = [
  "date",
  "account",
  "description",
  "amount",
  "debit",
  "credit",
  "type_indicator",
  "category",
  "balance",
  "reference",
  "skip",
];

function headerCells(detected: DetectedMapping, roles: Map<number, ColumnRole> | null, columnCount: number): string {
  return Array.from({ length: columnCount }, (_, i) => {
    const detectedRole = detected.columns.find((c) => c.index === i)?.role || "skip";
    const currentRole = roles ? roles.get(i) ?? "skip" : detectedRole;
    const options = ROLE_ORDER.map(
      (r) => `<option value="${r}" ${r === currentRole ? "selected" : ""}>${ROLE_LABELS[r]}</option>`,
    ).join("");
    const headerLabel = detected.headerRow ? `<div class="header-label">${escapeHtml(detected.headerRow[i])}</div>` : "";
    const amountClass = MONEY_ROLES.includes(currentRole) ? ' class="amount"' : "";
    return `<th${amountClass}>
      ${headerLabel}
      <select name="role_${i}" class="column-role-select" data-testid="role-select-${i}"
        aria-label="${escapeHtml(`What column ${i + 1}${detected.headerRow?.[i] ? `, ${detected.headerRow[i]},` : ""} holds`)}"
        data-detected-role="${detectedRole}"
        data-change-action="import-align-money-column" data-column="${i}">
        ${options}
      </select>
    </th>`;
  }).join("");
}

function sampleRowsHtml(detected: DetectedMapping, roles: Map<number, ColumnRole> | null): string {
  const moneyColumns = new Set(
    (roles ? [...roles].map(([index, role]) => ({ index, role })) : detected.columns)
      .filter((c) => MONEY_ROLES.includes(c.role))
      .map((c) => c.index),
  );
  return detected.sampleRows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, i) => (moneyColumns.has(i) ? `<td class="amount">${escapeHtml(cell)}</td>` : `<td>${escapeHtml(cell)}</td>`))
          .join("")}</tr>`,
    )
    .join("");
}

function forgetButton(savedMappingId: number | undefined): string {
  if (!savedMappingId) return "";
  return `<button type="button" class="btn btn-secondary" data-testid="forget-mapping"
      hx-post="/api/bank-import/forget-mapping" hx-vals='${jsonAttr({ mappingId: String(savedMappingId) })}'
      hx-target="closest .import-flow">Forget these columns</button>`;
}

/** Step 3: what each column holds, opened on Change or when fi-fore can't tell */
export function renderColumnsStep(data: ColumnsStepData): string {
  const { detected, layout } = data;
  const roles = layout ? rolesFromMapping(layout) : null;
  const columnCount = detected.sampleRows[0]?.length || 0;
  const currentDateFormat = layout?.date_format ?? detected.dateFormat;
  const currentInvert = layout?.invert_sign ?? detected.invertSign;
  const dateFormatOptions = DATE_FORMATS.map(
    (f) => `<option value="${f}" ${f === currentDateFormat ? "selected" : ""}>${f}</option>`,
  ).join("");
  const error = data.error ? `<div class="alert alert-error" role="alert" data-testid="mapping-preview-error">${escapeHtml(data.error)}</div>` : "";
  const historyInput = data.flow.historyAccountId
    ? `<input type="hidden" name="historyAccountId" value="${data.flow.historyAccountId}" />`
    : "";
  const body = `
    ${renderFileTag(data.flow.filename, data.accountName ? `for ${data.accountName}` : "")}
    <h2>What does each column hold?</h2>
    <p class="import-step-hint">fi-fore filled in its best guess from the headers.</p>
    ${error}
    <form id="mapping-form" class="mapping-editor" data-testid="mapping-editor"
      hx-post="/api/bank-import/apply-mapping" hx-target="closest .import-flow">
      <input type="hidden" name="accountId" value="${data.accountId || ""}" />
      <input type="hidden" name="accountName" value="${escapeHtml(data.accountName)}" />
      <input type="hidden" name="columnCount" value="${columnCount}" />
      <input type="hidden" name="csvSessionId" value="${escapeHtml(data.flow.sessionId)}" />
      ${historyInput}
      <div class="mapping-table-container">
        <table class="data-table mapping-table import-table" data-money-roles="${MONEY_ROLES.join(" ")}">
          <thead><tr>${headerCells(detected, roles, columnCount)}</tr></thead>
          <tbody>${sampleRowsHtml(detected, roles)}</tbody>
        </table>
      </div>
      <div class="mapping-options">
        <div class="form-group">
          <label for="date-format">Date format</label>
          <select name="dateFormat" id="date-format" data-testid="date-format-select" data-detected-value="${detected.dateFormat}">
            ${dateFormatOptions}
          </select>
        </div>
        <div class="form-group">
          <label>
            <input type="checkbox" name="invertSign" ${currentInvert ? "checked" : ""} data-detected="${detected.invertSign ? "true" : "false"}" data-testid="invert-sign" />
            Flip amount signs (for statements that list charges as positive)
          </label>
        </div>
      </div>
      <div class="import-step-actions">
        ${renderBackButton(data.flow, "columns")}
        ${renderCancelButton()}
        ${createButton("Next", "primary", { type: "submit", id: "apply-mapping-btn" }, true)}
        ${layout ? `<button type="button" class="btn btn-secondary" data-action="import-revert-detection" data-testid="revert-detection">Use auto-detected columns</button>` : ""}
        ${forgetButton(data.savedMappingId)}
      </div>
    </form>`;
  return renderImportStep("columns", data.answered, body, data.flow);
}

export function getMappingStyles(): string {
  return `
    .import-step-hint { color: var(--text-muted); }
    .mapping-table-container { overflow-x: auto; }
    .import-table th, .import-table td { text-align: left; }
    .import-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
    .mapping-table th { vertical-align: top; min-width: 120px; }
    .header-label { font-size: var(--text-xs); color: var(--text-muted); margin-bottom: var(--space-1); font-weight: normal; }
    .column-role-select { width: 100%; padding: var(--space-1); font-size: var(--text-sm); }
    .mapping-options {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-4);
      padding: var(--space-3);
      background: var(--surface-sunken);
      border-radius: 8px;
    }
    .form-hint { display: block; color: var(--text-muted); font-size: var(--text-sm); margin-top: var(--space-1); }
    .new-account-fields { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-2); align-items: center; margin-top: var(--space-2); }
    .new-account-fields[hidden] { display: none; }
    .import-match-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
    .import-match-row {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) auto minmax(0, 1.4fr);
      gap: var(--space-2) var(--space-3);
      align-items: center;
      padding: var(--space-2) 0;
      border-top: 1px solid var(--border);
    }
    .import-match-value { overflow-wrap: anywhere; }
    .import-match-choice { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); min-width: 0; }
    .import-match-row select { width: 100%; min-width: 0; }
    .import-match-remember { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-3) 0; border-top: 1px solid var(--border); }
    .import-match-remember label { display: inline-flex; align-items: center; gap: var(--space-2); }
    @media (max-width: 767.98px) {
      .import-match-row { grid-template-columns: minmax(0, 1fr); }
      .import-match-arrow { display: none; }
      .import-match-row select, .new-account-fields input, .new-account-fields select { min-height: 44px; }
      .import-match-remember label { min-height: 44px; }
      .import-match-remember .btn { min-height: 44px; }
      .new-account-fields { grid-template-columns: minmax(0, 1fr); }
    }
  `;
}
