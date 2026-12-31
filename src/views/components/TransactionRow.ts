/** One row for a transaction or a plan line, on every list (docs/TRANSACTION_ROW_SPEC.md); Days › Reviewed, Needs Review and Transactions */

import type {
  ForecastItemWithMatch,
  MatchSuggestion,
  PastCharge,
  TransactionWithMatch,
} from "../../models/Reconciliation";
import { planItemLabel, planItemTitle } from "../../models/Forecast";
import type { CategoryWithPath } from "../../models/Category";
import type { BucketOption, BucketPickerContext, BucketScope } from "../../models/BudgetRule";
import { generateCategoryOptions } from "./CategoryDropdown";
import { escapeHtml, formatDate, formatMoney, getAmountClass, jsonAttr } from "../BaseView";
import { formatMonthDisplay, formatShortDate } from "../../utils/dateUtils";
import { frequencyLabel } from "../../utils/forecastApplicability";
import { assumedBucketTitle, getDelayedFromBadge, getRuleBadge, getSuggestedBadge } from "./Badges";
import { occurrenceAttribute } from "../reconciliation/shared/ManualMatchControls";
import { noPlanActions, planActions } from "../reconciliation/shared/ReviewRowActions";
import type { OffAmountSurprise } from "../../services/SurpriseService";
import { getConfidenceClass, getConfidenceStars } from "../helpers/MatchHelpers";
import { previousCategory } from "../helpers/CategoryHelpers";
import { bucketColor } from "./BucketColor";
import { categoryIconFor, renderRowIcon, type RowIconName } from "./RowIcons";
import { categoryBucketUrl } from "../../models/CategoriesPage";
import { isUncategorized } from "../../utils/CategoryClassificationUtils";


export type TransactionRowSurface = "reviewed" | "needs-review" | "transactions";

export interface TransactionRowOptions {
  surface: TransactionRowSurface;
  month: string;
  /** Starts hidden behind its list's Show N more (#2557) */
  hidden?: boolean;
}

/** A Needs Review group's say on a bank row (#2338): a why after the description, or Match suggested's compare in its place (#2383) */
export type BankRowReview = { actions: string } & ({ why?: string; compare?: never } | { compare: string; why?: never });

/** What a plan line on Needs Review shows beside itself: its top match and its past charges */
export interface PlanRowExtras {
  suggestion?: MatchSuggestion;
  suggested?: boolean;
  pastCharges?: PastCharge[];
}

type ReviewedHowFields = Pick<ForecastItemWithMatch, "is_matched" | "delayed_from" | "actual_amount"> & {
  forecasted_amount?: number;
};

// Signed in the plan's direction, as Off-amount reads it, so a refund on an expense plan reads below it.
function planGap(planned: number, actual: number): number {
  return Math.round((actual - planned) * Math.sign(planned) * 100) / 100;
}

function matchedWords(item: ReviewedHowFields): string {
  if (item.forecasted_amount === undefined || item.actual_amount === undefined) return "Matched";
  const gap = planGap(item.forecasted_amount, item.actual_amount);
  if (gap === 0) return "Matched";
  return `Matched, accepted ${formatMoney(Math.abs(gap))} ${gap > 0 ? "above" : "below"} plan`;
}

/** How a reviewed row got reviewed, derived from what is stored: a matched plan line is reviewed only by Accept (#1428) */
export function reviewedHowWords(item: ReviewedHowFields): string {
  const how = item.is_matched ? matchedWords(item) : "Marked reviewed";
  return item.delayed_from ? `Delayed in from ${formatMonthDisplay(item.delayed_from)} · ${how}` : how;
}

export function chip(fact: string, label: string, body: string, icon?: RowIconName): string {
  const lead = icon ? renderRowIcon(icon) : "";
  return `<span class="txn-row-chip" data-fact="${fact}">${lead}<span class="sr-only">${label}: </span>${body}</span>`;
}

export function accountText(account: string | undefined, type: string | undefined): string {
  const typeLabel = type ? `${type.charAt(0).toUpperCase()}${type.slice(1).toLowerCase()}` : "";
  return [account, typeLabel].filter(Boolean).join(" · ");
}

function pencil(field: string, description: string): string {
  const name = escapeHtml(`Change ${field} of ${description}`);
  return `<button type="button" class="txn-row-pencil" data-action="txn-row-edit" data-field="${field}"
              data-testid="transaction-${field}-button" aria-label="${name}">✏️</button>`;
}

export function categoryChip(t: TransactionWithMatch, editable = true): string {
  const was = previousCategory(t.original_category, t.category);
  return chip(
    "category",
    "Category",
    `<span class="txn-row-value">${escapeHtml(t.category)}</span>` +
      (t.category_source === "rule" ? ` ${getRuleBadge()}` : "") +
      (was ? ` <span class="txn-row-was">was: ${escapeHtml(was)}</span>` : "") +
      (editable ? pencil("category", t.description) : ""),
    "tag",
  );
}

// The dot takes its color from the row's --row-bucket, so no row repeats an inline style.
const BUCKET_DOT = `<span class="txn-row-bucket-dot" aria-hidden="true"></span>`;

function planBucketChip(bucket: string | undefined): string {
  if (!bucket) return "";
  return chip("bucket", "Bucket", `${BUCKET_DOT}<span class="txn-row-value">${escapeHtml(bucket)}</span>`);
}

// Says when the bucket isn't the user's own choice for the category (#2424).
function bucketSourceNote(t: TransactionWithMatch): string {
  const bucket = t.effective_rule_category_name ?? "";
  if (t.effective_rule_category_source === "account") {
    return ` <span class="txn-row-bucket-source" title="${escapeHtml(`Every charge on this account counts toward ${bucket}, the account's default.`)}">· from account</span>`;
  }
  if (t.effective_rule_category_assumed) {
    return ` <span class="txn-row-bucket-source" title="${escapeHtml(assumedBucketTitle(bucket))}">· assumed</span>`;
  }
  return "";
}

// Transactions links a categorized charge's No bucket to its category's row on Categories (#1308).
function noBucket(t: TransactionWithMatch, linkCategory: boolean): string {
  if (!linkCategory || isUncategorized(t.category)) return `<span class="txn-row-value is-unset">No bucket</span>`;
  const href = escapeHtml(categoryBucketUrl(t.category));
  return `<a class="txn-row-value is-unset" data-testid="txn-row-bucket-link" href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true">No bucket</a>`;
}

export function bucketChip(t: TransactionWithMatch, linkCategory = false, editable = true): string {
  const value = t.effective_rule_category_name
    ? `${BUCKET_DOT}<span class="txn-row-value">${escapeHtml(t.effective_rule_category_name)}</span>${bucketSourceNote(t)}`
    : noBucket(t, linkCategory);
  const override = t.rule_category_override_id ? ` <span class="txn-row-override">Override</span>` : "";
  return chip("bucket", "Bucket", value + override + (editable ? pencil("bucket", t.description) : ""));
}

// A compared row already reads its date and account on the charge line.
export function bankFacts(t: TransactionWithMatch, compared = false, linkCategory = false): string {
  const account = accountText(t.account, t.account_type);
  return [
    compared ? "" : chip("date", "Date", escapeHtml(formatShortDate(t.date)), "calendar"),
    account && !compared ? chip("account", "Account", escapeHtml(account), "bank") : "",
    categoryChip(t),
    bucketChip(t, linkCategory),
    t.notes ? chip("note", "Note", escapeHtml(t.notes), "mail") : "",
  ].join("");
}

function planFacts(f: ForecastItemWithMatch): string {
  return [
    chip("frequency", "Frequency", escapeHtml(frequencyLabel(f))),
    f.account_type ? chip("account", "Account", escapeHtml(accountText(undefined, f.account_type)), "bank") : "",
    planBucketChip(f.effective_rule_category_name),
  ].join("");
}

function planMatchText(f: ForecastItemWithMatch): string {
  if (!f.is_matched) return "No match";
  const parts = [
    f.transaction_date ? formatShortDate(f.transaction_date) : "",
    f.transaction_description ?? "",
    f.actual_amount !== undefined ? formatMoney(f.actual_amount) : "",
    f.transaction_account ?? "",
  ].filter(Boolean);
  return `Matched to ${parts.join(" · ")}`;
}

function bankMatchText(t: TransactionWithMatch): string {
  if (!t.is_matched) return "No plan item";
  return t.forecasted_amount !== undefined ? `Matched (plan ${formatMoney(t.forecasted_amount)})` : "Matched";
}

const SKIPS_REVIEW_WORDS = "Its account skips Needs Review";

function returnButton(idAttributes: string, month: string): string {
  return `<button type="button" class="btn btn-secondary btn-sm" data-action="unmark-reviewed"
          ${idAttributes} data-month="${escapeHtml(month)}">Return to Needs Review</button>`;
}

function reviewedState(match: string, how: string): string {
  return `<span data-testid="txn-row-match">${escapeHtml(match)}</span>
          <span class="txn-row-sep" aria-hidden="true">·</span>
          <span data-testid="txn-row-reviewed-how">${escapeHtml(how)}</span>`;
}

export interface RowParts {
  kind: "bank" | "plan";
  idAttributes: string;
  // Plan items' page lays the shared row out as its own surface (#2462).
  options: { surface: TransactionRowSurface | "plan"; month: string };
  gutter?: string;
  category: string;
  bucket?: string;
  bucketColor?: string;
  desc: string;
  amount: string;
  primary?: string;
  facts: string;
  state: string;
  actions: string;
  after?: string;
  /** More attributes on the row itself, such as the Transactions page's highlight */
  attributes?: string;
}

// Needs Review's own names for its two kinds of row, kept so its selectors read the same.
const NEEDS_REVIEW_CLASS = { bank: "unmatched-transaction-row", plan: "unmatched-forecast-row" };

function rowClass(p: RowParts): string {
  const classes = ["txn-row"];
  if (p.gutter) classes.push("has-gutter");
  if (p.options.surface === "needs-review") classes.push(NEEDS_REVIEW_CLASS[p.kind]);
  return classes.join(" ");
}

function categoryIcon(category: string): string {
  return `<span class="txn-row-icon" data-testid="txn-row-icon" aria-hidden="true">${renderRowIcon(categoryIconFor(category))}</span>`;
}

const OTHER_BUCKET = "var(--bucket-other)";

// A row with no bucket takes the neutral token; its glyph is --text-muted, as Other's grey is under 3:1 on its own tint.
function bucketStyle(bucket: string | undefined, color: string | undefined): string {
  const token = bucket ? bucketColor(bucket, color) : OTHER_BUCKET;
  return token === OTHER_BUCKET ? `--row-bucket: ${token}; --row-glyph: var(--text-muted)` : `--row-bucket: ${token}`;
}

// One line per row: the indent a template literal carries is bytes on every row of a long month (#592).
export function renderRow(p: RowParts): string {
  const gutter = p.gutter ? `<span class="txn-row-gutter">${p.gutter}</span>` : "";
  const state = p.state ? `<span class="txn-row-state-text">${p.state}</span>` : "";
  const open = `<li class="${rowClass(p)}" data-testid="txn-row" data-kind="${p.kind}" ${p.idAttributes} data-category="${escapeHtml(p.category ?? "")}" data-surface="${p.options.surface}" data-month="${escapeHtml(p.options.month)}"${p.attributes ?? ""} style="${bucketStyle(p.bucket, p.bucketColor)}">`;
  const primary = p.primary ?? `<div class="txn-row-primary"><span class="txn-row-desc">${p.desc}</span>${p.amount}</div>`;
  const facts = `<div class="txn-row-facts" data-testid="txn-row-facts">${p.facts}</div>`;
  const stateLine = `<div class="txn-row-state" data-testid="txn-row-state">${state}<span class="txn-row-actions">${p.actions}</span></div>`;
  return `${open}${gutter}${categoryIcon(p.category)}<div class="txn-row-body">${primary}${facts}${stateLine}${p.after ?? ""}</div></li>`;
}

function bankCheckbox(t: TransactionWithMatch): string {
  return `<input type="checkbox" class="transaction-checkbox" data-transaction-id="${t.transaction_id}"
                 aria-label="${escapeHtml(`Select ${t.description}`)}">`;
}

/** Muted words after the description; an arrow is read as the word before it */
export function rowWhy(text: string, arrow?: { glyph: string; words: string }): string {
  const lead = arrow ? `<span aria-hidden="true">${arrow.glyph} </span><span class="sr-only">${arrow.words} </span>` : "";
  return ` <span class="txn-row-why">${lead}${escapeHtml(text)}</span>`;
}

// A Skip Needs Review account's row is reviewed by its account, so there is nothing to return (#2686).
function bankReviewed(t: TransactionWithMatch, idAttributes: string, month: string): { state: string; actions: string } {
  if (t.account_auto_reconcile) return { state: reviewedState(bankMatchText(t), SKIPS_REVIEW_WORDS), actions: "" };
  const how = reviewedHowWords({ ...t, delayed_from: undefined, actual_amount: t.amount });
  return { state: reviewedState(bankMatchText(t), how), actions: returnButton(idAttributes, month) };
}

export function renderBankRow(t: TransactionWithMatch, options: TransactionRowOptions, review?: BankRowReview): string {
  const idAttributes = `data-transaction-id="${t.transaction_id}"`;
  const onReview = options.surface === "needs-review";
  const reviewed = onReview ? undefined : bankReviewed(t, idAttributes, options.month);
  return renderRow({
    kind: "bank",
    idAttributes,
    options,
    gutter: onReview ? bankCheckbox(t) : undefined,
    category: t.category,
    bucket: t.effective_rule_category_name,
    bucketColor: t.effective_rule_category_color,
    desc: escapeHtml(t.description) + (review?.why ?? ""),
    amount: `<span class="txn-row-amount ${getAmountClass(t.amount)}">${formatMoney(t.amount)}</span>`,
    primary: review?.compare,
    facts: bankFacts(t, Boolean(review?.compare)),
    state: reviewed?.state ?? "",
    actions: reviewed ? reviewed.actions : (review?.actions ?? noPlanActions(t, options.month)),
    attributes: options.hidden ? " hidden" : undefined,
  });
}

function offAmountFacts(s: OffAmountSurprise): string {
  return [
    s.date ? chip("date", "Date", escapeHtml(formatShortDate(s.date)), "calendar") : "",
    s.account ? chip("account", "Account", escapeHtml(s.account), "bank") : "",
    s.category ? chip("category", "Category", `<span class="txn-row-value">${escapeHtml(s.category)}</span>`, "tag") : "",
  ].join("");
}

/** A matched charge off its plan amount: the charge leads, the plan item it was matched to says why */
export function renderOffAmountRow(
  s: OffAmountSurprise,
  options: TransactionRowOptions,
  review: { why: string; figures: string },
  actions: string,
): string {
  return renderRow({
    kind: "plan",
    idAttributes: `data-forecast-id="${s.forecastId}"${occurrenceAttribute(s.delayedFrom)}`,
    options,
    category: s.category ?? "",
    desc: escapeHtml(s.description ?? s.label) + review.why,
    amount: `<span class="txn-row-amount off-amount-figures" data-testid="off-amount-figures"><span class="${getAmountClass(s.amount)}">${formatMoney(s.amount)}</span>${review.figures}</span>`,
    facts: offAmountFacts(s),
    state: "",
    actions,
  });
}

function planLabel(f: ForecastItemWithMatch, withDelay: boolean): string {
  const title = planItemTitle(f);
  const name = title
    ? `<span class="txn-row-name">${escapeHtml(title)}</span><small class="row-category">${escapeHtml(f.category)}</small>`
    : `<span class="txn-row-name">${escapeHtml(f.category)}</span>`;
  return withDelay && f.delayed_from ? `${name} ${getDelayedFromBadge(f.delayed_from)}` : name;
}

function forecastCheckbox(f: ForecastItemWithMatch): string {
  const label = planItemLabel(f);
  return `<input type="checkbox" class="forecast-checkbox" data-forecast-id="${f.forecast_id}"${occurrenceAttribute(
    f.delayed_from,
  )} aria-label="${escapeHtml(`Select ${label}`)}">`;
}

function topMatchText(s: MatchSuggestion, suggested: boolean): string {
  return `<span data-testid="txn-row-match" class="txn-row-top-match">
      Top match: ${escapeHtml(formatShortDate(s.transaction_date))} · ${escapeHtml(s.transaction_description)} ·
      <span class="txn-row-money">${formatMoney(s.transaction_amount)}</span>
      <span class="confidence-badge ${getConfidenceClass(s.confidence)}" title="${escapeHtml(s.reason)}">${getConfidenceStars(
        s.confidence,
      )} ${s.confidence}%</span>
      ${suggested ? getSuggestedBadge() : ""}
      <span class="top-match-diff">diff: ${formatMoney(s.amount_difference)}</span>
    </span>`;
}

function pastChargeLine(c: PastCharge): string {
  const amount = c.amount > 0 ? `+${formatMoney(c.amount)}` : formatMoney(Math.abs(c.amount));
  return `<tr><td class="past-charge-date">${formatDate(c.date)}</td>
    <td class="past-charge-desc">${escapeHtml(c.description)}</td>
    <td class="past-charge-amount">${amount}</td></tr>`;
}

function pastCharges(charges: PastCharge[] = []): string {
  if (charges.length === 0) return "";
  return `<details class="past-charges" data-testid="past-charges">
      <summary>Past charges · ${charges.length}</summary>
      <table class="past-charges-table" aria-label="Past charges">${charges.map(pastChargeLine).join("")}</table>
    </details>`;
}

function planNeedsReviewParts(f: ForecastItemWithMatch, month: string, extras: PlanRowExtras) {
  const s = extras.suggestion;
  const suggested = Boolean(extras.suggested);
  return {
    state: s ? topMatchText(s, suggested) : `<span data-testid="txn-row-match">No match yet</span>`,
    actions: planActions(
      { forecastId: f.forecast_id, delayedFrom: f.delayed_from, amount: f.forecasted_amount, notes: f.notes, frequency: f.frequency, month },
      s ? { forecastId: f.forecast_id, delayedFrom: f.delayed_from, transactionId: s.transaction_id, month, suggested } : undefined,
    ),
    after: pastCharges(extras.pastCharges),
  };
}

export function renderPlanRow(
  f: ForecastItemWithMatch,
  options: TransactionRowOptions,
  extras: PlanRowExtras = {},
): string {
  const idAttributes = `data-forecast-id="${f.forecast_id}"${occurrenceAttribute(f.delayed_from)}`;
  const onReview = options.surface === "needs-review";
  const reviewed = { state: reviewedState(planMatchText(f), reviewedHowWords(f)), actions: returnButton(idAttributes, options.month) };
  return renderRow({
    kind: "plan",
    idAttributes,
    options,
    gutter: onReview ? forecastCheckbox(f) : undefined,
    category: f.category,
    bucket: f.effective_rule_category_name,
    bucketColor: f.effective_rule_category_color,
    desc: planLabel(f, onReview),
    amount: `<span class="txn-row-amount is-forecast ${getAmountClass(f.forecasted_amount)}">${formatMoney(
      f.forecasted_amount,
    )}</span>`,
    facts: planFacts(f),
    ...(onReview ? planNeedsReviewParts(f, options.month, extras) : reviewed),
  });
}

export type TransactionRowField = "category" | "bucket";

export interface BucketPickerData extends BucketPickerContext {
  field: "bucket";
  transactionId: number;
}

export interface CategoryPickerData {
  field: "category";
  transactionId: number;
  current: string;
  categories: CategoryWithPath[];
  /** + New Category's Bucket select (#2424). */
  buckets?: BucketOption[];
  /** Each category's bucket by id, so the select names the bucket a child would share. */
  parentBuckets?: Record<number, string | null>;
}

export type RowPickerData = CategoryPickerData | BucketPickerData;

function hasCategory(categories: CategoryWithPath[], name: string): boolean {
  return categories.some((c) => c.name === name || hasCategory(c.children ?? [], name));
}

function categoryOptions(current: string, categories: CategoryWithPath[]): string {
  const orphan = current && !hasCategory(categories, current)
    ? `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`
    : "";
  return orphan + generateCategoryOptions({ categories, selectedCategory: current });
}

function bucketOptions(data: BucketPickerData): string {
  const option = (value: string, name: string) =>
    `<option value="${escapeHtml(value)}"${value === data.current ? " selected" : ""}>${escapeHtml(name)}</option>`;
  const useDefault = data.defaultBucket ? `Use default (${data.defaultBucket})` : "Use default";
  return option("", useDefault) + data.buckets.map((b) => option(String(b.id), b.name)).join("");
}

function bucketDefaultNote(scope: BucketScope): string {
  const bucket = scope.categoryBucket;
  const words = bucket
    ? `${scope.category}' bucket: ${bucket.name}${bucket.assumed ? " · assumed" : ""}`
    : `${scope.category} has no bucket yet`;
  return `<p class="txn-row-picker-detail txn-row-picker-note" data-testid="txn-row-bucket-default">${escapeHtml(words)}</p>`;
}

function accountBucketNote(accountBucket: string): string {
  return `<p class="txn-row-picker-detail txn-row-picker-note" data-testid="txn-row-bucket-account">
        This charge stays in ${escapeHtml(accountBucket)}: its account sets its bucket.
        <a href="/budget-rules/config#account-defaults">Change the account's default</a></p>`;
}

// Every charge of the category is the default: the bucket follows the category, a per-charge override is the exception (TRANSACTION_ROW_SPEC.md).
function bucketScopeFields(id: string, data: BucketPickerData): string {
  if (!data.scope) return "";
  const radio = (value: string, words: string, checked: boolean) =>
    `<label class="txn-row-scope-option"><input type="radio" name="${id}-scope" value="${value}"${checked ? " checked" : ""}> ${escapeHtml(words)}</label>`;
  return `
      <fieldset class="txn-row-picker-detail txn-row-scope" data-testid="txn-row-scope">
        <legend>Change</legend>
        ${radio("category", `Every ${data.scope.category} charge`, true)}
        ${radio("charge", "This charge only", false)}
      </fieldset>
      ${bucketDefaultNote(data.scope)}
      ${data.accountBucket ? accountBucketNote(data.accountBucket) : ""}`;
}

// Its first option names the default: fi-fore's assumed pick at top level, the parent's bucket under a parent (the controller renames it).
function newCategoryBucket(buckets: BucketOption[]): string {
  const options = buckets.map((b) => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join("");
  return `<select data-testid="txn-row-new-bucket" aria-label="Bucket for the new category">
          <option value="">Let fi-fore pick (assumed)</option>${options}
        </select>`;
}

// Closed until + New Category; the controller creates the category and chooses it in the select above.
function newCategoryForm(id: string, data: CategoryPickerData): string {
  const { categories } = data;
  return `
      <div class="txn-row-new-form" data-testid="txn-row-new-form" data-parent-buckets="${jsonAttr(data.parentBuckets ?? {})}" hidden>
        <input type="text" id="${id}-name" data-testid="txn-row-new-name" aria-label="New category name"
               placeholder="New category name">
        <select data-testid="txn-row-new-parent" aria-label="Parent category" data-searchable>
          <option value="">(Top level)</option>${generateCategoryOptions({ categories, valueBy: "id" })}
        </select>
        ${data.buckets?.length ? newCategoryBucket(data.buckets) : ""}
        <button type="button" class="btn btn-primary btn-sm" data-action="txn-row-new-add" data-testid="txn-row-new-add">Add</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="txn-row-new-cancel" data-testid="txn-row-new-cancel">Cancel</button>
      </div>`;
}

/** The inline picker row under a row's facts line: label, select, Save, Cancel (TRANSACTION_ROW_SPEC.md › One edit pattern) */
export function renderRowPicker(data: RowPickerData): string {
  const id = `txn-row-picker-${data.transactionId}-${data.field}`;
  const isCategory = data.field === "category";
  const options = isCategory ? categoryOptions(data.current, data.categories) : bucketOptions(data);
  return `
    <div class="txn-row-picker" data-testid="txn-row-picker" data-field="${data.field}">
      <label for="${id}">${isCategory ? "Category" : "Bucket"}</label>
      ${isCategory
        ? `<div class="txn-row-picker-list"><select id="${id}" data-testid="txn-row-select" data-searchable="list">${options}</select></div>`
        : `<select id="${id}" data-testid="txn-row-select">${options}</select>`}
      <button type="button" class="btn btn-primary btn-sm" data-action="txn-row-save" data-testid="txn-row-save">Save</button>
      <button type="button" class="btn btn-secondary btn-sm" data-action="txn-row-cancel" data-testid="txn-row-cancel">Cancel</button>
      ${isCategory ? `<button type="button" class="btn btn-secondary btn-sm" data-action="txn-row-new-category"
              data-testid="txn-row-new-category">+ New Category</button>${newCategoryForm(id, data)}` : bucketScopeFields(id, data)}
    </div>`;
}

/** One markup at every width: the stacked row is already a card, so phones need no second layout */
export function getTransactionRowStyles(): string {
  return `
    .txn-row-list { list-style: none; margin: 0; padding: 0; }
    .txn-row {
      display: flex;
      gap: var(--space-2);
      padding: var(--space-2) var(--space-3);
      border-bottom: 1px solid var(--border);
    }
    .txn-row-gutter {
      flex: none;
      display: flex;
      justify-content: center;
      width: var(--target-min);
      padding-top: var(--space-1);
    }
    .txn-row-body { flex: 1; min-width: 0; display: grid; gap: var(--space-1); }
    .txn-row-primary {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: var(--space-3);
    }
    .txn-row-desc { min-width: 0; overflow-wrap: anywhere; }
    .txn-row-desc .row-category { display: block; color: var(--text-muted); font-size: var(--text-sm); }
    .txn-row-amount,
    .txn-row-money {
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .txn-row-amount { flex: none; text-align: right; }
    .off-amount-figures { display: grid; justify-items: end; gap: 2px; align-self: start; }
    .off-amount-plan { color: var(--text-muted); font-size: var(--text-sm); }
    .off-amount-gap { font-size: var(--text-sm); font-weight: 600; padding-top: 2px; border-top: 1px solid var(--border); }
    .txn-row-facts {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-1) var(--space-3);
      color: var(--text-muted);
      font-size: var(--text-sm);
    }
    .txn-row {
      --txn-row-icon-size: 40px;
    }
    .txn-row-icon {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--txn-row-icon-size);
      height: var(--txn-row-icon-size);
      border-radius: 50%;
      color: var(--row-glyph, var(--row-bucket, var(--bucket-other)));
      background: color-mix(in srgb, var(--row-bucket, var(--bucket-other)) 14%, var(--surface));
    }
    .txn-row-svg {
      flex: none;
      width: 14px;
      height: 14px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .txn-row-icon .txn-row-svg { width: 20px; height: 20px; }
    .txn-row-chip { max-width: 100%; overflow-wrap: anywhere; }
    .txn-row-chip > .txn-row-svg { display: inline-block; vertical-align: -2px; margin-right: var(--space-1); }
    .txn-row-bucket-dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      margin-right: var(--space-1);
      border-radius: 50%;
      background: var(--row-bucket, var(--bucket-other));
      vertical-align: 0;
    }
    .txn-row-chip .badge { margin-left: var(--space-1); }
    .txn-row-value.is-unset { font-style: italic; }
    .txn-row-override { font-weight: 600; }
    .txn-row-bucket-source { font-style: italic; }
    .txn-row-pencil {
      min-width: var(--target-min);
      min-height: var(--target-min);
      padding: 0;
      border: none;
      background: none;
      cursor: pointer;
    }
    .txn-row-state {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: var(--space-1) var(--space-3);
      font-size: var(--text-sm);
    }
    .txn-row-state-text { min-width: 0; color: var(--text-muted); overflow-wrap: anywhere; }
    .txn-row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-left: auto; }
    .txn-row-actions .manual-match-display { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .txn-row-actions .delay-edit,
    .txn-row-actions .cancel-edit { flex-basis: 100%; }
    .transfer-picker {
      display: flex;
      flex-direction: column;
      flex-basis: 100%;
      gap: 6px;
      align-items: flex-start;
    }
    .transfer-account-select {
      max-width: 170px;
      padding: 6px 8px;
      font-size: 13px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      background: var(--surface);
      color: var(--text);
    }
    .transfer-picker-actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .txn-row-picker,
    .txn-row-new-form {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2);
    }
    .txn-row-new-form[hidden] { display: none; }
    .txn-row-new-form { flex-basis: 100%; }
    .txn-row-picker select,
    .txn-row-picker input:not([type="radio"]) { min-height: var(--target-min); max-width: 100%; }
    .txn-row-picker-detail { flex-basis: 100%; margin: 0; }
    .txn-row-scope { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); padding: 0; border: 0; }
    .txn-row-scope legend { padding: 0; font-weight: 600; }
    .txn-row-scope-option { display: inline-flex; align-items: center; gap: var(--space-1); min-height: var(--target-min); }
    .txn-row-picker-note { color: var(--text-muted); }
    @media (min-width: 768px) {
      .txn-row-picker:has(.txn-row-picker-list) { align-items: flex-start; }
    }
    .txn-row-picker-list { display: flex; flex-direction: column; flex: 1 1 16rem; min-width: 0; }
    .txn-row-picker-list select { width: 100%; }
    .txn-row-picker .alert { flex-basis: 100%; margin: 0; }
    @media (max-width: 767.98px) {
      .txn-row-actions { flex-basis: 100%; margin-left: 0; }
      .txn-row-actions .btn { min-height: var(--target-min); }
      .txn-row-picker,
      .txn-row-new-form { flex-direction: column; align-items: stretch; }
      .txn-row-picker-detail,
      .txn-row-new-form { flex-basis: auto; }
    }
  `;
}
