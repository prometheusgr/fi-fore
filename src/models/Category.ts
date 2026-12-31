export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface CategoryWithPath extends Category {
  path: string; // e.g., "Parent > Child > Grandchild"
  depth: number;
  children?: CategoryWithPath[];
  /** Rule category this one counts toward, when it has a bucket (#758). */
  bucket?: string | null;
  ruleCategoryId?: number | null;
  /** The bucket is fi-fore's guess (named default or Wants fallback), not the user's choice (#758). */
  assumed?: boolean;
  /** What the ratio counts this category toward, own or inherited (#875). */
  effectiveBucket?: EffectiveBucket;
  /** Charges filed on this category itself, and the newest one's date (#2477). */
  charges?: number;
  lastCharge?: string | null;
  /** Charges filed here plus those a rule moved out that Undo would put back; Delete stays off while any do (#2519). */
  heldCharges?: number;
  /** Plan items filed on this category by name; Delete stays off while any do (#2521). */
  planItems?: number;
}

/** A category's bucket as the ratio resolves it; `inheritedFrom` names the ancestor it comes from. */
export type EffectiveBucket =
  | { kind: "bucket"; name: string; assumed: boolean; inheritedFrom: string | null }
  | { kind: "income" }
  | { kind: "mixed" };

/** A category created from imported transactions, with the 50/30/20 bucket it was given. */
export interface ImportedCategory {
  id: number;
  name: string;
  isIncome: boolean;
  /** Rule category name; null = unassigned (income categories are never bucketed). */
  bucket: string | null;
  ruleCategoryId: number | null;
  /** The bucket is fi-fore's guess (named default or Wants fallback), not the user's choice (#758). */
  assumed?: boolean;
}

// fi-fore keeps these two whatever the user does: they can't be renamed or deleted.
export const REQUIRED_CATEGORIES = ["Income", "Expense"] as const;

export function isRequiredCategory(name: string): boolean {
  return REQUIRED_CATEGORIES.some((required) => required.toLowerCase() === name.trim().toLowerCase());
}

// A category can't move or merge under itself or anything below it.
export function withoutSubtree(tree: CategoryWithPath[], id: number): CategoryWithPath[] {
  return tree.filter((c) => c.id !== id).map((c) => ({ ...c, children: withoutSubtree(c.children ?? [], id) }));
}

export interface CategoryTree {
  category: Category;
  children: CategoryTree[];
  depth: number;
}

// The category filter's "no category" choice (#854); no letters, so never a real category name.
export const UNCATEGORIZED_CATEGORY = "__no_category__";
// Rows with no budget-rule category, in the rule filter.
export const UNCATEGORIZED_RULE_CATEGORY = "__uncategorized__";
