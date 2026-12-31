import { accountTypeOf } from "../models/Account";
import type { MatchEvidence, NameRun } from "../models/Reconciliation";

export interface ScorableForecast {
  category: string;
  forecasted_amount: number;
  account_type?: string | null;
  notes?: string | null;
}

export interface ScorableTransaction {
  category: string;
  amount: number;
  description?: string | null;
  account_type?: string | null;
}

export interface MatchScore {
  confidence: number;
  reasons: string[];
}

// Divisor, not the raw maximum: keeps a no-description exact match at 70 for the start threshold; the score is capped at 100.
const MAX_CONFIDENCE_SCORE = 115;

// Description tiers outweigh the same-tier amount (30/18/8) so the right merchant ranks above a coincidental amount (#534).
const DESCRIPTION_POINTS = { veryClose: 45, close: 33, partial: 15 };

interface SimilarityTier {
  above: number;
  points: number;
  reason: string;
}

// Best tier first; a similarity strictly above a tier's floor earns its points.
const DESCRIPTION_TIERS: SimilarityTier[] = [
  { above: 0.8, points: DESCRIPTION_POINTS.veryClose, reason: "very similar description" },
  { above: 0.5, points: DESCRIPTION_POINTS.close, reason: "similar description" },
  { above: 0.3, points: DESCRIPTION_POINTS.partial, reason: "somewhat similar description" },
];

// An amount within 10% is the same bill; past 50% off it is no evidence at all.
const AMOUNT_TIERS: SimilarityTier[] = [
  { above: 0.9, points: 30, reason: "very similar amount" },
  { above: 0.7, points: 18, reason: "similar amount" },
  { above: 0.5, points: 8, reason: "somewhat similar amount" },
];

// Exact category dominates so obvious same-category matches land in the high bucket; a child category earns half.
const CATEGORY_POINTS = { same: 30, child: 15 };

// A weak hint: one plan line is often paid from either cash or card.
const ACCOUNT_TYPE_POINTS = 10;

// Money moving the same way earns these; opposite signs zero the score instead.
const SAME_SIGN_POINTS = 10;

function tierFor(similarity: number, tiers: SimilarityTier[]): SimilarityTier | undefined {
  return tiers.find((tier) => similarity > tier.above);
}

/** The percentage match between a forecast and a transaction: the one scorer for suggestions and forecast starts (#533). */
export function scoreMatch(
  forecast: ScorableForecast,
  transaction: ScorableTransaction,
  forecastDescendants: string[],
): MatchScore {
  let confidence = 0;
  const reasons: string[] = [];

  const forecastAccountType = accountTypeOf(forecast.account_type?.toLowerCase());
  const transactionAccountType =
    accountTypeOf(transaction.account_type?.toLowerCase());
  if (forecastAccountType === transactionAccountType) {
    confidence += ACCOUNT_TYPE_POINTS;
    reasons.push("matching account type");
  }

  if (forecast.category === transaction.category) {
    confidence += CATEGORY_POINTS.same;
    reasons.push("same category");
  } else if (forecastDescendants.includes(transaction.category)) {
    confidence += CATEGORY_POINTS.child;
    reasons.push("child category match");
  }

  const amountTier = tierFor(
    amountSimilarityOf(forecast.forecasted_amount, transaction.amount),
    AMOUNT_TIERS,
  );
  if (amountTier) {
    confidence += amountTier.points;
    reasons.push(amountTier.reason);
  }

  if (Math.sign(forecast.forecasted_amount) * Math.sign(transaction.amount) > 0) {
    confidence += SAME_SIGN_POINTS;
  } else {
    confidence = 0;
  }

  if (transaction.description && forecast.notes) {
    const descriptionTier = tierFor(
      descriptionSimilarity(transaction.description, forecast.notes),
      DESCRIPTION_TIERS,
    );
    if (descriptionTier) {
      confidence += descriptionTier.points;
      reasons.push(descriptionTier.reason);
    }
  }

  return {
    confidence: Math.min(
      100,
      Math.round((confidence / MAX_CONFIDENCE_SCORE) * 100),
    ),
    reasons,
  };
}

/** What scoreMatch weighed, for a pair worth showing (#2383); an account type either side doesn't store is left out, not defaulted */
export function matchEvidence(forecast: ScorableForecast, transaction: ScorableTransaction): MatchEvidence {
  const evidence: MatchEvidence = {
    amountGap: Math.round((transaction.amount - forecast.forecasted_amount) * Math.sign(forecast.forecasted_amount) * 100) / 100 || 0,
  };
  const name = transaction.description && forecast.notes ? sharedNameRuns(transaction.description, forecast.notes) : undefined;
  if (name) evidence.name = name;
  if (forecast.account_type && transaction.account_type) {
    evidence.accountType = { plan: forecast.account_type.toLowerCase(), charge: transaction.account_type.toLowerCase() };
  }
  return evidence;
}

function amountSimilarityOf(forecastAmount: number, amount: number): number {
  if (Math.abs(forecastAmount) === 0) return 0;
  return 1 - Math.abs(amount - forecastAmount) / Math.abs(forecastAmount);
}

// Shorter tokens (of, la, us) match too much by chance to count as a shared word.
const MIN_COMPARED_TOKEN = 3;

/** Token-based similarity, 0 to 1 */
function calculateStringSimilarity(str1: string, str2: string): number {
  if (!str1 || !str2) return 0;

  const s1 = str1.toLowerCase().trim();
  const s2 = str2.toLowerCase().trim();

  if (s1 === s2) return 1.0;

  if (s1.includes(s2) || s2.includes(s1)) {
    const longer = Math.max(s1.length, s2.length);
    const shorter = Math.min(s1.length, s2.length);
    return shorter / longer;
  }

  const tokens1 = s1.split(/\s+/).filter((t) => t.length >= MIN_COMPARED_TOKEN);
  const tokens2 = s2.split(/\s+/).filter((t) => t.length >= MIN_COMPARED_TOKEN);

  if (tokens1.length === 0 || tokens2.length === 0) return 0;

  let matchedTokens = 0;
  for (const token1 of tokens1) {
    if (
      tokens2.some(
        (token2) =>
          token1 === token2 || token1.includes(token2) || token2.includes(token1),
      )
    ) {
      matchedTokens++;
    }
  }

  return matchedTokens / Math.max(tokens1.length, tokens2.length);
}

// English filler never names a payee, so "Power and water" and "Gas and electric" share no word (#2390).
const FILLER_WORDS = ["to", "from", "at", "the", "a", "an", "and", "of", "for", "in", "on", "or", "by", "with"];

// Payment, rail, reference, company-form and filler words, never the vendor: two payees sharing only these are not alike.
const NON_VENDOR_WORDS = new Set([
  ...FILLER_WORDS, "city",
  "payment", "pmt", "pymt", "transaction", "txn", "purchase", "ref", "reference", "policy",
  "invoice", "inv", "autopay", "ach", "id", "nr",
  "co", "corp", "inc", "llc", "ltd", "com", "www", "check", "chk", "transfer", "xfer",
  "deposit", "zelle", "venmo", "paypal", "pos", "debit",
]);

// Billing months change per charge: a month beside a number is a date, not the vendor.
const MONTH_WORDS = new Set([
  "jan", "january", "feb", "february", "mar", "march", "apr", "april", "may", "jun", "june",
  "jul", "july", "aug", "august", "sep", "sept", "september", "oct", "october", "nov",
  "november", "dec", "december",
]);

// Card suffixes and unit, store or route numbers run to four characters; a longer digit run is a reference.
const SHORT_ID_MAX_LENGTH = 4;

const DIGIT = /\p{N}/u;
const LETTER = /\p{L}/u;
const DATE_OR_ID = /^[\p{N}#]+(?:[/.\-:][\p{N}#]+)+$/u;
const MASKED_CARD = /^x+(?=\p{N}+$)/u;

type TokenKind = "name" | "month" | "date" | "shortId" | "code" | "reference" | "nonVendor";

interface Token {
  token: string;
  start: number;
  end: number;
}

const JOINERS = /['\u2019&]/;

// Lowercase text without its joiners, each kept character mapped back to its place in the original.
function joinedChunk(chunk: string, offset: number): { text: string; origin: number[] } {
  let text = "";
  const origin: number[] = [];
  let at = offset;
  for (const char of chunk) {
    if (!JOINERS.test(char)) {
      const lower = char.toLowerCase();
      text += lower;
      for (let k = 0; k < lower.length; k++) origin.push(at + Math.min(k, char.length - 1));
    }
    at += char.length;
  }
  return { text, origin };
}

// A date like (11/03/26) or an id like 99-1234-55 stays one token, so its parts never read as short ids.
function tokensOf(text: string): Token[] {
  return [...text.matchAll(/\S+/g)].flatMap((found) => {
    const { text: chunk, origin } = joinedChunk(found[0], found.index);
    const lead = chunk.match(/^[^\p{L}\p{N}#]+/u)?.[0].length ?? 0;
    const core = chunk.slice(lead).replace(/[^\p{L}\p{N}]+$/u, "");
    const pieces = DATE_OR_ID.test(core)
      ? [{ at: 0, part: core }]
      : [...core.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ at: m.index, part: m[0] }));
    return pieces.flatMap(({ at, part }) => {
      const token = part.replace(MASKED_CARD, "");
      if (!token) return [];
      const first = lead + at + (part.length - token.length);
      return [{ token, start: origin[first], end: origin[first + token.length - 1] + 1 }];
    });
  });
}

const besideMonth = (tokens: Token[], i: number) => [tokens[i - 1], tokens[i + 1]].some((t) => MONTH_WORDS.has(t?.token ?? ""));
const besideDigit = (tokens: Token[], i: number) => [tokens[i - 1], tokens[i + 1]].some((t) => DIGIT.test(t?.token ?? ""));

function kindOf(tokens: Token[], i: number): TokenKind {
  const { token } = tokens[i];
  if (NON_VENDOR_WORDS.has(token)) return "nonVendor";
  if (MONTH_WORDS.has(token)) return besideDigit(tokens, i) ? "date" : "month";
  if (!DIGIT.test(token)) return "name";
  if (DATE_OR_ID.test(token)) return "reference";
  if (/^\p{N}{1,2}$/u.test(token) && besideMonth(tokens, i)) return "date";
  if (token.length <= SHORT_ID_MAX_LENGTH) return "shortId";
  return LETTER.test(token) ? "code" : "reference";
}

function classify(text: string): (Token & { kind: TokenKind })[] {
  const tokens = tokensOf(text);
  return tokens.map((token, i) => ({ ...token, kind: kindOf(tokens, i) }));
}

type Classified = ReturnType<typeof classify>;

const vendorWords = (words: Classified, keepShortIds: boolean): string[] =>
  words
    .filter(({ kind }) => kind === "name" || kind === "month" || (keepShortIds && kind === "shortId"))
    .map(({ token }) => token);

// Sharing only numbers, dates, months or non-vendor words is no sign of the same payee.
const nameTokens = (words: Classified): Classified =>
  words.filter(({ kind }) => kind === "name" || kind === "code");

const nameWords = (words: Classified): string[] => nameTokens(words).map(({ token }) => token);

/** The one reading of a payee's name: filler, numbers, dates and references dropped; scoring, evidence and highlights all use it (#2390) */
export function nameWordsOf(text: string): NameRun[] {
  return nameTokens(classify(text)).map(({ token, start, end }) => ({ word: token, start, end }));
}

const sameWords = (a: string[], b: string[]): boolean =>
  [...new Set(a)].sort().join(" ") === [...new Set(b)].sort().join(" ");

const sharesWord = (a: string[], b: string[]): boolean =>
  a.some((word) => b.includes(word)) || calculateStringSimilarity(a.join(" "), b.join(" ")) > 0;

// Equal, or one inside the other past two letters, as the token similarity counts.
function alike(a: string, b: string): boolean {
  return a === b || (Math.min(a.length, b.length) >= MIN_COMPARED_TOKEN && (a.includes(b) || b.includes(a)));
}

// A short name (BP, TV) the scorer found inside the whole other name: the first word holding it.
function shortNameHolders(charge: string[], plan: string[], scored: boolean): { charge: string[]; plan: string[]; scored: boolean } {
  const pairs = plan.flatMap((p) => {
    const holder = charge.find((c) => c.includes(p)) ?? charge.find((c) => c.length > 1 && p.includes(c));
    return holder ? [[holder, p]] : [];
  });
  return { charge: unique(pairs.map(([c]) => c)), plan: unique(pairs.map(([, p]) => p)), scored };
}

const unique = (words: string[]): string[] => [...new Set(words)];

/** The name words a charge and a plan item share, each side's own spelling; undefined when either has no name */
function sharedNameRuns(description: string, notes: string): MatchEvidence["name"] {
  const chargeAt = nameWordsOf(description);
  const planAt = nameWordsOf(notes);
  const charge = chargeAt.map(({ word }) => word);
  const plan = planAt.map(({ word }) => word);
  if (!plan.length) return undefined;
  const similarity = descriptionSimilarity(description, notes);
  if (similarity === 0) return { charge: [], plan: [], chargeRuns: [], planRuns: [], scored: false };
  if (!charge.length) return undefined;
  const scored = tierFor(similarity, DESCRIPTION_TIERS) !== undefined;
  const shared = (same: (a: string, b: string) => boolean) => ({
    charge: unique(charge.filter((c) => plan.some((p) => same(c, p)))),
    plan: unique(plan.filter((p) => charge.some((c) => same(c, p)))),
    scored,
  });
  const found = shared(alike);
  const { charge: sharedCharge, plan: sharedPlan, scored: earned } = found.plan.length ? found : shortNameHolders(charge, plan, scored);
  const runs = (words: NameRun[], wanted: string[]) => words.filter(({ word }) => wanted.includes(word));
  return { charge: sharedCharge, plan: sharedPlan, chargeRuns: runs(chargeAt, sharedCharge), planRuns: runs(planAt, sharedPlan), scored: earned };
}

// Raises only an exact vendor-word match and zeroes only pairs with no name word in common; the rest score as before (#1413).
function descriptionSimilarity(description: string, notes: string): number {
  const plan = classify(notes);
  const charge = classify(description);
  const keepShortIds = plan.some(({ kind }) => kind === "shortId");
  const planNames = nameWords(plan);
  const chargeNames = nameWords(charge);
  const planHasName = plan.some(({ kind }) => kind === "name");
  if (planHasName && sameWords(vendorWords(plan, keepShortIds), vendorWords(charge, keepShortIds))) return 1;
  if (planNames.length && chargeNames.length && !sharesWord(planNames, chargeNames)) return 0;
  return calculateStringSimilarity(keywordsOf(charge), keywordsOf(plan));
}

// No vendor word in common: the charge came from someone other than the plan's payee.
export function isOtherPayee(description: string | null | undefined, notes: string | null | undefined): boolean {
  return !!description && !!notes && descriptionSimilarity(description, notes) === 0;
}

// The similarity words keep rails and numbers, which the name test drops; only filler goes, as before.
const SIMILARITY_FILLER = new Set([...FILLER_WORDS, "payment", "transaction", "purchase"]);

// The same tokens the name test reads, so an apostrophe can't split what sharesWord just joined.
const keywordsOf = (words: Classified): string =>
  words.filter(({ token }) => !SIMILARITY_FILLER.has(token)).map(({ token }) => token).join(" ");
