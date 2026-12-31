import { escapeHtml, formatMoney } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import type { DecadeProjection } from "../../models/ProjectionSettings";
import type { OwnedLoanGroupPath, OwnedPath } from "../../models/OwnedAsset";

const dollars = (amount: number) => formatMoney(Math.abs(amount), { whole: true });

/** A rate signed for reading: +3%, −15% (a true minus), 0% */
export function signedRate(rate: number): string {
  const size = `${Number(Math.abs(rate).toFixed(2))}%`;
  if (rate === 0) return size;
  return `${rate > 0 ? "+" : "\u2212"}${size}`;
}

function yearsWords({ from, to }: { from: number; to: number }): string {
  return from === to ? `in ${from}` : `from ${from} to ${to}`;
}

// A loan owing more than the thing is worth is stated, never advised on.
function equityWords(path: OwnedPath, last: number): string {
  if (!path.loan || !path.equityYearEnd) return ".";
  const loan = escapeHtml(path.loan.name);
  const equity = path.equityYearEnd[last];
  const atEnd = equity < 0 ? "" : `; equity ${dollars(equity)} against ${loan}`;
  if (!path.shortYears) return `${atEnd}.`;
  const deepest = Math.min(...path.equityYearEnd);
  return `${atEnd}. ${loan} owes more than ${escapeHtml(path.name)} is worth ${yearsWords(path.shortYears)}, by up to ${dollars(deepest)}.`;
}

export function describeOwned(path: OwnedPath, lastYear: number): string {
  const last = path.yearEnd.length - 1;
  const rate = `${signedRate(path.rate)} a year${path.isDefault ? ", the default" : ""}`;
  const start = `${escapeHtml(path.name)}: ${dollars(path.value)} as of ${formatMonthDisplay(path.valueMonth)}, ${rate}`;
  return `${start}: ${dollars(path.yearEnd[last])} by ${lastYear}${equityWords(path, last)}`;
}

// Things one loan paid for read equity once, together (#2614).
export function describeOwnedGroup(group: OwnedLoanGroupPath, lastYear: number): string {
  const last = group.equityYearEnd.length - 1;
  const loan = escapeHtml(group.loan.name);
  const names = escapeHtml(group.names);
  const equity = group.equityYearEnd[last];
  const atEnd = equity < 0 ? "" : `, equity ${dollars(equity)} against ${loan}`;
  const start = `${names} together: ${dollars(group.valueYearEnd[last])} by ${lastYear}${atEnd}.`;
  if (!group.shortYears) return start;
  return `${start} ${loan} owes more than ${names} are worth ${yearsWords(group.shortYears)}, by up to ${dollars(Math.min(...group.equityYearEnd))}.`;
}

/** What Year assumes for each thing the household owns, and its equity against the loan that paid for it; things sharing a loan read equity once (#2611, #2614) */
export function renderYearsOwned(projection: Pick<DecadeProjection, "years" | "ownedPaths"> & Partial<Pick<DecadeProjection, "ownedGroups">>): string {
  const lastYear = projection.years[projection.years.length - 1];
  const line = (text: string, id: string) => `<p class="years-basis" data-testid="${id}">${text}</p>`;
  const things = (projection.ownedPaths ?? []).map((path) => line(describeOwned(path, lastYear), "years-owned"));
  const groups = (projection.ownedGroups ?? []).map((group) => line(describeOwnedGroup(group, lastYear), "years-owned-group"));
  return [...things, ...groups].join("");
}
