export interface SparklineOptions {
  width: number;
  height: number;
  // A CSS colour, a token: `var(--needs)`.
  stroke: string;
  // The plan, month by month, drawn dashed behind the line.
  plan?: (number | null)[];
}

const PAD = 4;

function scale(values: number[], height: number): (value: number) => number {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  return (value) => PAD + (height - 2 * PAD) * (1 - (value - low) / span);
}

function points(values: (number | null)[], x: (i: number) => number, y: (value: number) => number): string {
  return values.flatMap((value, i) => (value === null ? [] : [`${x(i).toFixed(1)},${y(value).toFixed(1)}`])).join(" ");
}

/** A month-by-month line, the plan dashed behind it; decoration, so the figures beside it carry the meaning */
export function renderSparkline(values: (number | null)[], options: SparklineOptions): string {
  const { width, height, stroke, plan = [] } = options;
  const known = [...values, ...plan].filter((value): value is number => value !== null);
  if (values.filter((value) => value !== null).length < 2) return "";
  const y = scale(known, height);
  const step = values.length > 1 ? (width - 2 * PAD) / (values.length - 1) : 0;
  const x = (i: number) => PAD + i * step;
  const planLine = plan.some((value) => value !== null)
    ? `<polyline class="month-spark-plan" points="${points(plan, x, y)}" fill="none" stroke="var(--text-muted)" stroke-width="1" stroke-dasharray="3 3"/>`
    : "";
  const last = values.reduce<number>((found, value, i) => (value === null ? found : i), -1);
  return `<svg class="month-spark" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false">${planLine}<polyline points="${points(values, x, y)}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/><circle cx="${x(last).toFixed(1)}" cy="${y(values[last]!).toFixed(1)}" r="3" fill="${stroke}"/></svg>`;
}
