import { formatMoney } from "../BaseView";
import { bucketKey } from "../../models/Bucket";

export const MINUS = "−";

export function dollars(amount: number): string {
  return formatMoney(Math.abs(amount), { whole: true });
}

// Whole dollars on screen; the tooltip keeps cents (UX.md › Money).
export function centsTitle(amount: number): string {
  return formatMoney(Math.abs(amount));
}

export function signedCents(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  if (rounded === 0) return `±${formatMoney(0)}`;
  return `${rounded > 0 ? "+" : MINUS}${formatMoney(Math.abs(rounded))}`;
}

export function signedDollars(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded === 0) return `±${dollars(0)}`;
  return `${rounded > 0 ? "+" : MINUS}${dollars(rounded)}`;
}

export function signedPoints(points: number): string {
  if (points === 0) return "±0";
  return points > 0 ? `+${points}` : `${MINUS}${-points}`;
}

// Savings passes its target as "above", not "over": above is off-balance too, read as the trade, not a win.
export function gapWord(bucket: string, gap: number): string {
  if (Math.round(gap) === 0) return "on";
  if (gap < 0) return "under";
  return bucketKey(bucket) === "savings" ? "above" : "over";
}
