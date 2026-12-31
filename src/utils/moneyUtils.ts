/** Money and percentage utilities for precise financial calculations */

/** Round a number to a specified number of decimal places */
export function round(value: number, decimals: number = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/** Round a monetary amount to 2 decimal places (cents) */
export function roundMoney(amount: number): number {
  return round(amount, 2);
}

/** Calculate percentages that are guaranteed to sum to exactly 100% */
export function calculatePercentages(
  values: number[],
  decimals: number = 2
): number[] {
  const total = values.reduce((sum, v) => sum + v, 0);

  if (total === 0) {
    return values.map(() => 0);
  }

  const factor = Math.pow(10, decimals);
  const target = 100 * factor; // 10000 for 2 decimals

  // Calculate raw percentages scaled to integers
  const rawPercentages = values.map((v) => (v / total) * target);

  // Floor all values first
  const floored = rawPercentages.map((p) => Math.floor(p));

  // Calculate how much we're short
  const currentSum = floored.reduce((sum, v) => sum + v, 0);
  const remainder = target - currentSum;

  // Calculate remainders (fractional parts)
  const remainders = rawPercentages.map((p, i) => ({
    index: i,
    remainder: p - floored[i],
  }));

  // Sort by remainder descending
  remainders.sort((a, b) => b.remainder - a.remainder);

  // Distribute the remainder to items with largest fractional parts
  const result = [...floored];
  for (let i = 0; i < remainder && i < remainders.length; i++) {
    result[remainders[i].index]++;
  }

  // Convert back to decimal percentages
  return result.map((v) => v / factor);
}

/**
 * Check if two money amounts are equal (within floating point tolerance).
 * Only use this for comparing calculated results, not for business logic.
 *
 * @param a - First amount
 * @param b - Second amount
 * @returns True if amounts are effectively equal
 */
export function moneyEquals(a: number, b: number): boolean {
  // Two amounts are equal if they round to the same cent value
  return roundMoney(a) === roundMoney(b);
}

/** Add multiple money amounts together with proper precision */
export function addMoney(...amounts: number[]): number {
  return roundMoney(amounts.reduce((sum, a) => sum + a, 0));
}

/** Subtract money amounts with proper precision */
export function subtractMoney(minuend: number, subtrahend: number): number {
  return roundMoney(minuend - subtrahend);
}

/** Calculate a percentage of a money amount */
export function percentageOf(amount: number, percentage: number): number {
  return roundMoney((amount * percentage) / 100);
}

/** Calculate what percentage one amount is of another */
export function asPercentage(
  part: number,
  whole: number,
  decimals: number = 2
): number {
  if (whole === 0) return 0;
  return round((part / whole) * 100, decimals);
}

/**
 * Validate that percentages sum to 100% exactly.
 * After using calculatePercentages(), this should always return true.
 *
 * @param percentages - Array of percentages to validate
 * @returns True if percentages sum to exactly 100
 */
export function percentagesSumTo100(percentages: number[]): boolean {
  const sum = percentages.reduce((s, p) => s + p, 0);
  return round(sum, 2) === 100;
}
