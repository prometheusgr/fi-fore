/** Net worth by year as lines (#2466): plan solid, each what-if dashed, Together dotted; What-if leads with it, Year's plan page reuses it (#2485) */

import { escapeHtml, formatMoney } from "../BaseView";

export type NetWorthLineStyle = "solid" | "dashed" | "dotted";

export interface NetWorthSeries {
  // Put on the line and its legend entry, so a page can show one series at a time.
  key: string;
  label: string;
  style: NetWorthLineStyle;
  // Net worth at the end of each year.
  values: Record<number, number>;
  // Extra class on the line and its legend entry, e.g. is-phone-hidden.
  className?: string;
}

/** A filled band under the lines (#2583): bands stack up from $0, a negative one down from it, so together they add to the net worth line */
export interface ChartBand {
  key: string;
  label: string;
  fill: string;
  // Hatched as well as coloured, for a band that is no account.
  pattern?: "hatch";
  values: Record<number, number>;
}

export interface NetWorthChartOptions {
  title: string;
  fromYear: number;
  toYear: number;
  series: NetWorthSeries[];
  bands?: ChartBand[];
  // With bands: a pointer target over each year, this one marked.
  pickYear?: number;
}

const MINUS = "−";
// The lines' own space; the SVG stretches to its box and the strokes keep their width.
const VIEW = 1000;
// Few enough lines to read at phone width, enough to place a value.
const TARGET_TICKS = 4;
const DASHED_COLORS = ["var(--series-2)", "var(--series-7)", "var(--series-6)"];
const DASHES = ["8 5", "12 4 3 4", "4 4"];

interface Drawn {
  color: string;
  dash: string;
  width: number;
}

function drawn(series: NetWorthSeries, dashedIndex: number): Drawn {
  if (series.style === "solid") return { color: "var(--series-1)", dash: "", width: 3 };
  if (series.style === "dotted") return { color: "var(--text)", dash: "1 6", width: 3 };
  return { color: DASHED_COLORS[dashedIndex % DASHED_COLORS.length], dash: DASHES[dashedIndex % DASHES.length], width: 2.5 };
}

function signedWhole(amount: number): string {
  const text = formatMoney(Math.abs(amount), { whole: true });
  return amount < 0 && text !== "$0" ? `${MINUS}${text}` : text;
}

/** Axis money: $40K, $1.25M, −$80K */
export function compactMoney(amount: number): string {
  const size = Math.abs(amount);
  const sign = amount < 0 ? MINUS : "";
  if (size >= 1_000_000) return `${sign}$${Number((size / 1_000_000).toFixed(2))}M`;
  if (size >= 1_000) return `${sign}$${Number((size / 1_000).toFixed(1))}K`;
  return `${sign}$${Math.round(size)}`;
}

/** Round steps that span the values and $0 */
export function niceTicks(min: number, max: number): number[] {
  const low = Math.min(min, 0);
  const high = Math.max(max, 0);
  const raw = (high - low || 1) / TARGET_TICKS;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = Math.floor(low / step) * step; v < high + step; v += step) {
    ticks.push(Math.round(v));
    if (v >= high) break;
  }
  return ticks;
}

function yearsOf(options: NetWorthChartOptions): number[] {
  return Array.from({ length: options.toYear - options.fromYear + 1 }, (_, i) => options.fromYear + i);
}

function pointsOf(series: NetWorthSeries, years: number[], x: (year: number) => number, y: (value: number) => number): string {
  return years
    .filter((year) => series.values[year] !== undefined)
    .map((year) => `${x(year).toFixed(1)},${y(series.values[year]).toFixed(1)}`)
    .join(" ");
}

function lastValue(series: Pick<NetWorthSeries, "values">, toYear: number): { year: number; value: number } | null {
  const years = Object.keys(series.values).map(Number).filter((year) => year <= toYear).sort((a, b) => b - a);
  return years.length ? { year: years[0], value: series.values[years[0]] } : null;
}

function endWords(series: Pick<NetWorthSeries, "values">, toYear: number): string {
  const last = lastValue(series, toYear);
  return last ? `${signedWhole(last.value)} by ${last.year}` : "";
}

function sample(line: Drawn): string {
  return `<svg class="nw-chart-sample" viewBox="0 0 28 8" aria-hidden="true" focusable="false"><line x1="1" y1="4" x2="27" y2="4" stroke="${line.color}" stroke-width="${line.width}" stroke-linecap="round"${line.dash ? ` stroke-dasharray="${line.dash}"` : ""}/></svg>`;
}

function extraClass(series: NetWorthSeries): string {
  return series.className ? ` ${escapeHtml(series.className)}` : "";
}

const SWATCH_HATCH = '<path d="M-1 5L5 -1M-1 11L11 -1M3 15L15 3M9 15L15 9" stroke="var(--surface)" stroke-width="2"/>';

/** A band's key mark: its colour, hatched as the band is */
export function bandSwatch(fill: string, hatch: boolean): string {
  return `<svg class="nw-chart-swatch" viewBox="0 0 14 14" aria-hidden="true" focusable="false"><rect width="14" height="14" rx="3" fill="${escapeHtml(fill)}"/>${hatch ? SWATCH_HATCH : ""}</svg>`;
}

function legend(options: NetWorthChartOptions, lines: Drawn[]): string {
  const items = options.series
    .map((s, i) => `<li class="nw-chart-key${extraClass(s)}" data-series="${escapeHtml(s.key)}">${sample(lines[i])}<span class="nw-chart-name">${escapeHtml(s.label)}</span> <span class="nw-chart-end">${endWords(s, options.toYear)}</span></li>`)
    .join("");
  const bands = (options.bands ?? [])
    .map((b) => `<li class="nw-chart-key is-band" data-series="${escapeHtml(b.key)}">${bandSwatch(b.fill, b.pattern === "hatch")}<span class="nw-chart-name">${escapeHtml(b.label)}</span> <span class="nw-chart-end">${endWords(b, options.toYear)}</span></li>`)
    .join("");
  return `<ul class="nw-chart-legend" data-testid="net-worth-legend">${items}${bands}</ul>`;
}

interface Stacked {
  band: ChartBand;
  low: number[];
  high: number[];
}

// Each year, positive values stack up from $0 and negative ones down from it, in band order.
function stackBands(bands: ChartBand[], years: number[]): Stacked[] {
  const up = years.map(() => 0);
  const down = years.map(() => 0);
  return bands.map((band) => {
    const low: number[] = [];
    const high: number[] = [];
    years.forEach((year, i) => {
      const value = band.values[year] ?? 0;
      const base = value >= 0 ? up[i] : down[i];
      if (value >= 0) up[i] += value;
      else down[i] += value;
      low.push(Math.min(base, base + value));
      high.push(Math.max(base, base + value));
    });
    return { band, low, high };
  });
}

function stackExtent(stacked: Stacked[]): number[] {
  return stacked.flatMap((s) => [...s.low, ...s.high]);
}

// One id per chart, so two banded charts on a page each keep their own hatch.
function hatchId(title: string): string {
  return `nw-chart-hatch-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

function hatchDefs(bands: ChartBand[], id: string): string {
  if (!bands.some((b) => b.pattern === "hatch")) return "";
  return `<defs><pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="var(--surface)" stroke-width="3"/></pattern></defs>`;
}

function bandShapes(stacked: Stacked[], years: number[], x: (year: number) => number, y: (value: number) => number, hatch: string): string {
  return stacked
    .map(({ band, low, high }) => {
      const top = years.map((year, i) => `${x(year).toFixed(1)},${y(high[i]).toFixed(1)}`);
      const base = years.map((year, i) => `${x(year).toFixed(1)},${y(low[i]).toFixed(1)}`).reverse();
      const shape = `<polygon class="nw-chart-band" data-band="${escapeHtml(band.key)}" points="${[...top, ...base].join(" ")}" fill="${escapeHtml(band.fill)}" stroke="var(--surface)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
      const overlay = band.pattern === "hatch" ? `<polygon points="${[...top, ...base].join(" ")}" fill="url(#${hatch})" stroke="none"/>` : "";
      return `${shape}${overlay}`;
    })
    .join("");
}

const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;

// Each year's slice of the plot, centred on it and kept inside the plot's edges.
function targetSpan(year: number, years: number[], x: (year: number) => number): { left: number; right: number } {
  const half = years.length > 1 ? (x(years[1]) - x(years[0])) / VIEW / 2 : 0.5;
  const at = x(year) / VIEW;
  return { left: Math.max(0, at - half), right: Math.min(1, at + half) };
}

function yearTargets(options: NetWorthChartOptions, years: number[], x: (year: number) => number): string {
  if (!options.bands?.length || options.pickYear === undefined) return "";
  const targets = years
    .map((year) => {
      const { left, right } = targetSpan(year, years, x);
      const picked = year === options.pickYear;
      return `<button type="button" role="radio" class="nw-chart-target" data-action="pick-year" data-year="${year}" data-x="${percent(x(year) / VIEW)}" style="left: ${percent(left)}; width: ${percent(right - left)}" aria-label="${year}" aria-checked="${picked}" tabindex="${picked ? 0 : -1}"></button>`;
    })
    .join("");
  const marker = `<span class="nw-chart-marker" data-testid="net-worth-marker" data-year="${options.pickYear}" style="left: ${percent(x(options.pickYear) / VIEW)}" aria-hidden="true"></span>`;
  return `${marker}<div class="nw-chart-targets" role="radiogroup" aria-label="Year shown below the chart">${targets}</div>`;
}

function grid(ticks: number[], y: (value: number) => number, crosses: boolean): { lines: string; labels: string } {
  const lines = ticks
    .map((t) => `<line class="nw-chart-grid${t === 0 ? " is-zero" : ""}" x1="0" x2="${VIEW}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" vector-effect="non-scaling-stroke"/>`)
    .join("");
  const labels = ticks
    .map((t) => {
      const zero = t === 0 && crosses ? ' data-testid="net-worth-zero"' : "";
      return `<span class="nw-chart-tick${t === 0 ? " is-zero" : ""}" style="top: ${((y(t) / VIEW) * 100).toFixed(2)}%"${zero}>${compactMoney(t)}</span>`;
    })
    .join("");
  return { lines, labels };
}

function labelStep(count: number): number {
  if (count <= 12) return 2;
  if (count <= 25) return 5;
  return 10;
}

function yearLabels(years: number[], x: (year: number) => number): string {
  const step = labelStep(years.length);
  const first = years[0];
  return years
    .map((year, i) => {
      const major = i === 0 || i === years.length - 1 || (year - first) % step === 0;
      return `<span class="nw-chart-year${major ? "" : " is-minor"}" style="left: ${((x(year) / VIEW) * 100).toFixed(2)}%">${year}</span>`;
    })
    .join("");
}

export function renderNetWorthChart(options: NetWorthChartOptions): string {
  const years = yearsOf(options);
  const stacked = stackBands(options.bands ?? [], years);
  const values = [...options.series.flatMap((s) => years.map((year) => s.values[year]).filter((v): v is number => v !== undefined)), ...stackExtent(stacked)];
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const [bottom, top] = [ticks[0], ticks[ticks.length - 1]];
  const span = options.toYear - options.fromYear || 1;
  const x = (year: number) => ((year - options.fromYear) / span) * VIEW;
  const y = (value: number) => ((top - value) / (top - bottom || 1)) * VIEW;
  let dashed = 0;
  const lines = options.series.map((s) => drawn(s, s.style === "dashed" ? dashed++ : 0));
  const polylines = options.series
    .map(
      (s, i) =>
        `${stacked.length ? `<polyline class="nw-chart-halo" points="${pointsOf(s, years, x, y)}" fill="none" stroke="var(--surface)" stroke-width="${lines[i].width + 3}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ""}<polyline class="nw-chart-line${extraClass(s)}" data-series="${escapeHtml(s.key)}" data-line-style="${s.style}" points="${pointsOf(s, years, x, y)}" fill="none" stroke="${lines[i].color}" stroke-width="${lines[i].width}" stroke-linecap="round" stroke-linejoin="round"${lines[i].dash ? ` stroke-dasharray="${lines[i].dash}"` : ""} vector-effect="non-scaling-stroke"/>`,
    )
    .join("");
  const axis = grid(ticks, y, Math.min(...values) < 0);
  const named = [...options.series, ...(options.bands ?? [])];
  const summary = `${options.title}: ${named.map((s) => `${s.label} ${endWords(s, options.toYear)}`).join(", ")}`;
  return `<figure class="nw-chart" data-testid="net-worth-chart">
    <figcaption class="nw-chart-title">${escapeHtml(options.title)}</figcaption>
    <div class="nw-chart-plot">
      <div class="nw-chart-picture" role="img" aria-label="${escapeHtml(summary)}">
      ${axis.labels}
      <svg class="nw-chart-svg" viewBox="0 0 ${VIEW} ${VIEW}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${hatchDefs(options.bands ?? [], hatchId(options.title))}${axis.lines}${bandShapes(stacked, years, x, y, hatchId(options.title))}${polylines}</svg>
      ${yearLabels(years, x)}
      </div>
      ${yearTargets(options, years, x)}
    </div>
    ${legend(options, lines)}
  </figure>`;
}

export function getNetWorthChartStyles(): string {
  return `
    .nw-chart { margin: 0; min-width: 0; display: flex; flex-direction: column; gap: var(--space-2); }
    .nw-chart-title { font-weight: 600; font-size: var(--text-sm); }
    .nw-chart-plot { position: relative; height: 220px; margin: var(--space-2) 0 var(--space-5) 3.5rem; }
    .nw-chart-svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
    .nw-chart-grid { stroke: var(--border); stroke-width: 1; }
    .nw-chart-grid.is-zero { stroke: var(--text-muted); stroke-width: 1.5; }
    .nw-chart-tick { position: absolute; right: calc(100% + var(--space-2)); transform: translateY(-50%); font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
    .nw-chart-tick.is-zero { color: var(--text); font-weight: 600; }
    .nw-chart-year { position: absolute; top: calc(100% + var(--space-1)); transform: translateX(-50%); font-size: var(--text-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }
    .nw-chart-year.is-minor { display: none; }
    .nw-chart-legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); margin: 0; padding: 0; list-style: none; font-size: var(--text-sm); }
    .nw-chart-key { display: inline-flex; align-items: center; gap: var(--space-1); }
    .nw-chart-sample { width: 28px; height: 8px; flex: none; }
    .nw-chart-name { font-weight: 600; }
    .nw-chart-swatch { width: 14px; height: 14px; flex: none; }
    .nw-chart-picture { position: absolute; inset: 0; }
    .nw-chart-targets { position: absolute; inset: 0; }
    .nw-chart-target { position: absolute; top: 0; bottom: 0; padding: 0; border: 0; background: transparent; cursor: pointer; }
    .nw-chart-target:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: -2px; }
    .nw-chart-marker { position: absolute; top: 0; bottom: 0; width: 0; border-left: 1.5px dashed var(--text-muted); pointer-events: none; }
    .nw-chart-end { color: var(--text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
    @media (max-width: 767.98px) {
      .nw-chart-plot { height: 180px; margin-right: var(--space-4); }
    }
  `;
}
