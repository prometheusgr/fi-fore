// One list, read by the What leaves this machine page and checked against the code by test/outboundDestinations.test.js.

export type DestinationCondition = "desktop" | "simplefin-connected";

export interface OutboundDestination {
  id: string;
  name: string;
  host: string;
  otherHosts?: readonly string[];
  wildcard?: boolean;
  sends: string;
  when: string;
  condition: DestinationCondition;
}

export const SIMPLEFIN_DOMAIN = "simplefin.org";
export const UPDATE_FEED_HOST = "fi-fore.com";
export const UPDATE_FEED_REDIRECT_HOST = "prometheusgr.github.io";
export const UPDATE_DOWNLOAD_HOST = "github.com";
export const UPDATE_DOWNLOAD_CDN_HOST = "release-assets.githubusercontent.com";

export const OUTBOUND_DESTINATIONS: readonly OutboundDestination[] = [
  {
    id: "update-check",
    name: "Update check",
    host: UPDATE_FEED_HOST,
    otherHosts: [UPDATE_FEED_REDIRECT_HOST],
    sends: "A request for the release file of your operating system (latest.yml on Windows), which tells the host your OS family, your system language, and your IP address, which every request shows. No install ID, no account, no household data. The release page's older address, prometheusgr.github.io, answers with a redirect to fi-fore.com, so a firewall log shows both.",
    when: "Ten seconds after the installed desktop app starts.",
    condition: "desktop",
  },
  {
    id: "update-download",
    name: "Update download",
    host: UPDATE_DOWNLOAD_HOST,
    otherHosts: [UPDATE_DOWNLOAD_CDN_HOST],
    sends:
      "A request for the installer file, answered by a redirect from github.com to release-assets.githubusercontent.com. Both see your IP address. GitHub hosts the files and counts downloads; fi-fore does not read that count. No install ID, no household data.",
    when: "Only when you click Download on an available update.",
    condition: "desktop",
  },
  {
    id: "simplefin",
    name: "SimpleFIN Bridge",
    host: SIMPLEFIN_DOMAIN,
    wildcard: true,
    sends:
      "Your SimpleFIN access token. SimpleFIN answers with your linked accounts' balances and transactions. Your bank login never reaches fi-fore.",
    when: "When you connect a bank, and on each sync.",
    condition: "simplefin-connected",
  },
];

/** True for a listed host, or a subdomain of one whose entry is wildcard (SimpleFIN's bridge and claim hosts vary) */
export function isListedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return OUTBOUND_DESTINATIONS.some((d) =>
    [d.host, ...(d.otherHosts ?? [])].some((h) => host === h || (d.wildcard === true && host.endsWith(`.${h}`))),
  );
}
