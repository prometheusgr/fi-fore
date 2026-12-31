/** The Categories page (#2477): which categories are in use, on compact rows, and the one place a bucket is set */

import type { BucketOption } from "./BudgetRule";
import type { CategoryWithPath } from "./Category";
import type { CategoryRule, CategoryRuleMatchType, RulePreview, RuleSuggestion } from "./CategoryRule";
import type { MerchantGroup } from "../utils/rulePattern";
import type { StarterOffer } from "./StarterOffer";

export const CATEGORIES_PATH = "/api/categories";

// To sort (#2480) lists merchants, not categories; it leads because filing new merchants is the page's first job.
export const CATEGORY_SHOWS = ["to-sort", "in-use", "with-rules", "assumed", "unused", "all"] as const;
export type CategoryShow = (typeof CATEGORY_SHOWS)[number];

// The page's question is what's in use (#2477), so the list opens on it; fixed, not a setting.
export const DEFAULT_CATEGORY_SHOW: CategoryShow = "in-use";

export const CATEGORY_SHOW_LABELS: Record<CategoryShow, string> = {
  "to-sort": "To sort",
  "in-use": "In use",
  "with-rules": "With rules",
  assumed: "Assumed bucket",
  unused: "Unused",
  all: "All",
};

export function isCategoryShow(value: unknown): value is CategoryShow {
  return typeof value === "string" && (CATEGORY_SHOWS as readonly string[]).includes(value);
}

/** What a category's charges count toward, in the shared row's words */
export type CategoryBucketWords =
  | { kind: "bucket"; name: string; color?: string; assumed: boolean; inheritedFrom: string | null }
  | { kind: "income" };

/** A rule as the row of the category it files into says it (#2479) */
export interface CategoryRuleLine {
  id: number;
  pattern: string;
  matchType: CategoryRuleMatchType;
  matchesNow: number;
}

export interface CategoryRowData {
  id: number;
  name: string;
  path: string;
  parentId: number | null;
  charges: number;
  lastCharge: string | null;
  bucket: CategoryBucketWords;
  rules: number;
  /** The rules that file into it, by pattern */
  ruleLines: CategoryRuleLine[];
  /** A rule can file into it: every category but Uncategorized */
  ruleTarget: boolean;
  children: number;
  /** Why Delete is off, in words; null when the category can go */
  deleteBlocked: string | null;
  /** fi-fore keeps it whatever the user does: no Merge into… either */
  required: boolean;
  /** A merchant that always lands here with no rule yet: the row's Make a rule (#2480) */
  ruleSuggestion?: RuleSuggestion | null;
}

export interface CategoryGroupData {
  key: string;
  /** The parent's path, "Expense › Food"; "Top level" for categories with no parent and none under them */
  title: string;
  parent: CategoryRowData | null;
  income: boolean;
  rows: CategoryRowData[];
  inUse: number;
  unused: number;
}

export interface CategoriesAnswer {
  inUse: number;
  unused: number;
  rules: number;
  ruleCharges: number;
  merchants: number;
}

/** The days a link scoped To sort to: a month on Days, an import's span (#2480) */
export interface ToSortScope {
  from: string;
  to: string;
}

/** To sort (#2480): the merchants with no category, one row each */
export interface ToSortData {
  groups: MerchantGroup[];
  scope: ToSortScope | null;
}

export interface CategoriesPageData {
  answer: CategoriesAnswer;
  show: CategoryShow;
  q: string;
  counts: Record<CategoryShow, number>;
  groups: CategoryGroupData[];
  buckets: BucketOption[];
  /** Every category, flat, with its buckets, for the new form's parent buckets */
  categories: CategoryWithPath[];
  /** The same categories as a tree, for the parent picker */
  tree: CategoryWithPath[];
  /** Shown on In use and To sort; empty elsewhere */
  toSort: ToSortData;
  /** Every category To sort can file into: the tree without Uncategorized */
  fileTargets: CategoryWithPath[];
  starterOffer?: StarterOffer;
  /** A category whose bucket picker opens on load, from the Transactions bucket cell (#1308) */
  openBucket?: number;
}

/** A deleted category as its Undo puts it back */
export interface DeletedCategory {
  name: string;
  parentId: number | null;
  sortOrder: number;
  mapping: { ruleCategoryId: number; assumed: boolean } | null;
}

/** Where a merged parent's children go: under the target, or where the parent stood (#2478) */
export const MERGE_CHILDREN = ["target", "keep"] as const;
export type MergeChildren = (typeof MERGE_CHILDREN)[number];

/** A month whose notes became one target note: Undo splits it back while that note is unchanged */
export interface FoldedNote {
  month: string;
  keptId: number;
  /** The kept note's text after the merge */
  keptNotes: string;
  /** The target's own text that month; null when only the merged category had a note */
  targetNotes: string | null;
  sourceNotes: string;
}

/** What a merge moved, by row, so its Undo moves exactly those back */
export interface CategoryMergeUndo {
  category: DeletedCategory;
  targetId: number;
  transactionIds: number[];
  preRuleIds: number[];
  forecastIds: number[];
  ruleIds: number[];
  /** Accounts whose default category moved to the target (#2686) */
  accountIds: number[];
  childIds: number[];
  /** Where the children went: the target, or the merged category's own parent */
  childParentId: number | null;
  noteIds: number[];
  foldedNotes: FoldedNote[];
}

export interface CategoryMergeCounts {
  charges: number;
  planItems: number;
  rules: number;
  children: number;
}

export interface CategoryMerge {
  sourceName: string;
  targetName: string;
  counts: CategoryMergeCounts;
  undo: CategoryMergeUndo;
}

/** A row's inline picker, fetched when its pencil or ⋯ opens it */
export interface CategoryBucketPickerData {
  field: "bucket";
  category: CategoryWithPath;
  buckets: BucketOption[];
}

export interface CategoryMovePickerData {
  field: "move";
  category: CategoryWithPath;
  categories: CategoryWithPath[];
}

export interface CategoryRenamePickerData {
  field: "rename";
  category: CategoryWithPath;
}

export interface CategoryMergePickerData {
  field: "merge";
  category: CategoryWithPath;
  /** Every category it can merge into: the tree without it and what's under it */
  categories: CategoryWithPath[];
  /** What would move, said before Merge */
  counts: CategoryMergeCounts;
  /** Where its children stay if kept: its parent's name, null at the top level */
  keepUnder: string | null;
}

/** A rule written on its category (#2479): a new one, or one it has, with what it matches now */
export interface CategoryRulePickerData {
  field: "rule";
  category: CategoryWithPath;
  /** null for Add a rule */
  rule: CategoryRule | null;
  /** Every category, for where an edited rule files into */
  categories: CategoryWithPath[];
  /** What the rule as it stands matches; null before a pattern is typed */
  evidence: RulePreview | null;
}

export type CategoryPickerData =
  | CategoryBucketPickerData
  | CategoryMovePickerData
  | CategoryRenamePickerData
  | CategoryMergePickerData
  | CategoryRulePickerData;

/** The page's address with its Show and search; the default Show and an empty search stay out */
export function categoriesPageUrl(state: { show?: CategoryShow; q?: string; scope?: ToSortScope | null } = {}): string {
  const params = new URLSearchParams();
  if (state.show && state.show !== DEFAULT_CATEGORY_SHOW) params.set("show", state.show);
  if (state.q) params.set("q", state.q);
  if (state.scope) {
    params.set("dateFrom", state.scope.from);
    params.set("dateTo", state.scope.to);
  }
  const query = params.toString();
  return query ? `${CATEGORIES_PATH}?${query}` : CATEGORIES_PATH;
}

/** Where a charge with no category is filed (#2480): To sort, over the days given or every day */
export function toSortUrl(span: { importedFrom?: string; importedTo?: string } = {}): string {
  const scope = span.importedFrom && span.importedTo ? { from: span.importedFrom, to: span.importedTo } : null;
  return categoriesPageUrl({ show: "to-sort", scope });
}

/** Where a charge with no bucket sends you: its category's row on Categories, bucket picker open (#1308) */
export function categoryBucketUrl(category: string): string {
  return `${CATEGORIES_PATH}?show=all&bucketFor=${encodeURIComponent(category)}`;
}
