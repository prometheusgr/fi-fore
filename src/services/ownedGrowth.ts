import { ownedGrowthRate, type OwnedAsset, type OwnedLoanGroupPath, type OwnedPath, type OwnedRateDefaults } from "../models/OwnedAsset";
import type { LoanPath } from "../models/Loan";
import { monthsBetween } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import { namesWords, sharedLoanGroups } from "./ownedAssets";

const MONTHS_PER_YEAR = 12;

export interface OwnedWindow {
  currentYear: number;
  yearsAhead: number;
}

/** A value after some months at a yearly rate, compounded; an As of month still ahead holds it, and it never goes below $0 */
export function valueAfter(value: number, rate: number, months: number): number {
  if (months <= 0) return value;
  const factor = Math.max(0, 1 + rate / 100);
  return roundMoney(Math.max(0, value * Math.pow(factor, months / MONTHS_PER_YEAR)));
}

/** This year holds the entered value; the rate runs from next year, and an As of month still ahead holds longer (#2617) */
function monthsGrown(valueMonth: string, currentYear: number, yearsOut: number): number {
  return Math.min(yearsOut * MONTHS_PER_YEAR, monthsBetween(valueMonth, `${currentYear + yearsOut}-12`));
}

function shortYearsOf(equity: number[], currentYear: number): OwnedPath["shortYears"] {
  const short = equity.flatMap((amount, i) => (amount < 0 ? [currentYear + i] : []));
  return short.length ? { from: short[0], to: short[short.length - 1] } : null;
}

function pathOf(asset: OwnedAsset, defaults: OwnedRateDefaults, window: OwnedWindow, loans: Pick<LoanPath, "accountId" | "name" | "yearEnd">[], sharedLoanIds: Set<number>): OwnedPath {
  const { rate, isDefault } = ownedGrowthRate(asset, defaults);
  const yearEnd = Array.from({ length: window.yearsAhead + 1 }, (_, i) => valueAfter(asset.value, rate, monthsGrown(asset.value_month, window.currentYear, i)));
  const loan = loans.find((path) => path.accountId === asset.loan_account_id);
  const own = loan && !sharedLoanIds.has(loan.accountId);
  const equityYearEnd = loan && own ? yearEnd.map((value, i) => roundMoney(value + loan.yearEnd[i])) : null;
  return {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    rate,
    isDefault,
    value: asset.value,
    valueMonth: asset.value_month,
    yearEnd,
    loan: loan ? { accountId: loan.accountId, name: loan.name } : null,
    equityYearEnd,
    shortYears: equityYearEnd ? shortYearsOf(equityYearEnd, window.currentYear) : null,
  };
}

type ProjectedLoan = Pick<LoanPath, "accountId" | "name" | "yearEnd">;

function groupPathOf(loan: ProjectedLoan, paths: OwnedPath[], currentYear: number): OwnedLoanGroupPath {
  const valueYearEnd = loan.yearEnd.map((_, i) => roundMoney(paths.reduce((sum, path) => sum + path.yearEnd[i], 0)));
  const equityYearEnd = valueYearEnd.map((value, i) => roundMoney(value + loan.yearEnd[i]));
  return {
    loan: { accountId: loan.accountId, name: loan.name },
    names: namesWords(paths.map((path) => path.name)),
    memberIds: paths.map((path) => path.id),
    valueYearEnd,
    equityYearEnd,
    shortYears: shortYearsOf(equityYearEnd, currentYear),
  };
}

/** Each owned thing to each year's end from the entered value, held this year, at its own rate or its kind's default (#2611); things sharing a loan read equity once, as a group (#2614) */
export function ownedGroupPathsOf(owned: OwnedAsset[], defaults: OwnedRateDefaults, window: OwnedWindow, loans: ProjectedLoan[]): { paths: OwnedPath[]; groups: OwnedLoanGroupPath[] } {
  const shared = sharedLoanGroups(owned);
  const paths = owned.map((asset) => pathOf(asset, defaults, window, loans, new Set(shared.keys())));
  const groups = [...shared].flatMap(([loanId, things]) => {
    const loan = loans.find((path) => path.accountId === loanId);
    const members = paths.filter((path) => things.some((thing) => thing.id === path.id));
    return loan ? [groupPathOf(loan, members, window.currentYear)] : [];
  });
  return { paths, groups };
}

export function ownedPathsOf(owned: OwnedAsset[], defaults: OwnedRateDefaults, window: OwnedWindow, loans: ProjectedLoan[]): OwnedPath[] {
  return ownedGroupPathsOf(owned, defaults, window, loans).paths;
}

export function ownedTotalsByYear(paths: Pick<OwnedPath, "yearEnd">[], yearsAhead: number): number[] {
  return Array.from({ length: yearsAhead + 1 }, (_, i) => roundMoney(paths.reduce((sum, path) => sum + path.yearEnd[i], 0)));
}
