import { AppError } from "../errors/AppError";
import {
  SIMPLEFIN_CLAIM_NETWORK_ERROR,
  SIMPLEFIN_DAMAGED_TOKEN_ERROR,
  SIMPLEFIN_NETWORK_ERROR,
  SIMPLEFIN_PAYMENT_ERROR,
  SIMPLEFIN_RESPONSE_ERROR,
  SIMPLEFIN_REVOKED_ERROR,
  simpleFinHttpError,
} from "../models/SimpleFinProblem";
import { SIMPLEFIN_DOMAIN } from "../config/outboundDestinations";
import { guardedFetch } from "../utils/guardedFetch";
import type { SimpleFinRequestOutcome } from "../models/SimpleFinUsage";

/** SimpleFIN Bridge asks for no more than 45 days of transactions per /accounts request and warns beyond that. */
export const MAX_REQUEST_DAYS = 45;

/** Bridge answers from its own cache in seconds; a minute without headers or body means it isn't coming, so the sync fails instead of spinning. */
export const SIMPLEFIN_REQUEST_TIMEOUT_MS = 60_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many /accounts requests fetchAccounts sends for [start, end): one per MAX_REQUEST_DAYS chunk. */
export function requestsFor(start: Date, end: Date): number {
  return Math.max(0, Math.ceil((end.getTime() - start.getTime()) / (MAX_REQUEST_DAYS * DAY_MS)));
}

// Messages are fixed strings: a SimpleFIN error must never carry the Access URL.
export class SimpleFinError extends AppError {}

export class SimpleFinTokenMalformedError extends SimpleFinError {
  constructor() {
    super(400, "That isn't a SimpleFIN setup token. Copy it again from SimpleFIN Bridge.", "SIMPLEFIN_TOKEN_MALFORMED");
  }
}

export class SimpleFinForbiddenError extends SimpleFinError {
  constructor(message: string) {
    super(502, message, "SIMPLEFIN_FORBIDDEN");
  }
}

export class SimpleFinPaymentRequiredError extends SimpleFinError {
  constructor() {
    super(502, SIMPLEFIN_PAYMENT_ERROR, "SIMPLEFIN_PAYMENT_REQUIRED");
  }
}

export class SimpleFinNetworkError extends SimpleFinError {
  constructor(message = SIMPLEFIN_NETWORK_ERROR) {
    super(502, message, "SIMPLEFIN_NETWORK");
  }
}

export class SimpleFinResponseError extends SimpleFinError {
  constructor(message = SIMPLEFIN_RESPONSE_ERROR) {
    super(502, message, "SIMPLEFIN_RESPONSE");
  }
}

export interface SimpleFinTransaction {
  id: string;
  posted: number;
  amount: string;
  description: string;
  transacted_at?: number;
  pending?: boolean;
}

/** A position SimpleFIN Bridge lists on an investment account; numbers arrive as strings. */
export interface SimpleFinHolding {
  id: string;
  symbol?: string;
  description?: string;
  currency?: string;
  shares?: string;
  market_value?: string;
  cost_basis?: string;
  purchase_price?: string;
  created?: number;
}

export interface SimpleFinAccount {
  id: string;
  name: string;
  conn_id?: string;
  currency: string;
  balance?: string;
  "balance-date"?: number;
  transactions?: SimpleFinTransaction[];
  holdings?: SimpleFinHolding[];
}

export interface SimpleFinErrorEntry {
  code: string;
  msg: string;
  account_id?: string;
  conn_id?: string;
}

/** A login at one institution; accounts point at it by conn_id. */
export interface SimpleFinConnection {
  conn_id: string;
  name: string;
  org_id?: string;
  /** The bank's own site, and SimpleFIN's page for this login; both are third-party data (#741). */
  org_url?: string;
  sfin_url?: string;
}

export interface SimpleFinAccountSet {
  errlist: SimpleFinErrorEntry[];
  // The protocol's deprecated `errors` strings, where Bridge warns about too many requests (#2440).
  warnings: string[];
  connections: SimpleFinConnection[];
  accounts: SimpleFinAccount[];
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Hears about every /accounts request once it settles, a failed one too (#2441). */
export type SimpleFinRequestListener = (outcome: SimpleFinRequestOutcome) => Promise<void> | void;

/** Speaks the SimpleFIN v2 protocol. One instance per Access URL. */
export class SimpleFinClient {
  // Private fields stay out of util.inspect and JSON, so a logged client leaks nothing.
  readonly #accountsUrl: string;
  readonly #authorization: string;
  readonly #fetch: FetchLike;
  readonly #onRequest?: SimpleFinRequestListener;

  constructor(accessUrl: string, fetchImpl: FetchLike = guardedFetch, onRequest?: SimpleFinRequestListener) {
    const parsed = parseAccessUrl(accessUrl);
    if (!parsed) throw new SimpleFinResponseError(SIMPLEFIN_DAMAGED_TOKEN_ERROR);
    const { url, username, password } = parsed;
    // Node fetch rejects URLs with credentials, so they travel as a header instead.
    this.#authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
    this.#accountsUrl = `${url.origin}${url.pathname.replace(/\/$/, "")}/accounts`;
    this.#fetch = fetchImpl;
    this.#onRequest = onRequest;
  }

  /** Exchanges a one-time setup token for the household's Access URL. */
  static async claim(setupToken: string, fetchImpl: FetchLike = guardedFetch): Promise<string> {
    const claimUrl = decodeSetupToken(setupToken);
    const res = await send(fetchImpl, claimUrl, { method: "POST", headers: { "Content-Length": "0" } }).catch(() => {
      throw new SimpleFinNetworkError(SIMPLEFIN_CLAIM_NETWORK_ERROR);
    });
    // SimpleFIN answers 403 for both an unknown and an already-claimed token.
    if (res.status === 403) {
      throw new SimpleFinForbiddenError("SimpleFIN didn't accept this token. Each token works once — create a new one.");
    }
    if (!res.ok) throw new SimpleFinResponseError(simpleFinHttpError(res.status));
    const accessUrl = (
      await res.text().catch(() => {
        throw new SimpleFinNetworkError(SIMPLEFIN_CLAIM_NETWORK_ERROR);
      })
    ).trim();
    if (!parseAccessUrl(accessUrl)) throw new SimpleFinResponseError();
    return accessUrl;
  }

  /** Every account, with transactions in [start, end), pulled in chunks of MAX_REQUEST_DAYS. */
  async fetchAccounts(
    start: Date,
    end: Date,
    { balancesOnly = false }: { balancesOnly?: boolean } = {},
  ): Promise<SimpleFinAccountSet> {
    if (balancesOnly) return this.request({ "balances-only": "1" });

    const merged: SimpleFinAccountSet = { errlist: [], warnings: [], connections: [], accounts: [] };
    const byId = new Map<string, SimpleFinAccount>();
    for (let from = start.getTime(); from < end.getTime(); from += MAX_REQUEST_DAYS * DAY_MS) {
      const to = Math.min(from + MAX_REQUEST_DAYS * DAY_MS, end.getTime());
      const chunk = await this.request({
        "start-date": String(Math.floor(from / 1000)),
        "end-date": String(Math.floor(to / 1000)),
      });
      merged.errlist = uniqueErrors([...merged.errlist, ...chunk.errlist]);
      merged.warnings = [...new Set([...merged.warnings, ...chunk.warnings])];
      for (const connection of chunk.connections) {
        if (!merged.connections.some((c) => c.conn_id === connection.conn_id)) merged.connections.push(connection);
      }
      for (const account of chunk.accounts) {
        const known = byId.get(account.id);
        if (known) {
          // A server may return a boundary transaction in both chunks.
          const seen = new Set(known.transactions!.map((t) => t.id));
          known.transactions!.push(...(account.transactions ?? []).filter((t) => !seen.has(t.id)));
        } else {
          const copy = { ...account, transactions: [...(account.transactions ?? [])] };
          byId.set(account.id, copy);
          merged.accounts.push(copy);
        }
      }
    }
    return merged;
  }

  private async request(params: Record<string, string>): Promise<SimpleFinAccountSet> {
    const query = new URLSearchParams({ ...params, version: "2" });
    const outcome: SimpleFinRequestOutcome = { status: null, warned: false };
    try {
      const res = await send(this.#fetch, `${this.#accountsUrl}?${query}`, {
        headers: { Authorization: this.#authorization },
      });
      outcome.status = res.status;
      const set = await readAccountSet(res);
      outcome.warned = set.warnings.length > 0;
      return set;
    } finally {
      await this.#onRequest?.(outcome);
    }
  }
}

async function readAccountSet(res: Response): Promise<SimpleFinAccountSet> {
  if (res.status === 403) {
    throw new SimpleFinForbiddenError(SIMPLEFIN_REVOKED_ERROR);
  }
  if (res.status === 402) throw new SimpleFinPaymentRequiredError();
  if (!res.ok) throw new SimpleFinResponseError(simpleFinHttpError(res.status));

  let body: Partial<SimpleFinAccountSet> & { errors?: unknown };
  try {
    body = (await res.json()) as Partial<SimpleFinAccountSet> & { errors?: unknown };
  } catch (err) {
    // A body that stopped arriving (the timeout) is a lost connection; only one that arrived and didn't parse is SimpleFIN's.
    throw err instanceof SyntaxError ? new SimpleFinResponseError() : new SimpleFinNetworkError();
  }
  return {
    errlist: Array.isArray(body?.errlist) ? body.errlist : [],
    warnings: Array.isArray(body?.errors) ? body.errors.filter((e): e is string => typeof e === "string") : [],
    connections: Array.isArray(body?.connections) ? body.connections : [],
    accounts: Array.isArray(body?.accounts) ? body.accounts : [],
  };
}

/** Errors about different logins or accounts stay apart even when their msg is the same. */
export function uniqueErrors(errlist: SimpleFinErrorEntry[]): SimpleFinErrorEntry[] {
  const keys = new Set<string>();
  return errlist.filter((e) => {
    const key = JSON.stringify([e.code, e.msg, e.account_id, e.conn_id]);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

/** The fetch's own error may quote the URL, so it is dropped, not wrapped. */
async function send(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<Response> {
  try {
    // A followed redirect could leave SimpleFIN's hosts, past the SSRF allowlist.
    return await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(SIMPLEFIN_REQUEST_TIMEOUT_MS) });
  } catch {
    throw new SimpleFinNetworkError();
  }
}

/** A token or Access URL is user input, so only SimpleFIN's hosts are ever called; anything else would be SSRF in server mode. */
export function isSimpleFinUrl(url: URL): boolean {
  return url.protocol === "https:" && (url.hostname === SIMPLEFIN_DOMAIN || url.hostname.endsWith(`.${SIMPLEFIN_DOMAIN}`));
}

function decodeSetupToken(token: string): string {
  const trimmed = token.trim();
  if (!/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) throw new SimpleFinTokenMalformedError();
  try {
    const url = new URL(Buffer.from(trimmed, "base64").toString("utf8"));
    if (!isSimpleFinUrl(url)) throw new SimpleFinTokenMalformedError();
    return url.toString();
  } catch {
    throw new SimpleFinTokenMalformedError();
  }
}

function parseAccessUrl(accessUrl: string): { url: URL; username: string; password: string } | null {
  try {
    const url = new URL(accessUrl);
    if (!isSimpleFinUrl(url) || !url.username || !url.password) return null;
    return {
      url,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  } catch {
    return null;
  }
}
