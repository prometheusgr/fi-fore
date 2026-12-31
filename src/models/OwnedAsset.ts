/** A home, a car or another thing the household owns, at the value it entered (#2501), gaining or losing value at a rate (#2611) */

import type { ProjectionSettingsMap } from "./ProjectionSettings";

export const OWNED_KINDS = ["home", "car", "other"] as const;
export type OwnedKind = (typeof OWNED_KINDS)[number];

export const OWNED_KIND_LABELS: Record<OwnedKind, string> = { home: "Home", car: "Car", other: "Something else" };

export const OWNED_ASSETS_PATH = "/api/owned-assets";

// Long enough for "2019 hatchback" or a street address, short enough to sit on one row.
export const OWNED_NAME_MAX = 80;

// A street address with unit, city and state fits well inside this.
export const OWNED_ADDRESS_MAX = 200;

// A make or model such as "Mercedes-Benz" or "Silverado 1500 Crew Cab" fits well inside this.
export const OWNED_VEHICLE_TEXT_MAX = 60;

// The first cars date from the 1890s and a dealer lists next year's model a year ahead.
export const OWNED_VEHICLE_YEAR_MIN = 1900;
export const OWNED_VEHICLE_YEARS_AHEAD = 1;

// A car can lose half its value in a year; nothing owned outgrows the Investments setting's own bound.
export const OWNED_GROWTH_RATE_MIN = -50;
export const OWNED_GROWTH_RATE_MAX = 20;

export const OWNED_RATE_SETTING: Record<OwnedKind, "home_value_rate" | "car_value_rate" | "other_value_rate"> = {
  home: "home_value_rate",
  car: "car_value_rate",
  other: "other_value_rate",
};

export type OwnedRateDefaults = Record<OwnedKind, number>;

// The owner's defaults, 18 December 2026: homes gain, cars lose, anything else holds.
export const DEFAULT_OWNED_RATES: OwnedRateDefaults = { home: 3, car: -15, other: 0 };

export const OWNED_KIND_PLURALS: Record<OwnedKind, string> = { home: "homes", car: "cars", other: "other things" };

export function ownedRateDefaultsOf(settings: Pick<ProjectionSettingsMap, "home_value_rate" | "car_value_rate" | "other_value_rate">): OwnedRateDefaults {
  return { home: settings.home_value_rate, car: settings.car_value_rate, other: settings.other_value_rate };
}

/** The rate a thing changes in value at, % a year: its own, else its kind's default */
export function ownedGrowthRate(asset: Pick<OwnedAsset, "kind"> & { growth_rate?: number | null }, defaults: OwnedRateDefaults): { rate: number; isDefault: boolean } {
  const own = asset.growth_rate;
  return own === null || own === undefined ? { rate: defaults[asset.kind], isDefault: true } : { rate: own, isDefault: false };
}

export function isOwnedKind(value: unknown): value is OwnedKind {
  return typeof value === "string" && (OWNED_KINDS as readonly string[]).includes(value);
}

/** One stored thing; value_month is YYYY-MM, the month the household's value is from */
export interface OwnedAsset {
  id: number;
  kind: OwnedKind;
  name: string;
  value: number;
  value_month: string;
  loan_account_id: number | null;
  /** YYYY-MM a home was bought; null when not entered, and for anything but a home (#2695) */
  purchase_month: string | null;
  /** Street address kept for the lookup links; null when not entered, and for anything but a home (#2693) */
  address: string | null;
  /** Four-digit year of a car; null when not entered, and for anything but a car (#2694) */
  vehicle_year: string | null;
  /** A car's make, kept for the lookup links; null when not entered, and for anything but a car (#2694) */
  vehicle_make: string | null;
  /** A car's model, kept for the lookup links; null when not entered, and for anything but a car (#2694) */
  vehicle_model: string | null;
  /** % a year, negative a loss; null changes at its kind's default */
  growth_rate: number | null;
}

/** What Add and Edit save; the rate is set on its own, in place */
export type OwnedAssetFields = Omit<OwnedAsset, "id" | "growth_rate">;

/** One thing in Year's projection: its value at each year's end and, with a loan Year projects, its equity (#2611) */
export interface OwnedPath {
  id: number;
  name: string;
  kind: OwnedKind;
  rate: number;
  isDefault: boolean;
  value: number;
  valueMonth: string;
  yearEnd: number[];
  loan: { accountId: number; name: string } | null;
  /** Value less what the loan owes at each year's end; null with no projected loan, or when other things share it (#2614) */
  equityYearEnd: number[] | null;
  /** The years the loan owes more than the thing is worth, first to last; null when it never does */
  shortYears: { from: number; to: number } | null;
}

/** Things paid for by one loan Year projects: their summed value and equity read once at each year's end (#2614) */
export interface OwnedLoanGroupPath {
  loan: { accountId: number; name: string };
  names: string;
  memberIds: number[];
  valueYearEnd: number[];
  equityYearEnd: number[];
  shortYears: { from: number; to: number } | null;
}

/** The loan account that paid for a thing, linked from its row */
export interface OwnedLoanLink {
  accountId: number;
  name: string;
  href: string;
}

/** A thing's rate as its row shows it, its own or its kind's default (#2611) */
export interface OwnedRateData {
  rate: number;
  isDefault: boolean;
  own: number | null;
  defaultRate: number;
  /** "Grows 3% a year, the default", "Loses 8% a year" or "Holds its value" */
  words: string;
  /** Which default blank falls back to: "homes", "cars" or "other things" */
  kindWords: string;
}

/** A plain link to a public site's search for a home's address or a car's make and model; the browser opens it, fi-fore sends nothing (#2693) */
export interface OwnedLookupLink {
  label: string;
  href: string;
}

export interface OwnedRowData {
  id: number;
  kind: OwnedKind;
  name: string;
  /** A home's address, shown muted under its name; null when not entered */
  address: string | null;
  /** A car's "2019 Honda Civic", shown muted under its name; null when none entered */
  vehicle: string | null;
  /** A Zillow search for the address, or KBB and Edmunds for the car; none without an address or a make */
  lookups: OwnedLookupLink[];
  value: number;
  /** "value as of Nov 2026" */
  valueWords: string;
  loan: OwnedLoanLink | null;
  /** Value less what the loan owes; null with no loan, or when other things share it (#2614) */
  equity: number | null;
  /** The other things the same loan paid for; their equity reads once, as a group */
  sharesLoanWith: string[];
  rate: OwnedRateData;
  /** What Edit fills the row's form with, and Undo restores, the rate included */
  edit: OwnedAssetFields & { id: number; growth_rate: number | null };
}

export interface OwnedLoanChoice {
  id: number;
  name: string;
}

/** Things paid for by one open loan: their total value less what it owes, read once (#2614) */
export interface OwnedLoanGroupData {
  loan: OwnedLoanLink;
  names: string;
  value: number;
  owed: number;
  equity: number;
}

export interface OwnedGroupData {
  total: number;
  rows: OwnedRowData[];
  loanGroups: OwnedLoanGroupData[];
  /** Open loan accounts a thing can be paid for by */
  loanChoices: OwnedLoanChoice[];
  /** The household's YYYY-MM, a new thing's As of */
  thisMonth: string;
}

export interface PaidForMember {
  id: number;
  name: string;
  value: number;
  valueWords: string;
}

/** A thing on the loan's page that paid for it: its value against what the loan owes */
export interface PaidForData {
  /** The thing's id, or the first of a group */
  id: number;
  /** The thing's name, or the group's names (#2614) */
  name: string;
  /** Each thing it covers, one for a thing alone on the loan */
  members: PaidForMember[];
  value: number;
  valueWords: string;
  owed: number;
  equity: number;
  /** Equity's share of the value, 0 to 100, for the bar */
  equityPercent: number;
  /** When equity reaches the full value, or what that needs */
  payoff: string;
}
