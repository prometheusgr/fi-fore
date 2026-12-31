import { escapeHtml } from "../../BaseView";
import { createModal } from "../../components/Modal";
import { renderRowIcon } from "../../components/RowIcons";

const FIND_MATCH = `${renderRowIcon("link")} Find Match`;
// Compact rows keep a short word; the accessible name still says Find Match.
const MATCH_SHORT = `${renderRowIcon("link")} Match`;

/** Only an occurrence delayed in carries its month; a month's own occurrence is the default. */
export function occurrenceAttribute(delayedFrom?: string): string {
  return delayedFrom ? ` data-occurrence-month="${escapeHtml(delayedFrom)}"` : "";
}

/** Element-id suffix for one occurrence's controls; the month's own row keeps the bare forecast id */
export function forecastRowKey(forecastId: number, delayedFrom?: string): string {
  return `${forecastId}${delayedFrom ? `-${escapeHtml(delayedFrom)}` : ""}`;
}

function matchDisplayId(forecastId: number, delayedFrom?: string): string {
  return `match-display-f-${forecastRowKey(forecastId, delayedFrom)}`;
}

function findMatchClasses(primary: boolean): string {
  return `btn btn-sm ${primary ? "btn-primary" : "btn-secondary"} btn-find-match`;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Wraps one plan item's row actions; the match dialog reads the amount and name from it and Delay/Cancel hide `match-display-f-*` while their form is open */
export function forecastMatchContainer(
  forecastId: number,
  delayedFrom: string | undefined,
  forecastAmount: number | undefined,
  forecastNotes: string | undefined,
  inner: string,
): string {
  return `
    <div class="manual-match-container"
         data-source-amount="${forecastAmount || 0}"
         data-source-desc="${escapeAttribute(forecastNotes || "")}">
      <div class="manual-match-display" id="${matchDisplayId(forecastId, delayedFrom)}">${inner}</div>
    </div>
  `;
}

/** Generates manual match controls for a forecast item */
export function generateForecastMatchControls(
  forecastId: number,
  month: string,
  forecastAmount?: number,
  forecastNotes?: string,
  delayedFrom?: string,
  findMatchPrimary: boolean = false,
): string {
  return forecastMatchContainer(
    forecastId,
    delayedFrom,
    forecastAmount,
    forecastNotes,
    `
        <button type="button" class="${findMatchClasses(findMatchPrimary)}"
                data-action="open-match-modal" data-match-type="forecast"
                data-item-id="${forecastId}" data-month="${escapeHtml(month)}"${occurrenceAttribute(delayedFrom)}
                title="Find matching transaction">
          ${FIND_MATCH}
        </button>
      `,
  );
}

/** The transaction a Create Forecast action pre-fills the forecast modal from and matches to. */
export interface CreateForecastSource {
  transaction_id: number;
  category: string;
  amount: number;
  description: string;
  date?: string; // YYYY-MM-DD; defaults the occurrence month
  account_type?: string;
}

/** The attributes Create plan item carries; reconciliation-controller.js opens the forecast modal from data-transaction */
export function createForecastAttributes(source: CreateForecastSource, testId: string = "create-forecast"): string {
  const { transaction_id, category, amount, description, date, account_type } = source;
  const transactionJson = JSON.stringify({
    transaction_id,
    category,
    amount,
    description,
    date,
    account_type,
  });
  return `data-action="create-forecast" data-testid="${testId}" data-transaction="${escapeHtml(transactionJson)}"`;
}

export function generateCreateForecastButton(
  source: CreateForecastSource,
  compact: boolean = false,
  testId: string = "create-forecast",
): string {
  return `
        <button type="button" class="${compact ? "btn btn-sm btn-secondary btn-create-forecast-icon" : "btn btn-sm btn-secondary btn-create-forecast"}"
                ${createForecastAttributes(source, testId)}
                title="Create a plan item from this transaction and match it"${compact ? ' aria-label="Create plan item"' : ""}>
          ${renderRowIcon("plus")} ${compact ? "Plan item" : "Create plan item"}
        </button>
      `;
}

/** Generates manual match controls for a transaction item */
export function generateTransactionMatchControls(
  transactionId: number,
  month: string,
  createForecastSource?: CreateForecastSource,
  compact: boolean = false,
  transactionAmount?: number,
  transactionDescription?: string,
): string {
  const matchButtonClass = compact
    ? "btn btn-sm btn-primary btn-show-match-options-icon"
    : findMatchClasses(true);
  const matchButtonText = compact ? MATCH_SHORT : FIND_MATCH;

  const createForecastButton = createForecastSource
    ? generateCreateForecastButton(createForecastSource, compact)
    : "";

  const escapedDesc = (transactionDescription || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `
    <div class="manual-match-container"
         data-source-amount="${transactionAmount || 0}"
         data-source-desc="${escapedDesc}">
      <div class="manual-match-display" id="match-display-t-${transactionId}">
        <button type="button" class="${matchButtonClass}"
                data-action="open-match-modal" data-match-type="transaction"
                data-item-id="${transactionId}" data-month="${escapeHtml(month)}"
                title="Match to plan item"${compact ? ' aria-label="Find Match"' : ""}>
          ${matchButtonText}
        </button>
        ${createForecastButton}
      </div>
    </div>
  `;
}

/** Generates the match control for a missed forecast */
export function generateMissedForecastMatchControls(
  forecastId: number,
  month: string,
  forecastAmount?: number,
  forecastNotes?: string,
  delayedFrom?: string,
): string {
  const escapedNotes = (forecastNotes || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `
    <div class="manual-match-container"
         data-source-amount="${forecastAmount || 0}"
         data-source-desc="${escapedNotes}">
      <div class="manual-match-display" id="${matchDisplayId(forecastId, delayedFrom)}">
        <button type="button" class="btn btn-sm btn-primary btn-show-match-options-icon"
                data-action="open-match-modal" data-match-type="forecast"
                data-item-id="${forecastId}" data-month="${escapeHtml(month)}"${occurrenceAttribute(delayedFrom)}
                title="Match to transaction" aria-label="Find Match">
          ${MATCH_SHORT}
        </button>
      </div>
    </div>
  `;
}

/** Generates the shared match modal HTML (render once per page) */
export function generateMatchModal(): string {
  return createModal({
    id: "match-modal",
    title: "Find Match",
    size: "large",
    showCloseButton: true,
    submitButtonText: "Match",
    submitAttributes: { "data-action": "confirm-modal-match", "data-testid": "match-modal-submit" },
    cancelAttributes: { "data-action": "close-match-modal" },
    attributes: { "data-testid": "match-modal" },
    content: `
      <div class="match-modal-body">
        <span id="match-modal-record-type" class="badge match-record-badge" data-testid="match-modal-record-type"></span>
        <div class="match-modal-picker" data-testid="match-modal-picker">
          <div class="match-modal-month-nav">
            <button type="button" class="btn btn-secondary btn-sm btn-modal-month-prev" data-action="match-modal-month" data-offset="-1" title="Previous month" aria-label="Previous month">◀</button>
            <span id="match-modal-month-label" class="match-modal-month-label"></span>
            <button type="button" class="btn btn-secondary btn-sm btn-modal-month-next" data-action="match-modal-month" data-offset="1" title="Next month" aria-label="Next month">▶</button>
          </div>
          <p id="match-modal-forecast-month" class="match-modal-forecast-month" data-testid="match-modal-forecast-month"></p>
          <p id="match-modal-warning" class="match-modal-warning" data-testid="match-modal-warning" role="status" hidden></p>
          <select id="match-modal-select" class="match-modal-select" size="12" aria-label="Matches">
            <option value="">Loading...</option>
          </select>
        </div>
        <fieldset class="match-modal-alignment" data-testid="match-modal-alignment" hidden></fieldset>
      </div>
    `,
  });
}
