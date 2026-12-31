import type { CategoryWithPath } from "../../models/Category";
import type { MonthlySummaryColumn } from "../../models/MonthlySummary";

function categoryTotal(category: CategoryWithPath, categoryData: Map<string, Map<string, number>>, columnKey: string): number {
  const own = categoryData.get(category.name)?.get(columnKey) ?? 0;
  return (category.children ?? []).reduce((total, child) => total + categoryTotal(child, categoryData, columnKey), own);
}

/** A column's income, expense and tax: each top-level category summed with its children */
export function sumTopLevelCategories(
  columnKey: string,
  categoryTree: CategoryWithPath[],
  categoryData: Map<string, Map<string, number>>,
): { income: number; expense: number; tax: number } {
  const sums = { income: 0, expense: 0, tax: 0 };
  for (const root of categoryTree) {
    const total = Math.abs(categoryTotal(root, categoryData, columnKey));
    const name = root.name.toLowerCase();
    if (name.includes("income")) sums.income += total;
    else if (name.includes("tax")) sums.tax += total;
    else if (name.includes("expense")) sums.expense += total;
  }
  return sums;
}

/** One column a month, except this month keeps its actual, opening and planned columns; reconciliation columns drop out */
export function getMonthlyColumns(columns: MonthlySummaryColumn[], currentMonth: string): MonthlySummaryColumn[] {
  const seen = new Set<string>();
  return columns.filter((col) => {
    if (col.type === "reconciliation") return false;
    if (col.month === currentMonth) {
      seen.add(col.month);
      return col.type === "active" || col.type === "opening" || col.type === "forecast";
    }
    if (seen.has(col.month)) return false;
    seen.add(col.month);
    return true;
  });
}
