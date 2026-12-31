import { SimpleFinRequestRepository } from "../repositories/SimpleFinRequestRepository";
import {
  SIMPLEFIN_DAILY_REQUEST_LIMIT,
  SimpleFinHold,
  SimpleFinRequestKind,
  SimpleFinRequestOutcome,
  SimpleFinRequestUsage,
} from "../models/SimpleFinUsage";
import { parseDbTimestamp, toDbTimestamp } from "../utils/dateUtils";

const HOUR_MS = 60 * 60 * 1000;
/** Bridge replenishes quota "throughout the day", so the count is a rolling 24 hours. */
const COUNT_WINDOW_MS = 24 * HOUR_MS;
/** A week of rows covers any question about the last day with room to spare. */
const KEEP_MS = 7 * 24 * HOUR_MS;

/** fi-fore's own count of requests on its SimpleFIN token: SimpleFIN exposes no usage of its own (#2441). */
export class SimpleFinUsageService {
  constructor(private requests: SimpleFinRequestRepository) {}

  ledger(): string {
    return this.requests.ledger();
  }

  async record(kind: SimpleFinRequestKind, outcome: SimpleFinRequestOutcome, at: Date): Promise<void> {
    await this.requests.add({ requested_at: toDbTimestamp(at), kind, http_status: outcome.status, warned: outcome.warned ? 1 : 0 });
    await this.requests.deleteBefore(toDbTimestamp(new Date(at.getTime() - KEEP_MS)));
  }

  /** A new token starts with its own quota, so the last one's count and warning no longer apply. */
  async forget(): Promise<void> {
    await this.requests.deleteAll();
  }

  /** `needed`: the requests the next sync would send; it is held until that many fit under the limit. */
  async getUsage(now: Date, needed = 1): Promise<SimpleFinRequestUsage> {
    const counted = await this.requests.listAfter(toDbTimestamp(new Date(now.getTime() - COUNT_WINDOW_MS)));
    const count = counted.length;
    const nextSlotAt = count > 0 ? dropsOutAt(counted[0].requested_at) : null;
    const warnedAt = counted.filter((r) => r.warned).pop()?.requested_at ?? null;
    const holds: Omit<SimpleFinHold, "hours">[] = [];
    const over = count + needed - SIMPLEFIN_DAILY_REQUEST_LIMIT;
    // With nothing counted there is nothing to wait out.
    if (over > 0 && count > 0) holds.push({ reason: "limit", until: dropsOutAt(counted[Math.min(over, count) - 1].requested_at) });
    if (warnedAt) holds.push({ reason: "warning", until: dropsOutAt(warnedAt) });
    const latest = holds.sort((a, b) => a.until.localeCompare(b.until)).pop();
    const hold = latest ? { ...latest, hours: hoursUntil(latest.until, now) } : null;
    const room = hold ? 0 : Math.max(0, SIMPLEFIN_DAILY_REQUEST_LIMIT - count);
    return { count, limit: SIMPLEFIN_DAILY_REQUEST_LIMIT, room, nextSlotAt, hold };
  }
}

function dropsOutAt(requestedAt: string): string {
  return toDbTimestamp(new Date(parseDbTimestamp(requestedAt)!.getTime() + COUNT_WINDOW_MS));
}

function hoursUntil(until: string, now: Date): number {
  return Math.max(1, Math.ceil((parseDbTimestamp(until)!.getTime() - now.getTime()) / HOUR_MS));
}
