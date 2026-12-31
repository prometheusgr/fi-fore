/** CategoryDropdown Component - Reusable category dropdown generator */

import { CategoryWithPath } from "../../models/Category";
import { ForecastItem } from "../../models/Forecast";
import { escapeHtml } from "../BaseView";

export interface CategoryDropdownConfig {
  categories: CategoryWithPath[];
  forecastItems?: ForecastItem[]; // For filtering categories with items
  selectedCategory?: string;
  includeAll?: boolean;
  /** Trailing choice filtering to rows with no category; its value is never a category name (#854). */
  uncategorized?: { value: string; label: string };
  indentChar?: string;
  /** What each option's value carries; ids feed pickers that post a parent id (#558). */
  valueBy?: "name" | "id";
}

// A select collapses plain spaces, so the hierarchy only shows with no-break spaces (#2284).
const DEFAULT_INDENT = "\u00a0\u00a0";

// Owner, 15 December 2026 (#2477): an unused category stays where the tree puts it, muted by one shared class.
export const UNUSED_CATEGORY_CLASS = "category-unused";

function unusedClass(cat: CategoryWithPath): string {
  return cat.charges === 0 ? ` class="${UNUSED_CATEGORY_CLASS}"` : "";
}

/** Options indented by depth; data-path lets the type-to-filter box match a parent's children */
export function generateCategoryOptions(
  config: CategoryDropdownConfig
): string {
  const {
    categories,
    forecastItems,
    selectedCategory,
    includeAll = false,
    uncategorized,
    indentChar = DEFAULT_INDENT,
    valueBy = "name",
  } = config;

  const options: string[] = [];

  // Add "All Categories" option if requested
  if (includeAll) {
    options.push('<option value="">-- All Categories --</option>');
  }

  if (uncategorized) {
    const selected = selectedCategory === uncategorized.value ? ' selected' : '';
    options.push(
      `<option value="${escapeHtml(uncategorized.value)}"${selected}>${escapeHtml(
        uncategorized.label
      )}</option>`
    );
  }

  // Build set of categories that have forecast items (if filtering is requested)
  let categoriesWithItems: Set<string> | undefined;
  if (forecastItems && forecastItems.length > 0) {
    categoriesWithItems = new Set<string>();
    forecastItems.forEach((item) => {
      if (item.category) {
        categoriesWithItems!.add(item.category);
      }
    });
  }

  // Process categories recursively
  const processCategories = (cats: CategoryWithPath[]) => {
    cats.forEach((cat) => {
      // Skip categories without forecast items if filtering is active
      if (categoriesWithItems && !categoriesWithItems.has(cat.name)) {
        // Still process children in case they have items
        if (cat.children && cat.children.length > 0) {
          processCategories(cat.children);
        }
        return;
      }

      const indent = indentChar.repeat(cat.depth);
      const displayName = `${indent}${cat.name}`;
      const selected =
        selectedCategory === cat.name ? ' selected' : '';

      options.push(
        `<option value="${escapeHtml(valueBy === "id" ? String(cat.id) : cat.name)}" data-path="${escapeHtml(cat.path || cat.name)}"${unusedClass(cat)}${selected}>${escapeHtml(
          displayName
        )}</option>`
      );

      // Process children recursively
      if (cat.children && cat.children.length > 0) {
        processCategories(cat.children);
      }
    });
  };

  processCategories(categories);

  return options.join("\n              ");
}
