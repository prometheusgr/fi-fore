import { addMonths, getCurrentMonth } from "../utils/dateUtils";
import { READING_STREAK_MONTHS, Reading, ReadingHorizon, ReadingPieces, largestReading, readingPieces, readingsFrom, renderWithinStandard, withStreak } from "./readings";
import type { BudgetRuleService, MonthMix } from "./BudgetRuleService";

export interface MonthReadingLine {
  reading: Reading | null;
  horizon: ReadingHorizon;
  pieces: ReadingPieces;
}

type MixSource = Pick<BudgetRuleService, "getMonthMix">;

function summaryOf(mix: Pick<MonthMix, "actual" | "plan">, kind: "actual" | "forecast") {
  return kind === "actual" ? mix.actual : mix.plan;
}

// The Mix view's own numbers, so a reading and the screen beside it never disagree.
export class ReadingsService {
  constructor(private readonly mixes: MixSource) {}

  async monthReadings(month: string, kind: "actual" | "forecast" = "actual"): Promise<Reading[]> {
    return this.readingsOf(await this.mixFor(month), month, kind);
  }

  /** The Month page's one line: the largest reading, or none when every bucket is within its standard. `mix` saves a reload */
  async monthLine(month: string, mix?: Pick<MonthMix, "actual" | "plan">): Promise<MonthReadingLine | null> {
    const kind = month > getCurrentMonth() ? "forecast" : "actual";
    const loaded = mix ?? (await this.mixFor(month));
    const summary = summaryOf(loaded, kind);
    if (!summary || summary.ratios.length === 0) return null;
    const reading = largestReading(await this.readingsOf(loaded, month, kind));
    const horizon: ReadingHorizon = { kind, month };
    const pieces = reading ? readingPieces(reading) : { before: renderWithinStandard(horizon, summary.ratios.length), parts: [], after: "" };
    return { reading, horizon, pieces };
  }

  private async readingsOf(mix: Pick<MonthMix, "actual" | "plan">, month: string, kind: "actual" | "forecast"): Promise<Reading[]> {
    const readings = readingsFrom(summaryOf(mix, kind), { kind, month });
    if (readings.length === 0) return [];
    const earlier = [];
    for (let back = 1; back < READING_STREAK_MONTHS; back++) {
      earlier.push(summaryOf(await this.mixFor(addMonths(month, -back)), kind));
    }
    return withStreak(readings, earlier);
  }

  private mixFor(month: string): Promise<MonthMix> {
    return this.mixes.getMonthMix(month, undefined, [], { breakdowns: true });
  }
}
