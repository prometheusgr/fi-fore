const SOURCE_LABELS: Record<string, string> = {
  simplefin: "SimpleFIN",
};

/** Display name for a live provider id, e.g. "simplefin" → "SimpleFIN" */
export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}
