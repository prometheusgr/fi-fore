const CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const WHOLE_DOLLARS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

// `|| 0` drops the sign of a balance that rounds to -0.
function roundToDollars(amount: number): number {
  return Math.sign(amount) * Math.round(Math.abs(amount)) || 0;
}

/** Formats a number as currency using US locale; `whole` rounds to dollars, as FormatMoney.format() does */
export function formatMoney(amount: number, { whole = false }: { whole?: boolean } = {}): string {
  return whole ? WHOLE_DOLLARS.format(roundToDollars(amount)) : CENTS.format(amount);
}
