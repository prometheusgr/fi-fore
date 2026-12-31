/** What fi-fore thinks happened to a bank row, in Days' terms; the Transactions row's tag reads it (#2428) */
export type TransactionStatus =
  | { kind: "matched"; plan: string; matchId: number }
  | { kind: "budget"; budget: string }
  | { kind: "transfer"; direction: TransferDirection; otherAccount: string; autoPaired: boolean; otherLeg?: TransferOtherLeg }
  | { kind: "suggested"; plan: string; forecastId: number; delayedFrom?: string }
  | { kind: "transfer-suggested"; direction: TransferDirection; otherAccount: string; firstId: number; secondId: number }
  | { kind: "needs-review" }
  | { kind: "not-in-plan"; reviewed: boolean; skipsReview?: true };

export type TransactionStatusKind = TransactionStatus["kind"];

export type TransferDirection = "to" | "from";

export interface TransferOtherLeg {
  id: number;
  date: string;
}

/** The Show chips on Transactions, each a group of status tags, in the order the bar shows them (#2429) */
export const SHOW_GROUPS = ["needs-review", "not-in-plan", "matched", "budget", "transfer"] as const;

export type ShowGroup = (typeof SHOW_GROUPS)[number];

export type ShowCounts = Record<ShowGroup | "all", number>;

export function isShowGroup(value: unknown): value is ShowGroup {
  return SHOW_GROUPS.includes(value as ShowGroup);
}
