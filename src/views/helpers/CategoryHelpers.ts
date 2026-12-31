const NO_CATEGORY = "uncategorized";

// Uncategorized is the absence of a decision, so changing away from it is not worth a "was:" note (#2198).
export function previousCategory(original: string | null | undefined, current: string): string | undefined {
  const name = original?.trim();
  if (!name || name === current || name.toLowerCase() === NO_CATEGORY) return undefined;
  return name;
}
