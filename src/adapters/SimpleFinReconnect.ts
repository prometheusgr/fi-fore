import { isSimpleFinUrl } from "./SimpleFinClient";

export const SIMPLEFIN_BRIDGE_URL = "https://bridge.simplefin.org/";

export interface ReconnectTargets {
  sfin_url?: string | null;
  org_url?: string | null;
}

/** SimpleFIN's own page for a login: only its hosts, so a response can't aim the link elsewhere. */
export function safeSimpleFinUrl(value: string | null | undefined): string | null {
  const url = parse(value);
  return url && isSimpleFinUrl(url) ? url.toString() : null;
}

/** The bank's site is third-party data: https only, never credentials in the URL. */
export function safeOrgUrl(value: string | null | undefined): string | null {
  const url = parse(value);
  return url && url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
}

/** Where Reconnect goes: the login's SimpleFIN page, else the bank's, else Bridge's root. */
export function resolveReconnectUrl(targets: ReconnectTargets): string {
  return safeSimpleFinUrl(targets.sfin_url) ?? safeOrgUrl(targets.org_url) ?? SIMPLEFIN_BRIDGE_URL;
}

function parse(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}
