import { addMonths } from "../utils/dateUtils";
import { EVERY_N_MONTHS } from "../utils/forecastApplicability";
import { scoreMatch } from "./matchScore";

// The existing "medium" confidence bucket (#533): below it a match is a guess, not evidence a charge recurred.
export const START_MATCH_MIN_CONFIDENCE = 70;

const CADENCE_STEP_MONTHS: Record<string, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

export interface StartRecord {
  category: string;
  amount: number;
  frequency: string;
  interval_months?: number | null;
  notes?: string | null;
  account_type?: string | null;
}

export interface HistoryTransaction {
  id: number;
  date: string;
  description: string;
  amount: number;
  category: string;
  account_type?: string | null;
}

export interface ForecastStartSuggestion {
  startMonth: string;
  evidence: HistoryTransaction[];
}

export interface ForecastStartOptions {
  anchorMonth: string;
  categoryDescendants?: string[];
}

// The form says every_n_months; a stored item is monthly with interval_months (#1362).
function cadenceStep({ frequency, interval_months }: StartRecord): number | undefined {
  if (interval_months && (frequency === EVERY_N_MONTHS || frequency === "monthly")) return interval_months;
  return CADENCE_STEP_MONTHS[frequency];
}

/** Oldest month of the unbroken run of matching charges whose latest lands within one cadence step of the anchor month. */
export function findForecastStart(
  record: StartRecord,
  history: HistoryTransaction[],
  { anchorMonth, categoryDescendants = [] }: ForecastStartOptions,
): ForecastStartSuggestion {
  const step = cadenceStep(record);
  const none = { startMonth: anchorMonth, evidence: [] };
  if (!step) return none;

  const bestByMonth = bestMatchPerMonth(record, history, anchorMonth, categoryDescendants);
  let month = latestMatchedMonth(bestByMonth, addMonths(anchorMonth, -step));
  if (!month) return none;
  const evidence: HistoryTransaction[] = [];
  while (bestByMonth.has(month)) {
    evidence.push(bestByMonth.get(month)!.transaction);
    month = addMonths(month, -step);
  }
  return { startMonth: addMonths(month, step), evidence };
}

function latestMatchedMonth(
  bestByMonth: Map<string, unknown>,
  earliestAllowed: string,
): string | null {
  const latest = [...bestByMonth.keys()].sort().pop();
  return latest && latest >= earliestAllowed ? latest : null;
}

function bestMatchPerMonth(
  record: StartRecord,
  history: HistoryTransaction[],
  anchorMonth: string,
  categoryDescendants: string[],
): Map<string, { transaction: HistoryTransaction; confidence: number }> {
  const forecast = {
    category: record.category,
    forecasted_amount: record.amount,
    account_type: record.account_type,
    notes: record.notes,
  };
  const best = new Map<string, { transaction: HistoryTransaction; confidence: number }>();
  for (const transaction of history) {
    const month = transaction.date.slice(0, 7);
    if (month > anchorMonth) continue;
    const { confidence } = scoreMatch(forecast, transaction, categoryDescendants);
    if (confidence < START_MATCH_MIN_CONFIDENCE) continue;
    const current = best.get(month);
    if (!current || confidence > current.confidence) {
      best.set(month, { transaction, confidence });
    }
  }
  return best;
}
