export function getConfidenceClass(confidence: number): string {
  if (confidence >= 90) return "confidence-high";
  if (confidence >= 70) return "confidence-medium";
  return "confidence-low";
}

export function getConfidenceStars(confidence: number): string {
  if (confidence >= 90) return "★★★";
  if (confidence >= 70) return "★★";
  if (confidence >= 50) return "★";
  return "";
}
