import { nameWordsOf } from "../services/matchScore";

// Below this length a pattern matches too much, so the full description is offered instead.
export const MIN_SUGGESTED_PATTERN_LENGTH = 3;

// Enough other descriptions to judge a pattern's breadth without a list to read.
export const RULE_EXAMPLES_SHOWN = 3;

// A trailing token of only digits and # / - . * is a date, store number or reference number.
const TRAILING_NOISE = /(?:^|\s+)[\d#/\-.*]+$/;

export function suggestRulePattern(description: string): string {
  const full = description.trim();
  let trimmed = full;
  while (TRAILING_NOISE.test(trimmed)) {
    trimmed = trimmed.replace(TRAILING_NOISE, "");
  }
  return [...trimmed].length < MIN_SUGGESTED_PATTERN_LENGTH ? full : trimmed;
}

export interface MerchantGroup {
  /** The suggested pattern the group's contains rule would match. Empty: no description. */
  pattern: string;
  count: number;
  /** Set by the service: rows the pattern would file, this group's own included. */
  matchedTotal?: number;
  /** Of matchedTotal, the rows that belong to other merchants' descriptions. */
  otherMatches?: number;
  /** Other groups' patterns that contain this one, so a pick files their rows too. */
  alsoMatches?: string[];
  /** A few of the other descriptions the pattern would file. */
  examples?: string[];
  /** To sort (#2480): the group's own rows, to file them without a rule. */
  ids?: number[];
  amountLow?: number;
  amountHigh?: number;
  firstDate?: string;
  lastDate?: string;
}

/** One distinct description a pattern would file, with its row count. */
export interface PatternTally {
  pattern: string;
  description: string;
  count: number;
}

// The matcher's reading of a payee: its name words only, so a month, reference or payment tail is no part of the key.
function nameKeyOf(description: string): string {
  return nameWordsOf(description).map(({ word }) => word).join(" ");
}

// A short code like M1 reads as noise, so a pattern ending inside M10 would file another merchant.
function endsAtWordBoundary(text: string, pattern: string): boolean {
  const at = text.indexOf(pattern);
  return at >= 0 && !/[\p{L}\p{N}]/u.test(text[at + pattern.length] ?? "");
}

// The leading words every description shares, as text each one contains; "" when they share too little to be a pattern.
function sharedLeadingPattern(descriptions: string[]): string {
  const first = descriptions[0].trim();
  const others = descriptions.slice(1).map((description) => description.trim().toLowerCase());
  const words = [...first.matchAll(/\S+/g)];
  let end = 0;
  for (const word of words) {
    const candidate = suggestRulePattern(first.slice(0, word.index + word[0].length)).toLowerCase();
    if (!others.every((other) => endsAtWordBoundary(other, candidate))) break;
    end = word.index + word[0].length;
  }
  const pattern = suggestRulePattern(first.slice(0, end));
  return [...pattern].length < MIN_SUGGESTED_PATTERN_LENGTH ? "" : pattern;
}

// Rows with the same name words are one merchant when a pattern all of them contain exists; else each keeps its own suggestion.
function mergedMerchantKeys(descriptions: string[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const description of descriptions) {
    const name = nameKeyOf(description);
    if (name === "") continue;
    byName.set(name, [...(byName.get(name) ?? []), description]);
  }
  const keys = new Map<string, string>();
  for (const members of byName.values()) {
    const pattern = sharedLeadingPattern(members);
    if (pattern === "") continue;
    for (const member of members) keys.set(member, pattern);
  }
  return keys;
}

/** One merchant's rows, as groupByMerchant finds them */
export interface MerchantMembers<T> {
  pattern: string;
  count: number;
  members: T[];
}

// Rows of one merchant share name words (#1441), else a suggested pattern. Most rows first, then by name; a weight counts one item as that many rows.
export function groupByMerchant<T>(
  items: T[],
  descriptionOf: (item: T) => string,
  weightOf: (item: T) => number = () => 1,
): MerchantMembers<T>[] {
  interface PartialGroup {
    count: number;
    suggestions: Map<string, number>;
    members: T[];
  }
  // The matcher is case- and trim-insensitive, so the key is too.
  const groups = new Map<string, PartialGroup>();
  const merged = mergedMerchantKeys(items.map(descriptionOf));
  for (const item of items) {
    const description = descriptionOf(item);
    const weight = weightOf(item);
    const suggestion = (merged.get(description) ?? suggestRulePattern(description)).trim();
    const key = suggestion.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { count: 0, suggestions: new Map(), members: [] };
      groups.set(key, group);
    }
    group.count += weight;
    group.members.push(item);
    group.suggestions.set(suggestion, (group.suggestions.get(suggestion) ?? 0) + weight);
  }
  return [...groups.values()]
    .map((group) => ({ pattern: mostFrequentSuggestion(group.suggestions), count: group.count, members: group.members }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.pattern.localeCompare(b.pattern, undefined, { sensitivity: "base" }),
    );
}

/** An uncategorized charge, as To sort reads it (#2480) */
export interface UncategorizedCharge {
  id: number;
  description: string;
  amount: number;
  date: string;
}

// To sort's row: the merchant's charges, their ids for filing them once, and the span of amounts and days (#2480).
export function groupMerchantCharges(charges: UncategorizedCharge[]): MerchantGroup[] {
  return groupByMerchant(charges, (charge) => charge.description).map(({ pattern, count, members }) => {
    const amounts = members.map((charge) => Math.abs(charge.amount));
    const dates = members.map((charge) => charge.date).sort();
    return {
      pattern,
      count,
      ids: members.map((charge) => charge.id),
      amountLow: Math.min(...amounts),
      amountHigh: Math.max(...amounts),
      firstDate: dates[0],
      lastDate: dates[dates.length - 1],
    };
  });
}

// The group's pattern is the suggestion most of its rows make; a tie keeps the first seen.
function mostFrequentSuggestion(suggestions: Map<string, number>): string {
  let best = "";
  let bestCount = -1;
  for (const [suggestion, count] of suggestions) {
    if (count > bestCount) {
      best = suggestion;
      bestCount = count;
    }
  }
  return best;
}

const patternKey = (pattern: string): string => pattern.trim().toLowerCase();

// A description the group's own row stands for: its suggestion or its name words are the group's.
function isOwnDescription(description: string, groupKey: string): boolean {
  if (patternKey(suggestRulePattern(description)) === groupKey) return true;
  const name = nameKeyOf(description);
  return name !== "" && name === nameKeyOf(groupKey) && endsAtWordBoundary(description.trim().toLowerCase(), groupKey);
}

// Adds each pattern's breadth: what else a pick would file, from one pass over the tallies.
export function addMerchantBreadth(
  groups: MerchantGroup[],
  tallies: PatternTally[],
): MerchantGroup[] {
  const tallyByPattern = new Map<string, PatternTally[]>();
  for (const tally of tallies) {
    const list = tallyByPattern.get(tally.pattern) ?? [];
    list.push(tally);
    tallyByPattern.set(tally.pattern, list);
  }
  return groups.map((group) => {
    const key = patternKey(group.pattern);
    if (key === "") {
      return { ...group, matchedTotal: group.count, otherMatches: 0, alsoMatches: [], examples: [] };
    }
    let matchedTotal = 0;
    const others: PatternTally[] = [];
    for (const tally of tallyByPattern.get(group.pattern) ?? []) {
      matchedTotal += tally.count;
      if (!isOwnDescription(tally.description, key)) others.push(tally);
    }
    others.sort((a, b) => b.count - a.count || a.description.localeCompare(b.description));
    return {
      ...group,
      matchedTotal,
      otherMatches: others.reduce((sum, tally) => sum + tally.count, 0),
      alsoMatches: groups
        .filter((other) => {
          const otherKey = patternKey(other.pattern);
          return otherKey !== key && otherKey.includes(key);
        })
        .map((other) => other.pattern),
      examples: others.slice(0, RULE_EXAMPLES_SHOWN).map((tally) => tally.description),
    };
  });
}
