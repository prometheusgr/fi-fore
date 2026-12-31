import type { MonthlyReconciliation } from "../models/Reconciliation";
import { getCurrentDate } from "../utils/dateUtils";
import type { ReviewCountCache } from "./ReviewCountCache";

export interface MonthReconciler {
  getMonthlyReconciliation(month: string, accountTypes: string[]): Promise<MonthlyReconciliation>;
}

/** A month's reconciliation, read once while the household's data holds still (#2678); callers only read it */
export function sharedReconciliation(
  cache: Pick<ReviewCountCache, "read">,
  inner: MonthReconciler,
  today: () => Promise<string>,
): MonthReconciler {
  return {
    async getMonthlyReconciliation(month, accountTypes) {
      const key = ["reconciliation", month, accountTypes.join(","), await today(), getCurrentDate()].join("|");
      return cache.read(key, () => inner.getMonthlyReconciliation(month, accountTypes));
    },
  };
}
