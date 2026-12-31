import { UserPreferenceService } from "./UserPreferenceService";
import { ValidationError } from "../errors/AppError";
import { dateInTimeZone, isTimeZone } from "../utils/dateUtils";

export const HOUSEHOLD_TIME_ZONE_KEY = "household_time_zone";
// Unset: the process's own zone, which on desktop is the person's (#1343).
export const DEFAULT_HOUSEHOLD_TIME_ZONE: string | null = null;
// Stored when the household picks the process zone, so a later browser seed doesn't overrule that choice.
export const PROCESS_TIME_ZONE_CHOICE = "process";

// Intl accepts any case and alias; store a name the Setup list holds, so the saved zone shows as chosen.
function listSpelling(zone: string, zones: string[]): string {
  const find = (name: string) => zones.find((listed) => listed.toLowerCase() === name.toLowerCase());
  const resolved = new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  return find(zone) ?? find(resolved) ?? resolved;
}

/** The household's "today": one IANA zone per household, the same day for every member (#1343, #290) */
export class HouseholdClockService {
  constructor(private preferences: UserPreferenceService) {}

  async getTimeZone(): Promise<string | null> {
    const stored = await this.preferences.getPreference(HOUSEHOLD_TIME_ZONE_KEY);
    return stored !== null && isTimeZone(stored) ? stored : DEFAULT_HOUSEHOLD_TIME_ZONE;
  }

  /** An empty value chooses the process's own zone */
  async setTimeZone(value: string): Promise<void> {
    if (value !== "" && !isTimeZone(value)) throw new ValidationError("Choose a time zone from the list");
    await this.preferences.setPreference(HOUSEHOLD_TIME_ZONE_KEY, value === "" ? PROCESS_TIME_ZONE_CHOICE : listSpelling(value, this.zoneOptions()));
  }

  /** The browser's zone, kept only while the household has made no choice; true when it was kept */
  async seedTimeZone(value: string): Promise<boolean> {
    if (!isTimeZone(value)) return false;
    return this.preferences.setPreferenceIfAbsent(HOUSEHOLD_TIME_ZONE_KEY, listSpelling(value, this.zoneOptions()));
  }

  async today(now: Date = new Date()): Promise<string> {
    return dateInTimeZone(now, await this.getTimeZone());
  }

  async currentMonth(now: Date = new Date()): Promise<string> {
    return (await this.today(now)).slice(0, 7);
  }

  /** Every zone the runtime knows, for the Setup list */
  zoneOptions(): string[] {
    const zones = Intl.supportedValuesOf("timeZone");
    // V8 leaves UTC out of the list, though it is a zone a household can mean.
    return zones.includes("UTC") ? zones : ["UTC", ...zones];
  }

  /** The process's own zone, which an unset household uses */
  processTimeZone(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
}
