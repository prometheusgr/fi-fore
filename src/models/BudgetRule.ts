import type { BucketLine } from "./MonthTrends";

export interface BudgetRule {
  id: number;
  name: string;
  description?: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface RuleCategory {
  id: number;
  budget_rule_id: number;
  name: string;
  percentage: number;
  display_order: number;
  color_code?: string;
  created_at?: string;
  updated_at?: string;
}

export interface BudgetRuleWithCategories extends BudgetRule {
  categories: RuleCategory[];
}

export interface CategoryRuleMapping {
  id: number;
  category_id: number;
  rule_category_id: number;
  /** 1 = the bucket came from a default or the Wants fallback; the user has not chosen it (#758). */
  assumed?: number;
  created_at?: string;
  updated_at?: string;
}

export interface CategoryRuleMappingWithDetails extends CategoryRuleMapping {
  category_name: string;
  category_path: string;
  rule_category_name: string;
}

// Which numbers a breakdown is built from; omitted, future months use the plan.
export type BreakdownSource = "actual" | "forecast";

export interface MonthlyRuleBreakdown {
  month: string;
  income: number;
  rule_categories: {
    rule_category_id: number;
    rule_category_name: string;
    target_amount: number;
    target_percentage: number;
    actual_amount: number;
    difference: number;
    percentage_actual: number;
    color_code?: string;
  }[];
  // Spending on a category with no bucket, defaulted to Wants; rows with no category are no_category_amount (#893).
  uncategorized_amount: number;
  // Income not spent or planned; counted in the Savings bucket's actual_amount (#1139).
  unassigned_amount: number;
  // Spending on rows with no category, less deposits counted as income (#1501); in no bucket, taken out of unassigned_amount (#1404).
  no_category_amount: number;
}

/** Plan still to come in a month, summed per rule bucket; unbucketedSpend defaults to Wants like actuals do. */
export interface PendingPlan {
  income: number;
  spendByRuleCategory: Map<number, number>;
  spendByCategory: Map<string, number>;
  // Still to come from plan items that repeat, so a drill-in can count them as recurring (#1815).
  recurringByCategory: Map<string, number>;
  unbucketedSpend: number;
  spend: number;
  // Typical spending in categories with no plan, still to come this month; part of spend (#2664).
  typicalSpend: number;
  typical: TypicalUnplannedLine[];
}

/** A category with no plan this month, in one effective bucket: its average monthly unplanned spending and what is left of it (#2664). */
export interface TypicalUnplannedLine {
  category: string;
  ruleCategoryId: number | null;
  typical: number;
  stillToCome: number;
}

/** One category's spending in one effective bucket (null when unmapped). */
export interface CategorySpend {
  category: string;
  ruleCategoryId: number | null;
  amount: number;
}

/** One charge of a month's spending, as the ratio places it; a refund is negative. */
export interface CategoryCharge extends CategorySpend {
  description: string;
}

export interface MonthlyCategorySpendRow extends CategorySpend {
  month: string;
  recurring: number;
}

/** Spending no plan item paid over a window of months, per category and effective bucket, and how many months had bank rows (#2664). */
export interface UnplannedSpendWindow {
  months: number;
  rows: MonthCategorySpend[];
}

export interface MonthCategorySpend extends CategorySpend {
  month: string;
}

/** A base plan category budget's dates, to tell which months it covered (#2674). */
export interface CategoryBudgetDates {
  category: string;
  frequency: string;
  target_month: string | null;
  end_month: string | null;
  interval_months?: number | null;
}

/** Where a category lands in the ratio: its effective bucket (null when unmapped) and whether it is income. */
export interface CategoryBucket {
  categoryId: number;
  ruleCategoryId: number | null;
  isIncome: boolean;
  /** fi-fore guessed the mapping that supplies it, the category's own or an ancestor's (#758). */
  assumed: boolean;
}

/** Each category's bucket name (null: Ignore) and whether it is income, with the rule's lines, to split plan lines (#2465). */
export interface PlanBucketing {
  lines: BucketLine[];
  categories: Map<string, { isIncome: boolean; bucket: string | null }>;
  // Where a category fi-fore doesn't know lands, as unfiled spending does.
  fallback: string | null;
}

/** The category a row's bucket edit can map, absent on an uncategorized or income row (#2424). */
export interface BucketScope {
  category: string;
  categoryBucket: { id: number; name: string; assumed: boolean } | null;
}

/** What a row's bucket picker offers and names (#2424). */
export interface BucketPickerContext {
  current: string;
  buckets: BucketOption[];
  /** The bucket the row takes with no override: its account's default, else its category's. */
  defaultBucket?: string;
  scope?: BucketScope;
  /** The account's default bucket, which keeps this row whatever its category maps to. */
  accountBucket?: string;
}

/** A category's own mapping, as a row's bucket edit replaces it and its Undo restores it (#2424). */
export interface OwnCategoryBucket {
  ruleCategoryId: number;
  assumed: boolean;
}

/** One row-scoped bucket write: the category's mapping (null removes it) and the charge's override (#2424). */
export interface CategoryBucketWrite {
  categoryId: number;
  mapping: OwnCategoryBucket | null;
  transactionId: number;
  overrideId: number | null;
}

/** What a category-scope bucket edit changed, and what its Undo puts back (#2424). */
export interface CategoryBucketChange {
  category: string;
  bucket: string;
  /** The category's charges that take its bucket: no override, no account default. */
  charges: number;
  undo: CategoryBucketWrite;
}

/** What a bucket set on Categories changed; `previous` is the own mapping its Undo restores (#2477). */
export interface CategoryBucketSet {
  category: string;
  bucket: string | null;
  charges: number;
  previous: OwnCategoryBucket | null;
}

/** What supplies a bank row's bucket, first that applies: its own override, its account's default, its category's mapping. */
export type BucketSource = "override" | "account" | "category";

/** One bucket a row's bucket picker offers (#2046). */
export interface BucketOption {
  id: number;
  name: string;
}
