import type { GrowingAccountType } from "../models/AccountGrowth";
import { ACCOUNT_COLOUR_SLOTS, type NetWorthBand, NetWorthBandLine, NetWorthBands } from "../models/NetWorthBands";
import type { DecadeProjection } from "../models/ProjectionSettings";

// Few enough bands to tell apart by colour, with Owned and Owed beside them; the rest fold into Other.
export const MAX_ACCOUNT_BANDS = 4;

interface AccountSeries {
  index: number;
  name: string;
  rate: number;
  balances: number[];
  growth: number[];
  lands: GrowingAccountType | null;
}

function accountSeries(projection: DecadeProjection): AccountSeries[] {
  const { accounts, cashLanding, investmentLanding } = projection.accountLedger;
  return accounts
    .map((account, index) => ({
      index,
      name: account.name,
      rate: account.rate,
      balances: projection.projections.map((row) => row.accountBalances[index] ?? 0),
      growth: projection.projections.map((row) => row.accountGrowth[index] ?? 0),
      lands: (index === cashLanding ? "cash" : index === investmentLanding ? "investment" : null) as GrowingAccountType | null,
    }))
    .filter((series) => series.balances.some((balance) => balance !== 0));
}

function largest(series: AccountSeries[]): Set<number> {
  if (series.length <= MAX_ACCOUNT_BANDS) return new Set(series.map((s) => s.index));
  const last = (s: AccountSeries) => Math.abs(s.balances[s.balances.length - 1]);
  const kept = [...series].sort((a, b) => last(b) - last(a)).slice(0, MAX_ACCOUNT_BANDS - 1);
  return new Set(kept.map((s) => s.index));
}

function sumYears(series: AccountSeries[], years: number): number[] {
  return Array.from({ length: years }, (_, i) => series.reduce((sum, s) => sum + s.balances[i], 0));
}

// Each kept account prefers the slot its ledger place gives it, so it keeps its colour at every range; a clash takes the next free slot.
function slotsOf(kept: AccountSeries[]): Map<number, number> {
  const taken = new Set<number>();
  const slotOf = new Map<number, number>();
  for (const s of kept) {
    let slot = s.index % ACCOUNT_COLOUR_SLOTS;
    while (taken.has(slot)) slot = (slot + 1) % ACCOUNT_COLOUR_SLOTS;
    taken.add(slot);
    slotOf.set(s.index, slot);
  }
  return slotOf;
}

function accountBands(series: AccountSeries[], years: number): { bands: NetWorthBand[]; bandOf: Map<number, string> } {
  const kept = largest(series);
  const bands: NetWorthBand[] = [];
  const bandOf = new Map<number, string>();
  const drawn = series.filter((s) => kept.has(s.index));
  const slotOf = slotsOf(drawn);
  drawn.forEach((s) => {
    const slot = slotOf.get(s.index)!;
    const key = `account-${slot}`;
    bands.push({ key, label: s.name, kind: "account", slot, values: s.balances });
    bandOf.set(s.index, key);
  });
  const rest = series.filter((s) => !kept.has(s.index));
  if (rest.length) {
    bands.push({ key: "other", label: `Other accounts (${rest.length})`, kind: "other", slot: null, values: sumYears(rest, years) });
    rest.forEach((s) => bandOf.set(s.index, "other"));
  }
  return { bands, bandOf };
}

function accountLine(s: AccountSeries, band: string): NetWorthBandLine {
  return { kind: "account", label: s.name, band, rate: s.rate, balances: s.balances, whole: [], growth: s.growth, lands: s.lands };
}

function heldLine(kind: "owned" | "owed", label: string, values: number[]): NetWorthBandLine {
  return { kind, label, band: kind, rate: null, balances: values, whole: [], growth: null, lands: null };
}

// Owned things gain or lose value at their rates (#2611): each year's change is the growth.
function ownedLine(values: number[]): NetWorthBandLine {
  return { ...heldLine("owned", "Owned", values), growth: values.map((value, i) => (i === 0 ? 0 : value - values[i - 1])) };
}

function wholeDollars(values: number[], total: number): number[] {
  const floors = values.map(Math.floor);
  const spare = total - floors.reduce((sum, n) => sum + n, 0);
  const byRemainder = values.map((v, i) => i).sort((a, b) => values[b] - floors[b] - (values[a] - floors[a]));
  const step = Math.sign(spare);
  if (step < 0) byRemainder.reverse();
  for (let k = 0; k < Math.abs(spare); k++) floors[byRemainder[k % byRemainder.length]] += step;
  return floors;
}

// Largest remainder per year, so the rows a year's table lists add exactly to the Net worth shown (#2613).
function roundRows(lines: NetWorthBandLine[], projection: DecadeProjection): void {
  projection.projections.forEach((row, i) => {
    const whole = wholeDollars(lines.map((line) => line.balances[i]), Math.round(row.endNetWorth));
    lines.forEach((line, j) => line.whole.push(whole[j]));
  });
}

/** Year's net worth as bands that sum to it each year: the largest accounts, Other, what is owned and what is owed (#2583) */
export function buildNetWorthBands(projection: DecadeProjection): NetWorthBands {
  const years = projection.projections.length;
  const series = accountSeries(projection);
  const { bands, bandOf } = accountBands(series, years);
  const lines = series.map((s) => accountLine(s, bandOf.get(s.index)!));
  const owned = projection.projections.map((row) => row.ownedValue);
  const owed = projection.projections.map((row) => row.creditBalance + row.loanBalance);
  if (owned.some((value) => value !== 0)) {
    bands.push({ key: "owned", label: "Owned", kind: "owned", slot: null, values: owned });
    lines.push(ownedLine(owned));
  }
  if (owed.some((value) => value !== 0)) {
    bands.push({ key: "owed", label: "Owed", kind: "owed", slot: null, values: owed });
    lines.push(heldLine("owed", "Owed", owed));
  }
  roundRows(lines, projection);
  return { years: projection.projections.map((row) => row.year), bands, lines };
}
