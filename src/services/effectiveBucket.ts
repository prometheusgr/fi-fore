import { EffectiveBucket } from "../models/Category";
import { FALLBACK_BUCKET } from "./defaultCategoryBuckets";

// A row of EFFECTIVE_BUCKET_ROWS_SQL: the ratio's resolution of one category.
export interface EffectiveBucketRow {
  id: number;
  parent_id: number | null;
  bucket: string | null;
  inherited_from: string | null;
  assumed: number;
  income: number;
}

export type ResolvedBucket = Exclude<EffectiveBucket, { kind: "mixed" }>;

// The ratio's own rule: the category's bucket, else the income it feeds, else the Wants fallback
// every other spending category counts toward (assumed, like a new category's).
export function resolveEffectiveBucket(row: EffectiveBucketRow): ResolvedBucket {
  if (row.bucket) {
    return {
      kind: "bucket",
      name: row.bucket,
      assumed: Number(row.assumed) === 1,
      inheritedFrom: row.inherited_from,
    };
  }
  if (Number(row.income)) return { kind: "income" };
  return { kind: "bucket", name: FALLBACK_BUCKET, assumed: true, inheritedFrom: null };
}

// Every category's effective bucket. A parent with no mapping on its path whose leaves land in
// different buckets is "mixed": no single bucket describes it, though rows filed on it itself still
// count toward the fallback.
export function resolveEffectiveBuckets(rows: EffectiveBucketRow[]): Map<number, EffectiveBucket> {
  const resolved = new Map(rows.map((row) => [Number(row.id), resolveEffectiveBucket(row)]));
  const children = new Map<number, EffectiveBucketRow[]>();
  for (const row of rows) {
    if (row.parent_id === null) continue;
    const siblings = children.get(Number(row.parent_id)) ?? [];
    siblings.push(row);
    children.set(Number(row.parent_id), siblings);
  }

  const leafBuckets = (id: number): Set<string> => {
    const kids = children.get(id);
    if (!kids) {
      const own = resolved.get(id)!;
      return new Set(own.kind === "bucket" ? [own.name] : []);
    }
    return new Set(kids.flatMap((kid) => [...leafBuckets(Number(kid.id))]));
  };

  const result = new Map<number, EffectiveBucket>(resolved);
  for (const row of rows) {
    const id = Number(row.id);
    if (row.bucket || !children.has(id)) continue;
    if (leafBuckets(id).size > 1) result.set(id, { kind: "mixed" });
  }
  return result;
}
