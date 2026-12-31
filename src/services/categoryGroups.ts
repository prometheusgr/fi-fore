/** The Categories page's rows and groups (#2477): the tree as groups, filtered by Show and search */

import { CategoryWithPath, isRequiredCategory } from "../models/Category";
import type { CategoryRuleWithCount, RuleSuggestion } from "../models/CategoryRule";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { FALLBACK_BUCKET } from "../models/Bucket";
import {
  CATEGORY_SHOWS,
  CategoryBucketWords,
  CategoryGroupData,
  CategoryRowData,
  CategoryRuleLine,
  CategoryShow,
} from "../models/CategoriesPage";

const PATH_SEPARATOR = " > ";
const TOP_LEVEL = "top";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

// A mixed parent's own charges still count toward the fallback, assumed, as the ratio counts them.
function bucketWords(category: CategoryWithPath): CategoryBucketWords {
  const effective = category.effectiveBucket;
  if (effective?.kind === "income") return { kind: "income" };
  if (effective?.kind === "bucket") return { ...effective };
  return { kind: "bucket", name: FALLBACK_BUCKET, assumed: true, inheritedFrom: null };
}

// A used category can't be deleted; Merge into… retires it (#2478).
function deleteBlocked(category: CategoryWithPath, children: number, rules: number): string | null {
  if (isRequiredCategory(category.name)) return "fi-fore needs this category";
  const use = useWords(category, children, rules);
  return use ? `${use}. Merge it instead.` : null;
}

function useWords(category: CategoryWithPath, children: number, rules: number): string | null {
  const charges = category.charges ?? 0;
  if (charges > 0) return `Has ${plural(charges, "charge", "charges")}`;
  const held = category.heldCharges ?? 0;
  if (held > 0) return `${plural(held, "charge a rule moved", "charges a rule moved")} could come back`;
  const planItems = category.planItems ?? 0;
  if (planItems > 0) return `Used by ${plural(planItems, "plan item", "plan items")}`;
  if (children > 0) return `Has ${plural(children, "category", "categories")} under it`;
  if (rules > 0) return `${plural(rules, "rule files", "rules file")} into it`;
  return null;
}

function ruleLinesByCategory(rules: CategoryRuleWithCount[]): Map<number, CategoryRuleLine[]> {
  const byCategory = new Map<number, CategoryRuleLine[]>();
  const sorted = [...rules].sort((a, b) => a.pattern.toLowerCase().localeCompare(b.pattern.toLowerCase()) || a.id - b.id);
  for (const rule of sorted) {
    const line = { id: rule.id, pattern: rule.pattern, matchType: rule.match_type, matchesNow: rule.matches_now };
    byCategory.set(rule.category_id, [...(byCategory.get(rule.category_id) ?? []), line]);
  }
  return byCategory;
}

/** One row per category, with what its line says, the rules that file into it, the rule it could have, and why Delete is off */
export function categoryRows(
  categories: CategoryWithPath[],
  rules: CategoryRuleWithCount[],
  suggestions: Map<number, RuleSuggestion> = new Map(),
): CategoryRowData[] {
  const childCount = new Map<number, number>();
  for (const category of categories) {
    if (category.parent_id !== null) childCount.set(category.parent_id, (childCount.get(category.parent_id) ?? 0) + 1);
  }
  const linesOf = ruleLinesByCategory(rules);
  return categories.map((category) => {
    const children = childCount.get(category.id) ?? 0;
    const ruleLines = linesOf.get(category.id) ?? [];
    const rules = ruleLines.length;
    return {
      id: category.id,
      name: category.name,
      path: category.path,
      parentId: category.parent_id,
      charges: category.charges ?? 0,
      lastCharge: category.lastCharge ?? null,
      bucket: bucketWords(category),
      rules,
      ruleLines,
      ruleTarget: !isUncategorized(category.name),
      children,
      deleteBlocked: deleteBlocked(category, children, rules),
      required: isRequiredCategory(category.name),
      ruleSuggestion: suggestions.get(category.id) ?? null,
    };
  });
}

function shows(row: CategoryRowData, show: CategoryShow): boolean {
  switch (show) {
    case "to-sort":
      return false;
    case "in-use":
      return row.charges > 0;
    case "with-rules":
      return row.rules > 0;
    case "unused":
      return row.charges === 0;
    case "assumed":
      return row.bucket.kind === "bucket" && row.bucket.assumed;
    case "all":
      return true;
  }
}

/** How many categories each Show chip lists, parents included; To sort counts merchants, so its page sets it */
export function countShows(rows: CategoryRowData[]): Record<CategoryShow, number> {
  return Object.fromEntries(CATEGORY_SHOWS.map((show) => [show, rows.filter((row) => shows(row, show)).length])) as Record<CategoryShow, number>;
}

function groupTitle(parent: CategoryRowData | null): string {
  return parent ? parent.path.split(PATH_SEPARATOR).join(" › ") : "Top level";
}

function byName(a: CategoryRowData, b: CategoryRowData): number {
  return a.name.localeCompare(b.name);
}

function allGroups(rows: CategoryRowData[]): CategoryGroupData[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const leavesOf = new Map<string, CategoryRowData[]>();
  for (const row of rows) {
    if (row.children > 0) {
      if (!leavesOf.has(String(row.id))) leavesOf.set(String(row.id), []);
      continue;
    }
    const key = row.parentId === null || !byId.has(row.parentId) ? TOP_LEVEL : String(row.parentId);
    leavesOf.set(key, [...(leavesOf.get(key) ?? []), row]);
  }
  return [...leavesOf.entries()].map(([key, leaves]) => {
    const parent = key === TOP_LEVEL ? null : byId.get(Number(key))!;
    const used = leaves.filter((row) => row.charges > 0).length;
    return {
      key,
      title: groupTitle(parent),
      parent,
      income: parent ? parent.bucket.kind === "income" : leaves.every((row) => row.bucket.kind === "income"),
      rows: [...leaves].sort(byName),
      inUse: used,
      unused: leaves.length - used,
    };
  });
}

function groupOrder(a: CategoryGroupData, b: CategoryGroupData): number {
  if (a.parent === null || b.parent === null) return a.parent === null ? 1 : -1;
  return a.parent.path.localeCompare(b.parent.path);
}

/** The groups a Show chip and search leave, each with the rows they match; a group stays for its parent's own match */
export function groupCategories(rows: CategoryRowData[], filter: { show: CategoryShow; q: string }): CategoryGroupData[] {
  const query = filter.q.trim().toLowerCase();
  const found = (row: CategoryRowData) =>
    row.path.toLowerCase().includes(query) || row.ruleLines.some((rule) => rule.pattern.toLowerCase().includes(query));
  const matches = (row: CategoryRowData) => shows(row, filter.show) && (!query || found(row));
  return allGroups(rows)
    .map((group) => ({ ...group, rows: group.rows.filter(matches) }))
    .filter((group) => group.rows.length > 0 || (group.parent !== null && matches(group.parent) && filter.show !== "unused"))
    .sort(groupOrder);
}
