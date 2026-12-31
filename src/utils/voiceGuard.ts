// PRODUCT.md › Stance: copy states facts; it never prescribes, ranks or shames. Shared with the Readings copy guard (#1196).

const word = (text: string) => new RegExp(`(?<![\\w.-])${text}(?![\\w-])`, "gi");

export const VOICE_BANNED_PHRASES: { pattern: RegExp; reason: "prescribes" | "ranks" | "shames" }[] = [
  { pattern: word("should(n['’]t)?"), reason: "prescribes" },
  // "Try again" / "try exporting again" is a retry control, and "Try a change" names Month's preview control (#2582): not advice.
  { pattern: /(?<![\w.-])try(?![\w-])(?!(\s+\w+ing)?\s+again\b)(?!\s+a\s+change(?![\w\s-]*\w))/gi, reason: "prescribes" },
  { pattern: word("consider(ing)?"), reason: "prescribes" },
  { pattern: word("cut(ting)?"), reason: "prescribes" },
  { pattern: word("reduce"), reason: "prescribes" },
  { pattern: word("save on"), reason: "prescribes" },
  { pattern: word("percentiles?"), reason: "ranks" },
  { pattern: word("overspen(t|d|ding)"), reason: "shames" },
  { pattern: word("wasted?"), reason: "shames" },
  { pattern: word("splurg(e|ed|ing)"), reason: "shames" },
  { pattern: word("blew"), reason: "shames" },
  { pattern: word("guilt(y)?"), reason: "shames" },
  { pattern: word("irresponsible"), reason: "shames" },
  { pattern: word("bad"), reason: "shames" },
];

export interface VoiceBreach {
  phrase: string;
  reason: string;
}

export function findVoiceBreaches(text: string): VoiceBreach[] {
  return VOICE_BANNED_PHRASES.flatMap(({ pattern, reason }) =>
    [...text.matchAll(pattern)].map((match) => ({ phrase: match[0], reason })),
  );
}
