import { cssColor } from "../BaseView";
import { bucketKey } from "../../models/Bucket";

const BUCKET_TOKENS: Record<string, string> = {
  needs: "var(--needs)",
  wants: "var(--wants)",
  savings: "var(--savings)",
};

/** One color per bucket everywhere: the three buckets use their tokens; a custom rule bucket keeps its stored color */
export function bucketColor(name: string, colorCode?: string | null): string {
  return BUCKET_TOKENS[bucketKey(name)] ?? cssColor(colorCode, "var(--bucket-other)");
}
