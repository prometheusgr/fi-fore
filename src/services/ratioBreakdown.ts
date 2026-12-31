import { bucketKey, bucketRank } from "./defaultCategoryBuckets";
import { type BucketSpendRow, categoryTotals } from "./monthMixForecast";
import { roundMoney } from "../utils/moneyUtils";
import type { BudgetRatioSummary, RatioBreakdown, RatioBreakdownBucket } from "../models/BudgetRatio";

function partsOf(bucket: string, rows: BucketSpendRow[]): RatioBreakdownBucket["parts"] {
  return categoryTotals(rows.filter((row) => bucketKey(row.bucket) === bucketKey(bucket))).filter((part) => part.amount !== 0);
}

export function ratioBreakdown(summary: BudgetRatioSummary, rows: BucketSpendRow[]): RatioBreakdown {
  const ordered = [...summary.ratios].sort((a, b) => bucketRank(a.categoryName) - bucketRank(b.categoryName));
  const buckets = ordered.map((ratio) => {
    const amount = summary.actualAmounts?.[ratio.categoryName.toLowerCase()] ?? 0;
    const parts = partsOf(ratio.categoryName, rows);
    const explained = parts.reduce((total, part) => total + part.amount, 0);
    return {
      bucket: ratio.categoryName,
      colorCode: ratio.colorCode,
      amount,
      share: ratio.actualPercentage,
      parts,
      rest: roundMoney(amount - explained),
    };
  });
  return {
    total: roundMoney(buckets.reduce((total, bucket) => total + bucket.amount, 0)),
    buckets,
    uncategorized: summary.uncategorizedAmount ?? 0,
  };
}
