import { type Account, AccountType, isClosed } from "../models/Account";
import type { AccountMatchSuggestion } from "../models/AccountMatch";

type MatchableAccount = Pick<Account, "id" | "name" | "account_type" | "closed_on">;

const BANK_WORDS = /\b(checking|chequing|savings?|money market|debit)\b/;
const CARD_WORDS = /\b(card|visa|mastercard|master card|amex|american express|discover)\b/;
const INVESTMENT_WORDS = /\b(brokerage|ira|roth|401 ?k|403 ?b|457 ?b|hsa|invest(ment|ments|ing)?|retirement|stocks?|(mutual|index) funds?|etfs?)\b/;

/** The account type a file's name for an account implies; a bank word wins, so Discover Savings is cash */
export function inferAccountType(value: string): AccountType | undefined {
  const name = value.toLowerCase().replace(/[()]/g, "");
  if (BANK_WORDS.test(name)) return AccountType.CASH;
  if (CARD_WORDS.test(name)) return AccountType.CREDIT;
  if (INVESTMENT_WORDS.test(name)) return AccountType.INVESTMENT;
  if (/\b(cash|credit union)\b/.test(name)) return AccountType.CASH;
  return /\bcredit\b/.test(name) ? AccountType.CREDIT : undefined;
}

// "Everyday Checking - Ending in 4411" and "Everyday Checking (...4411)" both read as "everyday checking".
function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bending in\s*\d+/g, " ")
    .replace(/(\bx+|\*+|\.{2,}|#)\s*\d{3,}/g, " ")
    .replace(/\d{4,}/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function containsWords(outer: string, inner: string): boolean {
  return inner.length > 0 && ` ${outer} `.includes(` ${inner} `);
}

function onlyOne<T>(items: T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}

interface NameMatch {
  account: MatchableAccount;
  near: boolean;
}

function sameNameAccount(value: string, accounts: MatchableAccount[]): NameMatch | undefined {
  const exact = value.trim().toLowerCase();
  const named = accounts.filter((a) => a.name.trim().toLowerCase() === exact);
  if (named.length > 0) return { account: named.find((a) => !isClosed(a)) ?? named[0], near: false };
  const inferred = inferAccountType(value);
  const open = accounts.filter((a) => !isClosed(a) && (!inferred || a.account_type === inferred));
  const key = nameKey(value);
  if (!key) return undefined;
  const near =
    onlyOne(open.filter((a) => nameKey(a.name) === key)) ??
    onlyOne(open.filter((a) => containsWords(key, nameKey(a.name)) || containsWords(nameKey(a.name), key)));
  return near ? { account: near, near: true } : undefined;
}

function byNameOrMemory(value: string, remembered: Record<string, number>, accounts: MatchableAccount[]): AccountMatchSuggestion & { near?: boolean } {
  const type = inferAccountType(value) ?? AccountType.CASH;
  const kept = accounts.find((a) => a.id === remembered[value]);
  if (kept) return { value, accountId: kept.id, reason: "remembered", type };
  const named = value.trim() ? sameNameAccount(value, accounts) : undefined;
  return named ? { value, accountId: named.account.id, reason: "same-name", type, near: named.near } : { value, reason: "none", type };
}

// A near name that fits an account another of the file's accounts also takes says nothing about it.
function dropSharedNearNames(suggestions: Array<AccountMatchSuggestion & { near?: boolean }>): AccountMatchSuggestion[] {
  return suggestions.map(({ near, ...s }) => {
    const shared = near && suggestions.filter((o) => o.accountId === s.accountId).length > 1;
    return shared ? { value: s.value, reason: "none", type: s.type } : s;
  });
}

/** Remembered first, then the same name, then your one account of the type the name implies; else a new account (#2474) */
export function suggestAccountMatches(
  values: string[],
  remembered: Record<string, number>,
  accounts: MatchableAccount[],
): AccountMatchSuggestion[] {
  const suggestions = dropSharedNearNames(values.map((value) => byNameOrMemory(value, remembered, accounts)));
  const taken = new Set(suggestions.map((s) => s.accountId));
  const open = accounts.filter((a) => !isClosed(a));
  return suggestions.map((s) => {
    const inferred = inferAccountType(s.value);
    if (s.reason !== "none" || !inferred) return s;
    const sameTypeInFile = suggestions.filter((o) => o.reason === "none" && inferAccountType(o.value) === inferred);
    const only = onlyOne(open.filter((a) => a.account_type === inferred));
    if (sameTypeInFile.length !== 1 || !only || taken.has(only.id)) return s;
    return { ...s, accountId: only.id, reason: "only-of-type" };
  });
}
