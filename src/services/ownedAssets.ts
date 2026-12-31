import { isClosed, type AccountWithStats } from "../models/Account";
import { accountPageUrl } from "../models/AccountPage";
import { DEFAULT_OWNED_RATES, OWNED_KIND_PLURALS, ownedGrowthRate, type OwnedAsset, type OwnedGroupData, type OwnedLookupLink, type OwnedLoanChoice, type OwnedLoanGroupData, type OwnedRateData, type OwnedRateDefaults, type OwnedRowData } from "../models/OwnedAsset";
import { accountBalance } from "../utils/accountSummary";
import { formatMonthDisplay } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";

export function valueWords(asset: Pick<OwnedAsset, "value_month">): string {
  return `value as of ${formatMonthDisplay(asset.value_month)}`;
}

/** What a loan owes, positive: the about figure after payments since its statement when its page reads one (#2472) */
export type OwedOf = (account: AccountWithStats) => number;

/** What a loan account's balance owes, positive; nothing once it is in credit */
export function owedOn(account: AccountWithStats): number {
  return roundMoney(Math.max(0, -accountBalance(account)));
}

function loanName(account: AccountWithStats): string {
  return isClosed(account) ? `${account.name} (closed)` : account.name;
}

// Open loans, and a closed one a thing still names, so Save keeps that link.
function loanChoicesOf(accounts: AccountWithStats[], owned: OwnedAsset[]): OwnedLoanChoice[] {
  const linked = new Set(owned.map((asset) => asset.loan_account_id));
  return accounts.filter((account) => account.loan && (!isClosed(account) || linked.has(account.id))).map((account) => ({ id: account.id, name: loanName(account) }));
}

export function equityOf(value: number, owed: number): number {
  return roundMoney(value - owed);
}

/** The loans that paid for two or more things, with those things: their equity reads once, as a group (#2614) */
export function sharedLoanGroups<T extends Pick<OwnedAsset, "loan_account_id">>(owned: T[]): Map<number, T[]> {
  const byLoan = new Map<number, T[]>();
  for (const asset of owned) {
    if (asset.loan_account_id === null) continue;
    byLoan.set(asset.loan_account_id, [...(byLoan.get(asset.loan_account_id) ?? []), asset]);
  }
  return new Map([...byLoan].filter(([, things]) => things.length > 1));
}

/** "A", "A and B", "A, B and C" */
export function namesWords(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function ownedTotal(owned: OwnedAsset[]): number {
  return roundMoney(owned.reduce((sum, asset) => sum + asset.value, 0));
}

const percent = (rate: number) => `${Number(Math.abs(rate).toFixed(2))}%`;

function rateWords(rate: number): string {
  if (rate === 0) return "Holds its value";
  return `${rate > 0 ? "Grows" : "Loses"} ${percent(rate)} a year`;
}

/** A thing's rate, its own or its kind's default, said as a fact (#2611) */
export function ownedRateOf(asset: OwnedAsset, defaults: OwnedRateDefaults): OwnedRateData {
  const { rate, isDefault } = ownedGrowthRate(asset, defaults);
  return {
    rate,
    isDefault,
    own: isDefault ? null : rate,
    defaultRate: defaults[asset.kind],
    words: `${rateWords(rate)}${isDefault ? ", the default" : ""}`,
    kindWords: OWNED_KIND_PLURALS[asset.kind],
  };
}

/** Zillow's slug joins words with hyphens, the address encoded so & # and spaces stay part of it; no Redfin link, its address pages need Redfin's own ids (#2745) */
export function homeLookupLinks(address: string): OwnedLookupLink[] {
  const slug = address.split(/[\s,]+/).filter(Boolean).map(encodeURIComponent).join("-");
  return [{ label: "Zillow", href: `https://www.zillow.com/homes/${slug}_rb/` }];
}

function slugOf(text: string): string {
  return text.toLowerCase().split(/\s+/).filter((word) => word && !/^\.+$/.test(word)).map(encodeURIComponent).join("-");
}

/** Both sites file a car at /make/model/year/; a model they don't list opens their not-found page, so the Model field says to type it as KBB does (#2747) */
export function carLookupLinks(vehicle: { year: string; make: string; model: string }): OwnedLookupLink[] {
  const make = slugOf(vehicle.make);
  if (!make) return [];
  const model = slugOf(vehicle.model);
  const year = model ? slugOf(vehicle.year) : "";
  const path = [make, model, year].filter(Boolean).join("/");
  return [
    { label: "KBB", href: `https://www.kbb.com/${path}/` },
    { label: "Edmunds", href: `https://www.edmunds.com/${path}/` },
  ];
}

function vehicleOf(asset: OwnedAsset): string | null {
  if (asset.kind !== "car") return null;
  return [asset.vehicle_year, asset.vehicle_make, asset.vehicle_model].filter(Boolean).join(" ") || null;
}

function lookupsOf(asset: OwnedAsset): OwnedLookupLink[] {
  if (asset.kind === "home") return asset.address ? homeLookupLinks(asset.address) : [];
  if (asset.kind === "car") return carLookupLinks({ year: asset.vehicle_year ?? "", make: asset.vehicle_make ?? "", model: asset.vehicle_model ?? "" });
  return [];
}

function rowOf(asset: OwnedAsset, loans: AccountWithStats[], owedOf: OwedOf, defaults: OwnedRateDefaults, shared: Map<number, OwnedAsset[]>): OwnedRowData {
  const loan = loans.find((account) => account.id === asset.loan_account_id);
  const sharing = (loan ? shared.get(loan.id) : undefined) ?? [];
  const { id, ...fields } = asset;
  return {
    id,
    kind: asset.kind,
    name: asset.name,
    address: asset.address ?? null,
    vehicle: vehicleOf(asset),
    lookups: lookupsOf(asset),
    value: asset.value,
    valueWords: valueWords(asset),
    loan: loan ? { accountId: loan.id, name: loanName(loan), href: accountPageUrl(loan.id) } : null,
    equity: loan && !isClosed(loan) && sharing.length === 0 ? equityOf(asset.value, owedOf(loan)) : null,
    sharesLoanWith: sharing.filter((other) => other.id !== asset.id).map((other) => other.name),
    rate: ownedRateOf(asset, defaults),
    edit: { id, ...fields, address: asset.address ?? null, vehicle_year: asset.vehicle_year ?? null, vehicle_make: asset.vehicle_make ?? null, vehicle_model: asset.vehicle_model ?? null, growth_rate: asset.growth_rate ?? null },
  };
}

function loanGroupsOf(shared: Map<number, OwnedAsset[]>, loans: AccountWithStats[], owedOf: OwedOf): OwnedLoanGroupData[] {
  return [...shared].flatMap(([loanId, things]) => {
    const loan = loans.find((account) => account.id === loanId);
    if (!loan || isClosed(loan)) return [];
    const value = ownedTotal(things);
    const owed = owedOf(loan);
    return [{ loan: { accountId: loan.id, name: loanName(loan), href: accountPageUrl(loan.id) }, names: namesWords(things.map((thing) => thing.name)), value, owed, equity: equityOf(value, owed) }];
  });
}

/** The Owned group on Accounts: a row per thing, its loan and equity when one paid for it; things sharing a loan read equity once, as a group */
export function buildOwnedGroup(owned: OwnedAsset[], accounts: AccountWithStats[], today: string, owedOf: OwedOf = owedOn, defaults: OwnedRateDefaults = DEFAULT_OWNED_RATES): OwnedGroupData {
  const loans = accounts.filter((account) => account.loan);
  const shared = sharedLoanGroups(owned);
  return { total: ownedTotal(owned), rows: owned.map((asset) => rowOf(asset, loans, owedOf, defaults, shared)), loanGroups: loanGroupsOf(shared, loans, owedOf), loanChoices: loanChoicesOf(accounts, owned), thisMonth: today.slice(0, 7) };
}
