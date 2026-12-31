import { DatabaseManager } from "../database/DatabaseManager";
import { readSampleSeededOn, writeSampleHousehold } from "../repositories/sampleHouseholdRepository";
import { buildSampleHousehold } from "./sampleHousehold";
import { toLocalDateString } from "../utils/dateUtils";

// The desktop app serves one household, so it needs a key of its own.
export const DESKTOP_HOUSEHOLD_KEY = "desktop";

// In-process state, like DatabaseManager's connection cache: a restart returns everyone to their own data.
export class SampleHouseholdSwitch {
  private readonly open = new Set<string>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  isOpen(householdKey: string): boolean {
    return this.open.has(householdKey);
  }

  /** Switch to the sample, rebuilding it when it was seeded on an earlier day */
  async openSample(real: DatabaseManager, householdKey: string): Promise<void> {
    const today = toLocalDateString(this.now());
    const seededOn = await readSampleSeededOn(DatabaseManager.getSampleInstanceFor(real));
    if (seededOn !== today) await this.rebuild(real);
    this.open.add(householdKey);
  }

  async resetSample(real: DatabaseManager, householdKey: string): Promise<void> {
    await this.rebuild(real);
    this.open.add(householdKey);
  }

  async closeSample(real: DatabaseManager, householdKey: string): Promise<void> {
    this.open.delete(householdKey);
    await DatabaseManager.releaseSampleInstanceFor(real);
  }

  sampleDatabaseFor(real: DatabaseManager): DatabaseManager {
    return DatabaseManager.getSampleInstanceFor(real);
  }

  private async rebuild(real: DatabaseManager): Promise<void> {
    await DatabaseManager.discardSampleInstanceFor(real);
    const now = this.now();
    const sample = DatabaseManager.getSampleInstanceFor(real);
    await writeSampleHousehold(sample, buildSampleHousehold(now), toLocalDateString(now));
  }
}

export const sampleHouseholds = new SampleHouseholdSwitch();
