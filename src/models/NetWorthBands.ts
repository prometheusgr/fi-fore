/** Year's net worth split into bands (#2583): the largest accounts, the rest as Other, what is owned and what is owed */

import type { GrowingAccountType } from "./AccountGrowth";

// Colours validated as one set, every pair apart for colour-blind readers; the chart draws at most this many accounts at once.
export const ACCOUNT_COLOUR_SLOTS = 4;

export type NetWorthBandKind = "account" | "other" | "owned" | "owed";

export interface NetWorthBand {
  key: string;
  label: string;
  kind: NetWorthBandKind;
  // An account band's colour slot, the one its ledger place prefers, moved to a free slot only when another drawn account holds it; null for Other, Owned and Owed.
  slot: number | null;
  // Year-end value, one per projected year; Owed is negative.
  values: number[];
}

/** One line of a year's detail: an account, or what is owned or owed, with the band it is drawn in */
export interface NetWorthBandLine {
  kind: "account" | "owned" | "owed";
  label: string;
  band: string;
  // % a year; null for what is owned (each thing has its own, #2611) or owed.
  rate: number | null;
  balances: number[];
  // Whole dollars, rounded by largest remainder so each year's lines add to that year's rounded net worth.
  whole: number[];
  // What growth added each year; null where the projection has no growth to show.
  growth: number[] | null;
  // The kind of plan money that lands here, the busiest account of its kind.
  lands: GrowingAccountType | null;
}

export interface NetWorthBands {
  years: number[];
  bands: NetWorthBand[];
  lines: NetWorthBandLine[];
}
