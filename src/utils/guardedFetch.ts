import { blockedRequestMessage, outboundVerdict } from "../config/outboundRule";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class OutboundBlockedError extends Error {
  constructor(host: string) {
    super(blockedRequestMessage(host));
    this.name = "OutboundBlockedError";
  }
}

// A followed redirect skips the check, so a caller gets an error or the 3xx itself and asks again for the next hop.
function redirectMode(init?: RequestInit): RequestRedirect {
  return init?.redirect === "manual" ? "manual" : "error";
}

/** Main-process fetch that refuses, before sending, any host What leaves this machine doesn't list. */
export function createGuardedFetch(fetchImpl: FetchLike, log: (message: string) => void): FetchLike {
  return (url, init) => {
    const verdict = outboundVerdict(url);
    if (!verdict.allowed) {
      log(blockedRequestMessage(verdict.host));
      return Promise.reject(new OutboundBlockedError(verdict.host));
    }
    return fetchImpl(url, { ...init, redirect: redirectMode(init) });
  };
}

// Looks up fetch per call, so a test's stub of globalThis.fetch is honoured.
export const guardedFetch: FetchLike = createGuardedFetch(
  (url, init) => fetch(url, init),
  (message) => console.warn(message),
);
