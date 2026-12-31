import type { RecurringFrequency, RecurringProposal, UnplannedRecurring, UnplannedRecurringPart } from "../models/RecurringProposal";
import { READING_NAMED_PARTS } from "./readings";

// Under $10 a month the whole line is less than one takeaway lunch; saying it costs more attention than it reports.
export const UNPLANNED_RECURRING_MIN_MONTHLY = 10;

const MONTHS_PER_CYCLE: Record<RecurringFrequency, number> = { monthly: 1, quarterly: 3, yearly: 12 };

const OTHER = "other";

/** What one charge costs a month on average, as a positive amount. */
export function monthlyEquivalent(proposal: Pick<RecurringProposal, "amount" | "frequency">): number {
  return Math.abs(proposal.amount) / MONTHS_PER_CYCLE[proposal.frequency];
}

const isCharge = (proposal: RecurringProposal) => proposal.amount < 0;

function byCategory(charges: RecurringProposal[]): UnplannedRecurringPart[] {
  const parts = new Map<string, UnplannedRecurringPart>();
  for (const charge of charges) {
    const part = parts.get(charge.category) ?? { category: charge.category, count: 0, monthly: 0, categories: [charge.category] };
    part.count += 1;
    part.monthly += monthlyEquivalent(charge);
    parts.set(charge.category, part);
  }
  return [...parts.values()].sort((a, b) => b.monthly - a.monthly || a.category.localeCompare(b.category));
}

function foldRest(parts: UnplannedRecurringPart[]): UnplannedRecurringPart[] {
  if (parts.length <= READING_NAMED_PARTS + 1) return parts;
  const rest = parts.slice(READING_NAMED_PARTS);
  const other = {
    category: OTHER,
    count: rest.reduce((sum, part) => sum + part.count, 0),
    monthly: rest.reduce((sum, part) => sum + part.monthly, 0),
    categories: rest.map((part) => part.category),
  };
  return [...parts.slice(0, READING_NAMED_PARTS), other];
}

/** The recurring charges no plan item covers: how many, what they cost a month, and by category, largest first (#1469). */
export function unplannedRecurring(uncovered: RecurringProposal[]): UnplannedRecurring | null {
  const charges = uncovered.filter(isCharge);
  const monthly = charges.reduce((sum, charge) => sum + monthlyEquivalent(charge), 0);
  if (charges.length === 0 || monthly < UNPLANNED_RECURRING_MIN_MONTHLY) return null;
  return { count: charges.length, monthly, parts: foldRest(byCategory(charges)) };
}

/** The transactions behind the uncovered charges in these categories. */
export function unplannedChargeIds(uncovered: RecurringProposal[], categories: string[]): number[] {
  const wanted = new Set(categories);
  return uncovered.filter((p) => isCharge(p) && wanted.has(p.category)).flatMap((p) => p.evidence.map((e) => e.id));
}
