export interface StarterFollows {
  transactions: number;
  forecasts: number;
  rules: number;
  notes: number;
}

export interface StarterOfferLine {
  // The target name, lower-cased: stable between preview and apply.
  key: string;
  kind: "rename" | "move" | "add";
  // Current name; null for an add.
  from: string | null;
  to: string;
  // Parent category name; null for a top-level add.
  parent: string | null;
  // The parent is absent and introduced by this version.
  createsParent: boolean;
  // The bucket it keeps (rename/move) or will get, assumed (add).
  bucket: string | null;
  // What a rename carries along by name; a move or add writes none of these rows.
  follows: StarterFollows;
  // The parent has a category forecast that will now cover it.
  coveredByBudgetOf: string | null;
}

export interface StarterOfferSkip {
  name: string;
  reason: string;
}

export interface StarterOffer {
  version: number;
  lines: StarterOfferLine[];
  skipped: StarterOfferSkip[];
  // Lines the notice announces; 0 when no rename or move is left, since additions alone never raise it.
  noticeCount: number;
}

export interface StarterApplyResult {
  applied: StarterOfferLine[];
  skipped: StarterOfferSkip[];
  // Posted keys the fresh plan does not hold; ignored.
  unknown: string[];
}
