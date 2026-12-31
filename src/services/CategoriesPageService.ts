import type { CategoryService } from "./CategoryService";
import type { CategoryRuleService } from "./CategoryRuleService";
import type { BudgetRuleService } from "./BudgetRuleService";
import { categoryRows, countShows, groupCategories } from "./categoryGroups";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import type { CategoryWithPath } from "../models/Category";
import {
  CategoriesAnswer,
  CategoriesPageData,
  CategoryRowData,
  CategoryShow,
  DEFAULT_CATEGORY_SHOW,
} from "../models/CategoriesPage";

export interface CategoriesPageRequest {
  show?: CategoryShow;
  q?: string;
  /** A category name whose bucket picker opens on load (#1308) */
  bucketFor?: string;
  /** To sort over these days only, from a link scoped to a month or an import (#2480) */
  from?: string;
  to?: string;
}

// To sort leads In use and is its own chip; elsewhere it stays out of the way (#2480).
const TO_SORT_SHOWN_ON: CategoryShow[] = ["to-sort", "in-use"];

/** The Categories page's data (#2477): the answer card, the Show counts and the groups */
export class CategoriesPageService {
  constructor(
    private readonly deps: {
      categoryService: CategoryService;
      categoryRuleService: CategoryRuleService;
      budgetRuleService: BudgetRuleService;
    },
  ) {}

  async build(request: CategoriesPageRequest): Promise<Omit<CategoriesPageData, "starterOffer">> {
    const show = request.show ?? DEFAULT_CATEGORY_SHOW;
    const scope = show === "to-sort" && request.from && request.to ? { from: request.from, to: request.to } : null;
    const ruleService = this.deps.categoryRuleService;
    const [categories, tree, rules, merchants, scoped, suggestions, buckets] = await Promise.all([
      this.deps.categoryService.getAllCategoriesWithBuckets({ usage: true }),
      this.deps.categoryService.getCategoryTree({ usage: true }),
      ruleService.listRulesWithCounts(),
      ruleService.uncategorizedMerchants(),
      scope ? ruleService.uncategorizedMerchants(scope.from, scope.to) : null,
      show === "to-sort" ? new Map() : ruleService.ruleSuggestions(),
      this.deps.budgetRuleService.getBucketOptions(),
    ]);
    const rows = categoryRows(categories, rules, suggestions);
    const q = request.q?.trim() ?? "";
    const toSort = TO_SORT_SHOWN_ON.includes(show) ? (scoped ?? merchants).groups : [];
    return {
      answer: answer(rows, rules.reduce((sum, rule) => sum + rule.matches_now, 0), rules.length, merchants.groups.length),
      show,
      q,
      counts: { ...countShows(rows), "to-sort": merchants.groups.length },
      groups: groupCategories(rows, { show, q }),
      toSort: { groups: toSort, scope },
      fileTargets: withoutUncategorized(tree),
      buckets,
      categories,
      tree,
      openBucket: openBucket(rows, request.bucketFor),
    };
  }
}

function answer(rows: CategoryRowData[], ruleCharges: number, rules: number, merchants: number): CategoriesAnswer {
  const inUse = rows.filter((row) => row.charges > 0).length;
  return { inUse, unused: rows.length - inUse, rules, ruleCharges, merchants };
}

function openBucket(rows: CategoryRowData[], name: string | undefined): number | undefined {
  if (!name) return undefined;
  const wanted = name.trim().toLowerCase();
  const row = rows.find((r) => r.name.toLowerCase() === wanted && r.bucket.kind === "bucket");
  return row?.id;
}

// A charge can't be filed into "no category", so Uncategorized is no choice.
export function withoutUncategorized(categories: CategoryWithPath[]): CategoryWithPath[] {
  return categories
    .filter((c) => !isUncategorized(c.name))
    .map((c) => ({ ...c, children: c.children ? withoutUncategorized(c.children) : c.children }));
}
