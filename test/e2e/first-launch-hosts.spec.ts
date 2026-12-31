import type { BrowserContext } from "@playwright/test";
import { test, expect } from "./fixtures";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled config, the same list What leaves this machine renders
const { OUTBOUND_DESTINATIONS, isListedHost } = require("../../dist/config/outboundDestinations");

// #1998: a first launch contacts only hosts What leaves this machine lists. Browser side only: the server's own calls (update check) run in the desktop shell.

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LOCAL_SCHEMES = new Set(["data:", "blob:", "about:"]);

async function recordOutboundHosts(context: BrowserContext): Promise<Set<string>> {
  const hosts = new Set<string>();
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (LOCAL_SCHEMES.has(url.protocol) || LOOPBACK_HOSTS.has(url.hostname)) return route.continue();
    hosts.add(url.hostname.toLowerCase());
    return route.abort();
  });
  return hosts;
}

function undeclared(hosts: Set<string>): string[] {
  return [...hosts].filter((host) => !isListedHost(host));
}

test("first launch contacts only hosts What leaves this machine lists", async ({ page, context }) => {
  const hosts = await recordOutboundHosts(context);
  const seen: string[] = [];
  page.on("requestfinished", (request) => seen.push(request.url()));

  await page.goto("/days");
  await expect(page).toHaveURL(/\/first-run/);
  await page.waitForLoadState("networkidle");
  await page.goto("/api/what-leaves");
  await page.waitForLoadState("networkidle");

  expect(OUTBOUND_DESTINATIONS.length).toBeGreaterThan(0);
  expect(seen.length, "the guard saw the app's own requests").toBeGreaterThan(0);
  expect(undeclared(hosts), "hosts contacted but not on What leaves this machine").toEqual([]);
});

test("the guard flags a host What leaves this machine does not list", async ({ page, context }) => {
  const hosts = await recordOutboundHosts(context);
  await page.goto("/first-run");
  await page.evaluate(() => fetch("https://tracker.example.com/ping").catch(() => undefined));

  expect(undeclared(hosts)).toEqual(["tracker.example.com"]);
});
