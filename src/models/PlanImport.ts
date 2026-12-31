import type { DefaultBucket } from "./Bucket";

export type PlanFrequency = "monthly" | "quarterly" | "yearly" | "once";

export type PlanLayout = "frequency" | "months";

export interface PlanImportItem {
  row: number;
  name: string; // Transaction matching text, or the category when the file has none (#2283)
  title?: string;
  category: string;
  amount: number;
  frequency: PlanFrequency;
  startMonth: string;
  startBlank?: boolean; // the sheet gave no start, so startMonth is the current month
  endMonth: string | null;
  sheetBucket: DefaultBucket | null;
}

export interface PlanImportRow {
  row: number;
  reason: string;
}

export interface PlanImportParse {
  layout: PlanLayout | null;
  items: PlanImportItem[];
  rejected: PlanImportRow[];
  problem: string | null;
  rowsAboveHeader: number;
}

export type PlanItemBucket = { kind: "income" } | { kind: "bucket"; name: string; assumed: boolean };

export interface PlanImportPreviewItem extends PlanImportItem {
  bucket: PlanItemBucket;
}

export interface PlanImportPreview {
  layout: PlanLayout | null;
  items: PlanImportPreviewItem[];
  rejected: PlanImportRow[];
  duplicates: PlanImportRow[];
  problem: string | null;
  rowsAboveHeader: number;
}

export interface PlanImportResult {
  createdIds: number[];
  firstMonth: string | null;
}

export const PLAN_FREQUENCY_LABELS: Record<PlanFrequency, string> = {
  monthly: "monthly",
  quarterly: "quarterly",
  yearly: "yearly",
  once: "one-time",
};

const FREQUENCY_ORDER: PlanFrequency[] = ["monthly", "quarterly", "yearly", "once"];

/** "18 monthly, 3 yearly, 2 one-time": the preview's count per frequency. */
export function frequencyCounts(items: Pick<PlanImportItem, "frequency">[]): string {
  return FREQUENCY_ORDER.map((frequency) => [frequency, items.filter((i) => i.frequency === frequency).length] as const)
    .filter(([, count]) => count > 0)
    .map(([frequency, count]) => `${count} ${PLAN_FREQUENCY_LABELS[frequency]}`)
    .join(", ");
}
