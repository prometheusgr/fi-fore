import { isListedHost } from "./outboundDestinations";

export type OutboundVerdict = { allowed: true } | { allowed: false; host: string };

// The app's own server; WHATWG URL keeps the brackets on an IPv6 hostname.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
// Chromium's own pages and in-memory content; their "host" is an extension or page id, never a server.
const LOCAL_SCHEMES = new Set(["data:", "blob:", "about:", "devtools:", "chrome:", "chrome-extension:"]);
const UNREADABLE_HOST = "an unreadable address";

/** The rule the desktop app runs by: a network request reaches loopback or a host What leaves this machine lists, nothing else. */
export function outboundVerdict(url: string): OutboundVerdict {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { allowed: false, host: UNREADABLE_HOST };
  }
  if (LOCAL_SCHEMES.has(parsed.protocol)) return { allowed: true };
  const host = parsed.hostname.toLowerCase();
  // file:///C:/… has no host; file://server/share does, and Windows opens it over SMB.
  if (!host) return { allowed: true };
  if (LOOPBACK_HOSTS.has(host) || isListedHost(host)) return { allowed: true };
  return { allowed: false, host };
}

export function blockedRequestMessage(host: string): string {
  return `Blocked a request to ${host}: not on What leaves this machine`;
}
