import { MatchSuggestion, occurrenceKey } from "../models/Reconciliation";

/** Below one star the matcher is guessing on amount alone, so the row offers no suggestion. */
export const MIN_SUGGESTION_CONFIDENCE = 50;

/** Three stars: a link nobody checks row by row must agree on description too, not only category and amount. */
export const BULK_ACCEPT_MIN_CONFIDENCE = 90;

function keyOf(s: MatchSuggestion): string {
  return occurrenceKey(s.forecast_item_id, s.occurrence_month);
}

/** Each forecast occurrence's best shown suggestion; suggestions arrive sorted by confidence, best first */
export function buildTopSuggestionMap(
  suggestions: MatchSuggestion[],
): Map<string, MatchSuggestion> {
  const map = new Map<string, MatchSuggestion>();
  for (const s of suggestions) {
    if (s.confidence < MIN_SUGGESTION_CONFIDENCE) continue;
    const key = keyOf(s);
    if (!map.has(key)) {
      map.set(key, s);
    }
  }
  return map;
}

function countBy<T, K>(items: T[], key: (item: T) => K): Map<K, number> {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

/** The rows Accept all links: a confident top match no other shown row or equal candidate competes with */
export function bulkAcceptableSuggestions(suggestions: MatchSuggestion[]): MatchSuggestion[] {
  const top = buildTopSuggestionMap(suggestions);
  const shown = [...top.values()];
  const rowsPerTransaction = countBy(shown, (s) => s.transaction_id);
  const atTopConfidence = countBy(
    suggestions.filter((s) => s.confidence === top.get(keyOf(s))?.confidence),
    keyOf,
  );
  return shown.filter(
    (s) =>
      s.confidence >= BULK_ACCEPT_MIN_CONFIDENCE &&
      rowsPerTransaction.get(s.transaction_id) === 1 &&
      atTopConfidence.get(keyOf(s)) === 1,
  );
}

/** Flags the Accept all rows on the suggestions themselves, so views and the accept route read one answer */
export function flagBulkAcceptable(suggestions: MatchSuggestion[]): MatchSuggestion[] {
  for (const s of bulkAcceptableSuggestions(suggestions)) s.bulk_acceptable = true;
  return suggestions;
}
