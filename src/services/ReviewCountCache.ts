export interface ChangeStamped {
  changeStamp(): Promise<string | null>;
}

/** One household's Needs review counts and recurring proposals, kept while its database's change stamp holds still (#2672, #2306) */
export class ReviewCountCache {
  private stamp: string | null = null;
  private counts = new Map<string, unknown>();
  private inFlight = new Map<string, Promise<unknown>>();
  private inFlightStamp: string | null = null;

  constructor(private readonly source: ChangeStamped) {}

  async count(key: string, compute: () => Promise<number>): Promise<number> {
    return this.read(key, compute);
  }

  async read<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const stamp = await this.source.changeStamp();
    const kept = stamp !== null && stamp === this.stamp ? (this.counts.get(key) as T | undefined) : undefined;
    if (kept !== undefined) return kept;
    if (stamp === null) return compute();
    const shared = this.inFlightStamp === stamp ? (this.inFlight.get(key) as Promise<T> | undefined) : undefined;
    if (shared) return shared;
    return this.share(stamp, key, compute);
  }

  // Callers asking for the same key at the same stamp wait on one compute; a rejection is dropped, never kept.
  private share<T>(stamp: string, key: string, compute: () => Promise<T>): Promise<T> {
    if (this.inFlightStamp !== stamp) {
      this.inFlightStamp = stamp;
      this.inFlight = new Map();
    }
    const flights = this.inFlight;
    const pending = this.computeAndKeep(stamp, key, compute);
    flights.set(key, pending);
    const forget = () => {
      if (flights.get(key) === pending) flights.delete(key);
    };
    pending.then(forget, forget);
    return pending;
  }

  private async computeAndKeep<T>(stamp: string, key: string, compute: () => Promise<T>): Promise<T> {
    const counted = await compute();
    // A write that landed while counting may or may not be in the count, so it isn't kept.
    const after = await this.source.changeStamp().catch(() => null);
    if (after === stamp) this.keep(stamp, key, counted);
    return counted;
  }

  private keep(stamp: string, key: string, count: unknown): void {
    if (stamp !== this.stamp) {
      this.stamp = stamp;
      this.counts = new Map();
    }
    this.counts.set(key, count);
  }
}

// Keyed on the household's database, so per-request containers share it and two households never do.
const caches = new WeakMap<ChangeStamped, ReviewCountCache>();

export function reviewCountCacheFor(source: ChangeStamped): ReviewCountCache {
  let cache = caches.get(source);
  if (!cache) {
    cache = new ReviewCountCache(source);
    caches.set(source, cache);
  }
  return cache;
}
