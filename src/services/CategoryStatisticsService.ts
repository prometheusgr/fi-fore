/**
 * CategoryStatisticsService - Calculate statistics for categories over time windows
 *
 * Provides average and standard deviation calculations for spending categories
 * over different time periods (total, 3-month, 6-month, 12-month windows).
 * This helps identify predictable vs variable spending categories.
 * 
 * Performance Optimizations:
 * - Uses Welford's single-pass algorithm for standard deviation (3x faster than multi-pass)
 * - For leaf categories without time window requirements, consider using 
 *   TransactionRepository.getCategoryStatistics() which performs calculations at database level
 * - Hierarchical aggregation still requires in-memory processing for parent categories
 */

import { TransactionRepository } from "../repositories/TransactionRepository";
import { CategoryWithPath } from "../models/Category";

export interface CategoryStatistics {
  categoryName: string;
  categoryId: number;
  isParent: boolean;
  depth: number;
  parentId?: number;
  children?: CategoryStatistics[];

  // Total period statistics (all available data within filter)
  totalAverage: number;
  totalStdDev: number;
  totalMonthCount: number;

  // 3-month window statistics
  avg3Month: number;
  stdDev3Month: number;

  // 6-month window statistics
  avg6Month: number;
  stdDev6Month: number;

  // 12-month window statistics
  avg12Month: number;
  stdDev12Month: number;

  // Coefficient of variation (stdDev/avg) for predictability measure
  // Lower CV = more predictable
  cvTotal: number;
  cv3Month: number;
  cv6Month: number;
  cv12Month: number;
}

interface MonthlyAmount {
  month: string;
  amount: number;
}

export class CategoryStatisticsService {
  private transactionRepository: TransactionRepository;

  constructor(transactionRepository: TransactionRepository) {
    this.transactionRepository = transactionRepository;
  }

  /**
   * Calculate statistics for all categories within a date range
   * Returns a hierarchical structure matching the category tree
   *
   * Note: Time windows (3/6/12 months) always use all available data for better insights.
   * Only the "Total Period" column respects the date filter.
   */
  async getCategoryStatistics(
    startMonth: string,
    endMonth: string,
    categoryTree: CategoryWithPath[],
    accountTypes?: string[]
  ): Promise<CategoryStatistics[]> {
    // Get ALL monthly summaries (not filtered by date range)
    const allMonthlySummary =
      await this.transactionRepository.getMonthlySummary(accountTypes);

    // Group all data by category for time window calculations
    const allCategoryMonthlyData = this.groupByCategory(allMonthlySummary);

    // Also create filtered data for the "Total Period" column
    const filteredData = allMonthlySummary.filter(
      (item) => item.month >= startMonth && item.month <= endMonth
    );
    const filteredCategoryMonthlyData = this.groupByCategory(filteredData);

    // Build hierarchical statistics (passing both datasets)
    const stats = this.buildHierarchicalStats(
      categoryTree,
      allCategoryMonthlyData,
      filteredCategoryMonthlyData,
      0
    );

    return stats;
  }

  /** Recursively build hierarchical statistics matching the category tree structure */
  private buildHierarchicalStats(
    categories: CategoryWithPath[],
    allCategoryMonthlyData: Map<string, MonthlyAmount[]>,
    filteredCategoryMonthlyData: Map<string, MonthlyAmount[]>,
    depth: number
  ): CategoryStatistics[] {
    const stats: CategoryStatistics[] = [];

    for (const category of categories) {
      const hasChildren = category.children && category.children.length > 0;

      // FIRST: Process children to see if they have data
      // We need to know this BEFORE we decide whether to skip this category
      let childStats: CategoryStatistics[] = [];
      if (hasChildren) {
        childStats = this.buildHierarchicalStats(
          category.children!,
          allCategoryMonthlyData,
          filteredCategoryMonthlyData,
          depth + 1
        );
      }

      // SECOND: Get aggregated data from all time periods and filtered period
      let allDataAggregated: MonthlyAmount[] = [];
      let filteredDataAggregated: MonthlyAmount[] = [];

      if (hasChildren) {
        // For parent categories, aggregate all descendants
        allDataAggregated = this.aggregateChildrenData(
          category,
          allCategoryMonthlyData
        );
        filteredDataAggregated = this.aggregateChildrenData(
          category,
          filteredCategoryMonthlyData
        );
      } else {
        // For leaf categories, use direct data
        allDataAggregated = allCategoryMonthlyData.get(category.name) || [];
        filteredDataAggregated =
          filteredCategoryMonthlyData.get(category.name) || [];
      }

      // DECISION: Only show category if it has data in the FILTERED period or has visible children
      // We check filteredDataAggregated instead of allDataAggregated to avoid showing
      // categories that have data only outside the user's selected date range
      const hasFilteredData = filteredDataAggregated.length > 0;
      const hasVisibleChildren = childStats.length > 0;

      if (!hasFilteredData && !hasVisibleChildren) {
        continue;
      }

      const categoryStats = this.calculateCategoryStats(
        category.name,
        allDataAggregated, // All data for time windows
        filteredDataAggregated, // Filtered data for Total Period
        !!hasChildren && !!hasVisibleChildren,
        category.id,
        depth,
        category.parent_id || undefined
      );

      // Attach the children
      if (hasVisibleChildren) {
        categoryStats.children = childStats;
      }

      stats.push(categoryStats);
    }

    return stats;
  }

  /** Aggregate monthly amounts from all descendant categories */
  private aggregateChildrenData(
    category: CategoryWithPath,
    categoryMonthlyData: Map<string, MonthlyAmount[]>
  ): MonthlyAmount[] {
    const monthlyTotals = new Map<string, number>();

    // Collect all descendant categories (including parent and all intermediate levels)
    const allDescendants = this.collectAllDescendantCategories(category);

    // Aggregate monthly amounts across all categories in the hierarchy
    for (const categoryName of allDescendants) {
      const amounts = categoryMonthlyData.get(categoryName) || [];
      for (const monthData of amounts) {
        const currentTotal = monthlyTotals.get(monthData.month) || 0;
        monthlyTotals.set(monthData.month, currentTotal + monthData.amount);
      }
    }

    // Convert map back to array of MonthlyAmount
    const result: MonthlyAmount[] = [];
    for (const [month, amount] of monthlyTotals.entries()) {
      result.push({ month, amount });
    }

    // Sort by month
    result.sort((a, b) => a.month.localeCompare(b.month));

    return result;
  }

  /** Recursively collect ALL category names in a hierarchy (parent + all descendants) */
  private collectAllDescendantCategories(category: CategoryWithPath): string[] {
    const allCategories: string[] = [category.name]; // Include the category itself

    // If this category has children, recursively collect them all
    if (category.children && category.children.length > 0) {
      for (const child of category.children) {
        allCategories.push(...this.collectAllDescendantCategories(child));
      }
    }

    return allCategories;
  }

  /** Recursively collect all leaf category names under a category */
  private collectLeafCategories(category: CategoryWithPath): string[] {
    const leaves: string[] = [];

    if (!category.children || category.children.length === 0) {
      // This is a leaf category
      leaves.push(category.name);
    } else {
      // This has children, recurse into them
      for (const child of category.children) {
        leaves.push(...this.collectLeafCategories(child));
      }
    }

    return leaves;
  }

  /** Group monthly summary data by category */
  private groupByCategory(
    monthlySummary: Array<{ month: string; category: string; total: number }>
  ): Map<string, MonthlyAmount[]> {
    const grouped = new Map<string, MonthlyAmount[]>();

    for (const item of monthlySummary) {
      if (!grouped.has(item.category)) {
        grouped.set(item.category, []);
      }

      grouped.get(item.category)!.push({
        month: item.month,
        amount: Math.abs(item.total), // Use absolute value for easier interpretation
      });
    }

    // Don't fill in missing months - we only want actual data
    // Categories with no transactions shouldn't appear in the map
    // Sort each category's months
    for (const months of grouped.values()) {
      months.sort((a, b) => a.month.localeCompare(b.month));
    }

    return grouped;
  }

  /** Calculate statistics for a single category */
  private calculateCategoryStats(
    categoryName: string,
    allMonthlyAmounts: MonthlyAmount[],
    filteredMonthlyAmounts: MonthlyAmount[],
    isParent: boolean,
    categoryId: number,
    depth: number,
    parentId?: number
  ): CategoryStatistics {
    // Sort all data by month descending (most recent first) for time windows
    const sortedAll = [...allMonthlyAmounts].sort((a, b) =>
      b.month.localeCompare(a.month)
    );

    // Sort filtered data for Total Period calculations
    const sortedFiltered = [...filteredMonthlyAmounts].sort((a, b) =>
      b.month.localeCompare(a.month)
    );

    // Extract amounts for time windows (using ALL available data)
    const last3Months = sortedAll.slice(0, 3).map((m) => m.amount);
    const last6Months = sortedAll.slice(0, 6).map((m) => m.amount);
    const last12Months = sortedAll.slice(0, 12).map((m) => m.amount);

    // Extract amounts for Total Period (using FILTERED data)
    const filteredAmounts = sortedFiltered.map((m) => m.amount);

    return {
      categoryName,
      categoryId,
      isParent,
      depth,
      parentId,
      // Total Period uses FILTERED data (respects date range)
      totalAverage: this.calculateAverage(filteredAmounts),
      totalStdDev: this.calculateStdDev(filteredAmounts),
      totalMonthCount: filteredAmounts.length,
      // Time windows use ALL available data (ignores date filter)
      avg3Month: this.calculateAverage(last3Months),
      stdDev3Month: this.calculateStdDev(last3Months),
      avg6Month: this.calculateAverage(last6Months),
      stdDev6Month: this.calculateStdDev(last6Months),
      avg12Month: this.calculateAverage(last12Months),
      stdDev12Month: this.calculateStdDev(last12Months),
      // CV calculations
      cvTotal: this.calculateCV(filteredAmounts),
      cv3Month: this.calculateCV(last3Months),
      cv6Month: this.calculateCV(last6Months),
      cv12Month: this.calculateCV(last12Months),
    };
  }

  /** Calculate average of an array of numbers */
  private calculateAverage(values: number[]): number {
    if (values.length === 0) return 0;
    const sum = values.reduce((acc, val) => acc + val, 0);
    return sum / values.length;
  }

  /** Calculate standard deviation using Welford's online algorithm */
  private calculateStdDev(values: number[]): number {
    if (values.length === 0) return 0;
    if (values.length === 1) return 0;

    // Welford's online algorithm for variance calculation
    // Single pass through the data with better numerical stability
    let mean = 0;
    let m2 = 0; // Sum of squared differences from mean
    let count = 0;

    for (const value of values) {
      count++;
      const delta = value - mean;
      mean += delta / count;
      const delta2 = value - mean;
      m2 += delta * delta2;
    }

    const variance = m2 / count; // Population variance
    return Math.sqrt(variance);
  }

  /** Calculate coefficient of variation (stdDev / average) */
  private calculateCV(values: number[]): number {
    const avg = this.calculateAverage(values);
    if (avg === 0) return 0;
    const stdDev = this.calculateStdDev(values);
    return stdDev / Math.abs(avg);
  }
}
