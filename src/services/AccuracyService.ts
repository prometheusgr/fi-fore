import { ForecastRepository } from "../repositories/ForecastRepository";
import { TransactionRepository } from "../repositories/TransactionRepository";
import { hasAnchorMonth } from "../utils/forecastApplicability";
import {
  ReconciliationAccuracy,
  MonthlyReconciliation,
  countsTowardPlan,
} from "../models/Reconciliation";

import { accountTypeOf } from "../models/Account";
/** Service responsible for calculating forecast accuracy metrics and alignment checks */
export class AccuracyService {
  private forecastRepo: ForecastRepository;
  private transactionRepo: TransactionRepository;

  constructor(
    forecastRepo: ForecastRepository,
    transactionRepo: TransactionRepository,
  ) {
    this.forecastRepo = forecastRepo;
    this.transactionRepo = transactionRepo;
  }

  /** Calculate forecast accuracy over a period of months */
  async calculateAccuracy(
    startMonth: string,
    endMonth: string,
    getMonthlyReconciliation: (month: string) => Promise<MonthlyReconciliation>,
  ): Promise<ReconciliationAccuracy> {
    const months: string[] = [];
    let currentMonth = startMonth;

    // Generate month list
    while (currentMonth <= endMonth) {
      months.push(currentMonth);
      const [year, month] = currentMonth.split("-").map(Number);
      const nextDate = new Date(year, month, 1); // month is already 0-indexed after we add 1
      currentMonth = `${nextDate.getFullYear()}-${String(
        nextDate.getMonth() + 1,
      ).padStart(2, "0")}`;
    }

    const monthlyAccuracyData: {
      month: string;
      forecast_accuracy: number;
      match_rate: number;
      variance: number;
    }[] = [];

    let totalVariance = 0;
    let totalMatchRate = 0;
    let totalAccuracy = 0;

    // Calculate metrics for each month
    for (const month of months) {
      const reconciliation = await getMonthlyReconciliation(month);
      const { summary } = reconciliation;

      // Calculate accuracy (how close we were to actual)
      const forecastAccuracy =
        Math.abs(summary.net_forecasted) > 0
          ? 100 -
            Math.min(
              100,
              (Math.abs(summary.net_variance) /
                Math.abs(summary.net_forecasted)) *
                100,
            )
          : 100;

      monthlyAccuracyData.push({
        month,
        forecast_accuracy: forecastAccuracy,
        match_rate: summary.match_rate,
        variance: summary.net_variance,
      });

      totalVariance += Math.abs(summary.net_variance);
      totalMatchRate += summary.match_rate;
      totalAccuracy += forecastAccuracy;
    }

    // Calculate category-level performance
    const categoryMap = new Map<
      string,
      {
        totalVariance: number;
        count: number;
        matchedCount: number;
      }
    >();

    for (const month of months) {
      const reconciliation = await getMonthlyReconciliation(month);

      for (const forecast of reconciliation.forecast_items.filter(
        countsTowardPlan,
      )) {
        const category = forecast.category;
        if (!categoryMap.has(category)) {
          categoryMap.set(category, {
            totalVariance: 0,
            count: 0,
            matchedCount: 0,
          });
        }

        const stats = categoryMap.get(category)!;
        stats.count++;
        if (forecast.is_matched) {
          stats.matchedCount++;
          stats.totalVariance += Math.abs(forecast.variance || 0);
        }
      }
    }

    const categoryPerformance = Array.from(categoryMap.entries()).map(
      ([category, stats]) => {
        const avgVariance =
          stats.matchedCount > 0 ? stats.totalVariance / stats.matchedCount : 0;
        const avgAccuracy =
          stats.matchedCount > 0
            ? 100 - Math.min(100, (avgVariance / stats.matchedCount) * 100)
            : 0;

        return {
          category,
          avg_accuracy: avgAccuracy,
          avg_variance: avgVariance,
          times_forecasted: stats.count,
          times_matched: stats.matchedCount,
        };
      },
    );

    return {
      start_month: startMonth,
      end_month: endMonth,
      months_analyzed: months.length,
      overall: {
        avg_forecast_accuracy:
          months.length > 0 ? totalAccuracy / months.length : 0,
        avg_match_rate: months.length > 0 ? totalMatchRate / months.length : 0,
        total_variance: totalVariance,
      },
      monthly_accuracy: monthlyAccuracyData,
      category_performance: categoryPerformance,
    };
  }

  /** Check if forecast and transaction account types align */
  async checkAccountTypeAlignment(
    forecastItemId: number,
    transactionId: number,
  ): Promise<{
    needsAlignment: boolean;
    forecastAccountType: string;
    transactionAccountType: string;
    forecastCategory: string;
  }> {
    const forecast = await this.forecastRepo.getById(forecastItemId);
    const transaction = await this.transactionRepo.getById(transactionId);

    if (!forecast || !transaction) {
      throw new Error("Forecast or transaction not found");
    }

    console.log("[DEBUG checkAccountTypeAlignment] Transaction:", {
      id: transaction.id,
      description: transaction.description,
      account: transaction.account,
      account_type: transaction.account_type,
    });

    const forecastAccountType = accountTypeOf(forecast.account_type);
    const transactionAccountType =
      accountTypeOf(transaction.account_type?.toLowerCase());

    const needsAlignment = forecastAccountType !== transactionAccountType;

    console.log("[DEBUG checkAccountTypeAlignment] Result:", {
      forecastAccountType,
      transactionAccountType,
      needsAlignment,
    });

    return {
      needsAlignment,
      forecastAccountType,
      transactionAccountType,
      forecastCategory: forecast.category,
    };
  }

  /** Check if forecast and transaction months align */
  async checkMonthAlignment(
    forecastItemId: number,
    transactionId: number,
  ): Promise<{
    needsAlignment: boolean;
    forecastMonth: string | null;
    transactionMonth: string;
    forecastFrequency: string;
    forecastCategory: string;
  }> {
    const forecast = await this.forecastRepo.getById(forecastItemId);
    const transaction = await this.transactionRepo.getById(transactionId);

    if (!forecast || !transaction) {
      throw new Error("Forecast or transaction not found");
    }

    const transactionMonth = transaction.date.substring(0, 7); // Extract YYYY-MM
    const forecastMonth = forecast.target_month ?? null;

    // Check alignment for yearly and quarterly forecasts
    // Prompt if: 1) target_month is null (not set yet), or 2) target_month differs from transaction month
    const needsAlignment =
      hasAnchorMonth(forecast) &&
      (forecastMonth === null || forecastMonth !== transactionMonth);

    return {
      needsAlignment,
      forecastMonth,
      transactionMonth,
      forecastFrequency: forecast.frequency,
      forecastCategory: forecast.category,
    };
  }
}
