import type { ForecastService } from "./ForecastService";
import type { CategoryService } from "./CategoryService";
import { parsePlanCsv } from "./planImportParser";
import { FALLBACK_BUCKET } from "../models/Bucket";
import { planItemLabel, type ForecastInput, type ForecastItem } from "../models/Forecast";
import type { EffectiveBucket } from "../models/Category";
import type {
  PlanImportItem,
  PlanImportPreview,
  PlanImportPreviewItem,
  PlanImportResult,
  PlanImportRow,
  PlanItemBucket,
} from "../models/PlanImport";
import { getCurrentMonth } from "../utils/dateUtils";

type PlanKeyParts = Pick<ForecastInput, "category" | "notes" | "title" | "amount" | "frequency" | "target_month" | "end_month" | "interval_months">;

const ALREADY_PLANNED = "Already in your plan";

/** Two plan items are the same when name (blank when it equals the matching text), matching text, category, amount, repeat, start and end all match, ignoring case (#1039). */
export function planItemKey(item: PlanKeyParts): string {
  const repeat = item.interval_months ? `every-${item.interval_months}` : item.frequency;
  const label = planItemLabel({ notes: item.notes, category: item.category }).trim().toLowerCase();
  const title = (item.title?.trim() ?? "").toLowerCase();
  return [
    title === label ? "" : title,
    label,
    item.category.trim().toLowerCase(),
    Number(item.amount).toFixed(2),
    repeat,
    item.target_month ?? "",
    item.end_month ?? "",
  ].join("|");
}

function toForecastInput(item: PlanImportItem): ForecastInput {
  const sameAsCategory = item.name.trim().toLowerCase() === item.category.trim().toLowerCase();
  return {
    category: item.category,
    amount: item.amount,
    frequency: item.frequency,
    notes: sameAsCategory ? undefined : item.name,
    title: item.title,
    target_month: item.startMonth,
    end_month: item.endMonth ?? undefined,
  };
}

function importedKey(item: PlanImportItem): string {
  return planItemKey(toForecastInput(item));
}

// A sheet with no start month matches a plan line whatever its start.
function withoutStart(input: ForecastInput): string {
  return planItemKey({ ...input, target_month: undefined });
}

/** The rows new to the plan, and the rows skipped because the plan or an earlier row already has them. */
export function splitDuplicates(
  items: PlanImportItem[],
  existing: ForecastItem[],
): { fresh: PlanImportItem[]; duplicates: PlanImportRow[] } {
  const planned = new Set(existing.map(planItemKey));
  const plannedAnyStart = new Set(existing.map(withoutStart));
  const seen = new Map<string, number>();
  const fresh: PlanImportItem[] = [];
  const duplicates: PlanImportRow[] = [];
  for (const item of items) {
    const key = importedKey(item);
    const earlier = seen.get(key);
    const inPlan = item.startBlank ? plannedAnyStart.has(withoutStart(toForecastInput(item))) : planned.has(key);
    if (inPlan) duplicates.push({ row: item.row, reason: ALREADY_PLANNED });
    else if (earlier !== undefined) duplicates.push({ row: item.row, reason: `Same as row ${earlier}` });
    else {
      seen.set(key, item.row);
      fresh.push(item);
    }
  }
  return { fresh, duplicates };
}

// The bucket the ratio will count the item toward: income by sign, else its category's, else the Wants fallback.
function itemBucket(item: PlanImportItem, buckets: Map<string, EffectiveBucket>): PlanItemBucket {
  if (item.amount > 0) return { kind: "income" };
  const bucket = buckets.get(item.category.trim().toLowerCase());
  if (bucket?.kind === "bucket") return { kind: "bucket", name: bucket.name, assumed: bucket.assumed };
  return { kind: "bucket", name: FALLBACK_BUCKET, assumed: true };
}

export class PlanImportService {
  constructor(
    private readonly forecastService: ForecastService,
    private readonly categoryService: CategoryService,
  ) {}

  /** What an import of this file would add, skip and refuse; writes nothing. */
  async preview(csv: string, currentMonth: string = getCurrentMonth()): Promise<PlanImportPreview> {
    const parsed = parsePlanCsv(csv, currentMonth);
    const [existing, categories] = await Promise.all([
      this.forecastService.getUnlinkedForecasts(),
      this.categoryService.getAllCategoriesWithBuckets(),
    ]);
    const buckets = new Map(
      categories.filter((c) => c.effectiveBucket).map((c) => [c.name.trim().toLowerCase(), c.effectiveBucket!]),
    );
    const { fresh, duplicates } = splitDuplicates(parsed.items, existing);
    const items: PlanImportPreviewItem[] = fresh.map((item) => ({ ...item, bucket: itemBucket(item, buckets) }));
    return { ...parsed, items, duplicates };
  }

  /** Adds the preview's new items, all or none, re-read against the plan as it is now. */
  async accept(csv: string, currentMonth: string = getCurrentMonth()): Promise<PlanImportResult> {
    const { items } = await this.preview(csv, currentMonth);
    const created = await this.forecastService.createForecastItems(items.map(toForecastInput));
    const firstMonth = items.map((item) => item.startMonth).sort()[0] ?? null;
    return { createdIds: created.map((item) => item.id), firstMonth };
  }

  /** Removes the items an import created; how many were still there. */
  async undo(createdIds: number[]): Promise<number> {
    return await this.forecastService.deleteForecastItems(createdIds);
  }
}
