export interface PageSnapshot {
  status: number;
  finalUrl: string;
  html: string;
}

export type SignInVerdict = { ok: true } | { ok: false; reason: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

// A weekly check that hangs would hold a CI runner for nothing.
const CHECK_TIMEOUT_MS = 20_000;
const SIMPLEFIN_HOST = /(^|\.)simplefin\.org$/;
// Loose on purpose: copy and markup change, but a sign-in page keeps one of these.
const PASSWORD_FIELD = /<input[^>]*type\s*=\s*["']?password/i;
const LOGIN_FORM = /<form[^>]*action\s*=\s*["'][^"']*(log-?in|sign-?in|auth|session)/i;
const LOGIN_LINK = /<a[^>]*href\s*=\s*["'][^"']*(log-?in|sign-?in)/i;
const LOGIN_WORDING = />\s*(sign|log)[\s-]?in\s*</i;

/** True when the page offers a way to sign in: a password field, a login form, or a sign-in link or button. */
export function hasSignInAffordance(html: string): boolean {
  return [PASSWORD_FIELD, LOGIN_FORM, LOGIN_LINK, LOGIN_WORDING].some((pattern) => pattern.test(html));
}

/** Passes when the page answered 2xx on a SimpleFIN host and still offers a sign-in. */
export function assessSignInPage(page: PageSnapshot): SignInVerdict {
  if (page.status < 200 || page.status > 299) return { ok: false, reason: `answered HTTP ${page.status}` };
  if (!isSimpleFinHost(page.finalUrl)) return { ok: false, reason: `redirected off SimpleFIN to ${page.finalUrl}` };
  if (!hasSignInAffordance(page.html)) return { ok: false, reason: "the page no longer presents a sign-in form or link" };
  return { ok: true };
}

/** Fetches `url` and judges it; a fetch error's text is dropped, it may quote more than the URL. */
export async function checkSignInPage(url: string, fetchImpl: FetchLike = fetch): Promise<SignInVerdict> {
  try {
    const res = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    return assessSignInPage({ status: res.status, finalUrl: res.url || url, html: await res.text() });
  } catch {
    return { ok: false, reason: "could not be reached (network error)" };
  }
}

function isSimpleFinHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && SIMPLEFIN_HOST.test(parsed.hostname);
  } catch {
    return false;
  }
}
