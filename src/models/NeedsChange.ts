/** Month › Needs › Try a change (#2582): a starter that changes a need, previewed against the plan's average month, kept only on request */

import type { ScenarioLineDirection, ScenarioLineFrequency } from "./ScenarioStarter";
import type { BucketSplitShare } from "./WhatIfEffects";
import type { SplitChange } from "./WhatIfPage";

export const NEEDS_CHANGE_URL = "/api/month/needs-change";
export const NEEDS_CHANGE_KEEP_URL = "/api/month/needs-change/keep";

/** A starter that changes a need, as the Needs card lists it */
export interface NeedsLever {
  key: string;
  name: string;
}

/** Needs' share of money in, the plan's average month */
export interface NeedsShare {
  bucket: string;
  share: number;
  line: number;
}

export interface NeedsChangeOverview {
  needs: NeedsShare;
  levers: NeedsLever[];
}

/** One of a change's lines: `index` is its place in the starter's lines, `amount` unsigned */
export interface NeedsChangeLine {
  index: number;
  label: string;
  frequency: ScenarioLineFrequency;
  direction: ScenarioLineDirection;
  amount: number;
}

export interface NeedsChangePreview {
  key: string;
  name: string;
  reason: string;
  // The month the what-if would start: next month, as on What-if.
  month: string;
  // Costs the change stops, at the plan's own amounts.
  stops: NeedsChangeLine[];
  // Lines the household fills in.
  inputs: NeedsChangeLine[];
  // False until an amount is typed: the figures wait, so a stopped cost is never read against a new one at $0.
  entered: boolean;
  split: { before: BucketSplitShare[]; after: BucketSplitShare[] };
  needs: { bucket: string; before: number; after: number; line: number };
  // Null when Needs moves under a point.
  change: SplitChange | null;
}

/** Amounts typed into a preview, by line index */
export type NeedsChangeAmounts = Record<string, unknown>;
