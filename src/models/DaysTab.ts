export type DaysTab = "cash" | "review" | "ratio" | "categories";

export const DAYS_TABS: readonly DaysTab[] = ["cash", "review", "ratio", "categories"];

export function parseDaysTab(value: unknown): DaysTab | undefined {
  return DAYS_TABS.find((tab) => tab === value);
}

// The weekly check-in's work comes first: Days opens on Needs review while it has items.
export function defaultDaysTab(needsReviewCount: number): DaysTab {
  return needsReviewCount > 0 ? "review" : "cash";
}
