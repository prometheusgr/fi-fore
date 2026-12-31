import { monthState, type MonthCheckIn, type MonthState, type YearCheckIn } from "../models/MonthState";

export interface MonthStateDependencies {
  householdClock: { currentMonth(): Promise<string> };
  transactionMonths: () => Promise<string[]>;
  /** Needs review less the plan items never seen, which an ended month lists as missed instead (#2670) */
  countToCheckIn: (month: string) => Promise<number>;
}

/** A month is checked in once it has ended in the household's zone with nothing left to review but missed plan items (owner, 21 December 2026) */
export class MonthStateService {
  constructor(private readonly deps: MonthStateDependencies) {}

  async stateOf(month: string): Promise<MonthState> {
    return (await this.checkInOf(month)).state;
  }

  /** The state and what is left to check in, counted once (#2631) */
  async checkInOf(month: string): Promise<MonthCheckIn> {
    return (await this.checkInsOf([month])).get(month)!;
  }

  async statesOf(months: string[]): Promise<Map<string, MonthState>> {
    const checkIns = await this.checkInsOf(months);
    return new Map([...checkIns].map(([month, checkIn]) => [month, checkIn.state]));
  }

  private async checkInsOf(months: string[]): Promise<Map<string, MonthCheckIn>> {
    const [thisMonth, withTransactions] = await Promise.all([this.deps.householdClock.currentMonth(), this.deps.transactionMonths()]);
    const held = new Set(withTransactions);
    const checkIns = await Promise.all(
      months.map(async (month): Promise<[string, MonthCheckIn]> => {
        const hasTransactions = held.has(month);
        const reviewCount = month < thisMonth && hasTransactions ? await this.deps.countToCheckIn(month) : 0;
        return [month, { state: monthState(month, thisMonth, { hasTransactions, reviewCount }), toCheckIn: reviewCount }];
      }),
    );
    return new Map(checkIns);
  }

  async yearCheckIn(year: number): Promise<YearCheckIn> {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    const states = [...(await this.statesOf(months))];
    return {
      checkedIn: states.filter(([, state]) => state === "checked-in").length,
      running: states.find(([, state]) => state === "running")?.[0] ?? null,
    };
  }
}
