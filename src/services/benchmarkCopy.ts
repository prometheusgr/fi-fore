import type { BandBenchmark } from "./incomeBand";

// PRODUCT.md › Stance: a band figure calibrates, it never ranks the household or names a dollar amount (#615).
const NOT_CALIBRATION: RegExp[] = [
  /percentile/i,
  /\b\d+(st|nd|rd|th)\b/i,
  /\b(better|worse)\s+than\b/i,
  /\b(more|less|fewer)\s+than\s+\d/i,
  /\b(ahead of|behind)\s+(\d|most|many)/i,
  /\d+\s*(%|percent)\s+of\s+(people|households|families|consumers|others|you)/i,
  /\b\d+\s+(in|out of)\s+\d+\b/i,
  /\$\s?\d/,
  /\d[\d,.]*\s*(USD|dollars?)\b/i,
];

export function assertCalibrationCopy(text: string): string {
  const breach = NOT_CALIBRATION.find((pattern) => pattern.test(text));
  if (breach) throw new Error(`Benchmark copy must be calibration, not ranking or dollars: "${text}"`);
  return text;
}

// Static copy: benchmarkCopy.test.js runs the guard on every line, so a render never throws.
export function benchmarkFootnotes(benchmark: BandBenchmark): string[] {
  const lines = [
    "Band: a typical household in your income band, as a share of income before taxes, derived by fi-fore from the BLS Consumer Expenditure Survey 2024. Your ratios use the income in your accounts, usually take-home pay. A reference point, not a goal.",
    "† Savings band counts pension and Social Security deductions only, not transfers to savings or brokerage accounts, so read it as a floor.",
  ];
  if (benchmark.expendituresExceedIncome) {
    lines.push("Households in this band report spending above their reported income, so band figures can run above 100%.");
  }
  return lines;
}
