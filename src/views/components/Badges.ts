/** Badge component for displaying categorized labels with consistent styling */

import { escapeHtml } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { frequencyLabel } from "../../utils/forecastApplicability";

import { accountTypeOf } from "../../models/Account";
import { sourceLabel } from "../../models/liveSource";
/** Account type badge configuration */
interface AccountTypeBadgeConfig {
  label: string;
  class: string;
}

const ACCOUNT_TYPE_BADGES: Record<string, AccountTypeBadgeConfig> = {
  cash: { label: "Cash", class: "badge-cash" },
  credit: { label: "Credit", class: "badge-credit" },
  investment: { label: "Investment", class: "badge-investment" },
};

/** Status badge configuration */
interface StatusBadgeConfig {
  label: string;
  class: string;
}

const STATUS_BADGES: Record<string, StatusBadgeConfig> = {
  active: { label: "Active", class: "badge-active" },
  inactive: { label: "Inactive", class: "badge-inactive" },
  pending: { label: "Pending", class: "badge-pending" },
  completed: { label: "Completed", class: "badge-completed" },
};

/** Generate an account type badge */
export function getAccountTypeBadge(accountType?: string | null | number): string {
  if (!accountType || typeof accountType !== "string") return "";

  const trimmed = accountType.trim();
  if (!trimmed) return "";

  const badge = ACCOUNT_TYPE_BADGES[trimmed.toLowerCase()];
  if (!badge) return "";

  return `<span class="account-type-badge ${badge.class}">${badge.label}</span>`;
}

export function getForecastAccountBadge(accountType?: string | null): string {
  const type = accountTypeOf(accountType);
  return `<span class="account-type-badge account-type-${escapeHtml(type)}">${escapeHtml(type)}</span>`;
}

/** A forecast's frequency as the Forecast page shows it */
export function getFrequencyBadge(item: { frequency: string; interval_months?: number | null }): string {
  if (!item.frequency) return "";
  return `<span class="frequency-badge ${escapeHtml(item.frequency)}">${escapeHtml(frequencyLabel(item))}</span>`;
}

/** Generate a scenario badge */
export function getScenarioBadge(scenarioName: string, isActive: boolean): string {
  const escapedName = escapeHtml(scenarioName);
  const statusClass = isActive ? "badge-active" : "badge-inactive";

  return `<span class="scenario-badge ${statusClass}">${escapedName}</span>`;
}

/** Generate a status badge */
export function getStatusBadge(status?: string | null): string {
  if (!status || typeof status !== "string") return "";

  const badge = STATUS_BADGES[status.toLowerCase()];
  if (!badge) return "";

  return `<span class="status-badge ${badge.class}">${badge.label}</span>`;
}

/** A bucket fi-fore picked from a default or the Wants fallback, not the user (#758). */
export function assumedBucketTitle(bucketName: string): string {
  return `fi-fore's default. Spending in this category counts toward ${bucketName} until you confirm or change it.`;
}

export function getAssumedBucketBadge(bucketName: string, label = `Assumed · ${bucketName}`): string {
  return `<span class="badge badge-assumed" data-testid="category-bucket-assumed" title="${escapeHtml(assumedBucketTitle(bucketName))}">${escapeHtml(label)}</span>`;
}

export function getBucketBadge(bucketName: string): string {
  return `<span class="badge badge-bucket" data-testid="charge-bucket">${escapeHtml(bucketName)}</span>`;
}


export function getSourceBadge(source?: string | null): string {
  if (!source) return "";
  return `<span class="badge badge-source">${escapeHtml(sourceLabel(source))}</span>`;
}

/** A transaction that moves money between the household's own accounts (#806). */
export function getTransferBadge(): string {
  return `<span class="badge badge-transfer" data-testid="transfer-badge">Transfer</span>`;
}

/** A transfer fi-fore paired on import; Unpair undoes it (#979). */
export function getAutoPairedBadge(): string {
  return `<span class="badge badge-source" data-testid="transfer-auto-tag" title="fi-fore paired these two on import. Unpair undoes it.">Auto-paired</span>`;
}

/** A top match Accept all would link (#506); the row's own Confirm still works. */
export function getSuggestedBadge(): string {
  return `<span class="badge badge-source" data-testid="suggested-badge" title="A strong match: Accept all links every row marked Suggested">Suggested</span>`;
}

/** A recurring occurrence moved here by a delay (#447); it sits beside the month's own. */
export function getDelayedFromBadge(fromMonth: string): string {
  const label = formatMonthDisplay(fromMonth);
  return `<span class="badge badge-source" data-testid="delayed-from-tag" title="This occurrence was moved here from ${escapeHtml(label)}">Delayed from ${escapeHtml(label)}</span>`;
}

/** The category a rule set (#538); the tooltip stays true after the rule is removed. */
export function getRuleBadge(): string {
  return `<span class="badge badge-rule" data-testid="rule-badge" title="Set by a rule">Rule</span>`;
}
