// Long enough for "rental-oak-st-unit-2b"; short enough that a chip never outgrows a row's facts line.
export const LABEL_NAME_MAX_LENGTH = 40;

export interface Label {
  id: number;
  name: string;
}

export interface LabelWithUse extends Label {
  transactionCount: number;
  forecastCount: number;
}

export interface TransactionLabels {
  labels: string[];
  /** The labels come from the matched plan item, not the transaction itself. */
  inherited: boolean;
  /** The matched plan items' labels, shown or not. */
  planLabels: string[];
  /** The transaction has its own set, which wins over its plan's. */
  ownSet: boolean;
}

export const NO_TRANSACTION_LABELS: TransactionLabels = { labels: [], inherited: false, planLabels: [], ownSet: false };

export function cleanLabelName(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ");
}

/** The one spelling-blind key a label is unique by. */
export function labelKey(name: string): string {
  return cleanLabelName(name).toLowerCase();
}

// A year of one project's spending fits well inside it; it also keeps one atomic call small.
export const BULK_LABEL_MAX_IDS = 5000;

export type BulkLabelKind = "transaction" | "forecast";

/** A row's own labels before a bulk change; null is a transaction with no own set (it inherits its plan's). */
export interface PreviousOwnLabels {
  id: number;
  labels: string[] | null;
}

export interface BulkLabelResult {
  /** Rows whose own labels changed; the others already had the result. */
  changed: number;
  /** The changed rows' own labels before, for Undo (restoreLabels). */
  previous: PreviousOwnLabels[];
}
