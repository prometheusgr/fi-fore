/** The fixed 50/30/20 buckets and how every page names and orders them (#272) */

// Fixed by design (#272): users remap per category.
export type DefaultBucket = "Needs" | "Wants" | "Savings";

// What the ratio math already does with unfiled spend; PRODUCT.md keeps Needs a short, deliberate list (#758).
export const FALLBACK_BUCKET: DefaultBucket = "Wants";

// A rule bucket stored as "Invest" (a backup from before migration 070) is the Savings bucket.
export function bucketKey(name: string): string {
  const key = name.trim().toLowerCase();
  return key === "invest" ? "savings" : key;
}

const BUCKET_ORDER = ["needs", "wants", "savings"];

// Every bar, legend and breakdown reads Needs, Wants, Savings; a custom bucket goes last.
export function bucketRank(name: string): number {
  const rank = BUCKET_ORDER.indexOf(bucketKey(name));
  return rank === -1 ? BUCKET_ORDER.length : rank;
}
