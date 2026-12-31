import { AccountType } from "../models/Account";
import { ForecastService, MAX_PROJECTION_LEAD_MONTHS } from "./ForecastService";
import { ReconciliationService } from "./ReconciliationService";
import { getCurrentMonth, monthsBetween } from "../utils/dateUtils";
import { remainingPlanNet } from "../utils/accountBalances";
import type { StartingCashProjection } from "../models/CashStatusBreakdown";

interface FutureMonthCashServices {
  forecastService: ForecastService;
  reconciliationService: ReconciliationService;
}

/** A future month opens at the projected end of the month before: today's cash, what's still to come this month, then each month's cash plan (#679) */
export async function projectStartingCash(
  { forecastService, reconciliationService }: FutureMonthCashServices,
  month: string,
  todayCash: number,
  thisMonth: string = getCurrentMonth(),
): Promise<StartingCashProjection | null> {
  const lead = Math.min(monthsBetween(thisMonth, month), MAX_PROJECTION_LEAD_MONTHS);
  if (lead <= 0) return null;

  const [reconciliation, projection] = await Promise.all([
    reconciliationService.getMonthlyReconciliation(thisMonth, [AccountType.CASH]),
    forecastService.getForecastProjection(lead, thisMonth, true),
  ]);
  const between = projection.months.slice(1);
  const cashNet = projection.monthlyNetForecastByType[AccountType.CASH] ?? {};
  const cardPaymentsThisMonth = (projection.cardPayments ?? [])
    .filter((payment) => payment.month === thisMonth)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const restOfThisMonthNet = remainingPlanNet(reconciliation) - cardPaymentsThisMonth;
  const betweenMonths = between.map((m) => ({ month: m, net: cashNet[m] ?? 0 }));
  const betweenNet = betweenMonths.reduce((sum, { net }) => sum + net, 0);

  return {
    todayCash,
    thisMonth,
    restOfThisMonthNet,
    betweenFrom: between[0] ?? null,
    betweenTo: between[between.length - 1] ?? null,
    betweenNet,
    betweenMonths,
    startingCash: todayCash + restOfThisMonthNet + betweenNet,
  };
}
