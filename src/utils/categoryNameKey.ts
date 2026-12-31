// SQLite's TRIM and LOWER, which the unique category index uses: spaces only, ASCII case only (#661).
export const trimSpaces = (name: string): string => name.replace(/^ +| +$/g, "");

export const categoryNameKey = (name: string): string =>
  trimSpaces(name).replace(/[A-Z]/g, (letter) => letter.toLowerCase());

// Income detection needs these exact roots, so any spelling of one names that root.
const ROOT_BY_KEY = new Map(
  ["Income", "Expense"].map((name) => [categoryNameKey(name), name]),
);

export const rootSpelling = (key: string): string | undefined => ROOT_BY_KEY.get(key);

function preferredSpelling(rowsBySpelling: Map<string, number>): string {
  let best = "";
  let bestRows = -1;
  for (const [spelling, rows] of rowsBySpelling) {
    if (rows > bestRows || (rows === bestRows && spelling < best)) {
      best = spelling;
      bestRows = rows;
    }
  }
  return best;
}

// The import preview and the category sync both name categories this way: a root's own name, else the most used spelling, then the smallest.
export function categoryNamesByKey(
  rows: Array<{ name: string; count: number }>,
): Map<string, string> {
  const spellingsByKey = new Map<string, Map<string, number>>();
  for (const { name, count } of rows) {
    const key = categoryNameKey(name);
    if (!key) continue;
    const spellings = spellingsByKey.get(key) ?? new Map<string, number>();
    const spelling = trimSpaces(name);
    spellings.set(spelling, (spellings.get(spelling) ?? 0) + count);
    spellingsByKey.set(key, spellings);
  }
  return new Map(
    [...spellingsByKey].map(([key, spellings]) => [
      key,
      rootSpelling(key) ?? preferredSpelling(spellings),
    ]),
  );
}
