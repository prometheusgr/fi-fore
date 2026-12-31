export type CategoryRuleMatchType = "exact" | "contains";

export type CategorySource = "bank" | "rule" | "user";

export interface CategoryRule {
  id: number;
  match_type: CategoryRuleMatchType;
  pattern: string;
  category_id: number;
  category_name: string;
  created_at: string;
}

export interface CategoryRuleWithCount extends CategoryRule {
  // Rows the rule governs today: its pattern, minus anything set by hand.
  matches_now: number;
}

// A transaction whose category a rule changed, or an undo put back.
export interface RuleChangedRow {
  id: number;
  category: string;
}

// What an edit does with the rows the rule set: "move" them to the new category ("Change
// them") or leave them ("Only new imports"). Callers choose; the service has no hidden default.
export type RuleEditRowsChoice = "move" | "keep";

// The saved edit, with the row count that moved and the rule as it was, for the Undo notice.
export interface RuleEditResult {
  rule: CategoryRule;
  previous: CategoryRule;
  // Rows that followed the new category. 0 for "keep" and for any pattern change.
  moved: number;
}

// A category a rule would move charges out of, and how many (#2479).
export interface RuleMove {
  from: string;
  count: number;
}

// What a rule written on its category matches before Save (#2479): the evidence under the field.
export interface RulePreview {
  // Charges the rule governs now, hand-set ones left out: the Matches now count.
  matches: number;
  // The most common of their descriptions, RULE_EXAMPLES_SHOWN at most.
  descriptions: string[];
  // Distinct descriptions beyond those shown.
  otherDescriptions: number;
  firstDate: string | null;
  lastDate: string | null;
  // Matched charges already in the rule's category.
  alreadyHere: number;
  // Where Save would move charges from: a new rule's bank rows, or an edit's own rows when only its category changes.
  moves: RuleMove[];
  // Hand-set charges it matches elsewhere; a rule never changes them.
  handSet: number;
  categoryName: string;
}

// The rule before an edit, as the Undo body brings it back.
export interface RuleUndoSnapshot {
  pattern: string;
  categoryId: number;
}

// "new": the bar saves a rule; "change": the bar updates the rule that already covers the row (#772).
export type RuleOfferVariant = "new" | "change";

// Where the offer's category lands in the ratio (spec › Rules and buckets); income has no bucket.
export type OfferBucket =
  | { kind: "bucket"; name: string; assumed: boolean }
  | { kind: "income" };

// Spending the rule would move between buckets: `from` is null when it leaves several.
export interface BucketMove {
  amount: number;
  from: string | null;
}

export interface RuleOffer {
  variant: RuleOfferVariant;
  transactionId: number;
  description: string;
  // new: what the field holds, the suggestion or what the user typed. change: the rule's pattern.
  pattern: string;
  categoryId: number;
  categoryName: string;
  // new: rows "Always do this" would change, the edited one excluded.
  // change: rows the rule set that "Update rule" would move, the edited one excluded.
  count: number;
  // Other hand-set rows the pattern matches; a rule never changes them.
  handSetCount: number;
  // Other distinct descriptions the pattern matches: the guard against a too-broad pattern.
  examples: string[];
  // False when the pattern no longer matches the row just edited.
  coversEdited: boolean;
  // change: the rule the bar updates.
  ruleId?: number;
  // null when the category has no resolvable place in the ratio.
  bucket: OfferBucket | null;
  // null when no spending changes bucket, or the sum is not known.
  bucketMove: BucketMove | null;
}

/** A charge To sort filed by hand, as it was, so Undo puts it back (#2480) */
export interface SortedCharge {
  id: number;
  category: string | null;
  source: CategorySource;
}

/** What To sort's Choose category did: charges filed, and the rule when Always was ticked (#2480) */
export interface MerchantSortUndo {
  ruleId: number | null;
  charges: SortedCharge[];
}

export interface MerchantSort {
  /** Charges filed by hand */
  filed: number;
  /** Other charges the new rule filed too */
  changed: number;
  undo: MerchantSortUndo;
}

/** A merchant whose every charge is in one category with no rule yet: Make a rule (#2480) */
export interface RuleSuggestion {
  pattern: string;
  charges: number;
}
