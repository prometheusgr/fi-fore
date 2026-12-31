import { AccountImportStatus, AccountType } from "../models/Account";
import { staleAccount } from "./accountStaleness";
import { daysSinceImport } from "./importFreshness";

export interface AccountAttention {
  reason: "reauth" | "never" | "old" | "below-zero";
  tone: "attention" | "danger";
  word: string;
  belowZero: boolean;
}

export const REAUTH_WORD = "Needs a new SimpleFIN sign-in";

export interface AttentionInput {
  type: AccountType;
  balance: number;
  status?: AccountImportStatus;
}

// A credit balance owed is the normal case, not an alarm.
function isBelowZero(type: AccountType, balance: number): boolean {
  return type !== AccountType.CREDIT && balance < 0;
}

function staleAttention(status: AccountImportStatus, today: Date): AccountAttention | null {
  const stale = staleAccount(status, today);
  if (!stale) return null;
  if (stale.reason === "reauth") {
    return { reason: "reauth", tone: "attention", word: REAUTH_WORD, belowZero: false };
  }
  const word = stale.reason === "never" ? "Never imported" : `Not updated in ${daysSinceImport(stale.lastDataDay as string, today)} days`;
  return { reason: stale.reason, tone: "attention", word, belowZero: false };
}

/** Whether an account needs you and why, stale data first, since a below-zero balance may only be behind; accountUpdate() names the action */
export function accountAttention({ type, balance, status }: AttentionInput, today: Date = new Date()): AccountAttention | null {
  const stale = status ? staleAttention(status, today) : null;
  const belowZero = isBelowZero(type, balance);
  if (stale) return belowZero ? { ...stale, word: `${stale.word} · below zero`, belowZero } : stale;
  if (belowZero) {
    return { reason: "below-zero", tone: "danger", word: "Below zero", belowZero };
  }
  return null;
}

/** The flag's accessible name: "Import CSV Chase Checking: not updated in 12 days" */
export function attentionLabel(accountName: string, attention: AccountAttention, actionLabel: string): string {
  return `${actionLabel} ${accountName}: ${attention.word.charAt(0).toLowerCase()}${attention.word.slice(1)}`;
}
