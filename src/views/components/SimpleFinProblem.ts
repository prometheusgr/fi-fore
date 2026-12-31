import { escapeHtml } from "../BaseView";
import { appLink } from "../ImportResultView";
import { SIMPLEFIN_BRIDGE_URL, resolveReconnectUrl, safeSimpleFinUrl } from "../../adapters/SimpleFinReconnect";
import { SIMPLEFIN_UNEXPECTED_ERROR, simpleFinProblemKind, type SimpleFinProblemKind } from "../../models/SimpleFinProblem";
import type { BankLiveConnectionListing } from "../../models/BankLiveConnection";

export const SIMPLEFIN_CONNECTION_URL = "/api/live-connections";
export const SIMPLEFIN_MANAGE_ACCOUNTS_URL = `${SIMPLEFIN_CONNECTION_URL}?manage=accounts`;
export const NEW_TOKEN_ANCHOR = "simplefin-new-token";

export interface SimpleFinProblemOptions {
  /** SimpleFIN accounts that came back from a sync without a link here. */
  unlinkedCount?: number;
  /** Inside the Import window, whose app links open in the main window. */
  standalone?: boolean;
  /** On the SimpleFIN connection page itself, where the token form is on the page. */
  onConnectionPage?: boolean;
  /** The account rows show below, each with its own sign-in or error, so the list keeps only what all accounts share. */
  rowsShown?: boolean;
}

type Link = Pick<BankLiveConnectionListing, "account_id" | "account_name" | "bank_name" | "external_connection_id" | "sync_status" | "last_error" | "sfin_url" | "org_url" | "account_closed_on">;

export function simpleFinExternalLink(url: string, label: string, testId: string): string {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(label)} (opens in a new tab)" data-testid="${testId}">${escapeHtml(label)}</a>`;
}

/** A link to an app page from inside SimpleFIN's panel; hx-params="none" keeps the panel's surface off the page's URL. */
export function simpleFinPageLink(url: string, label: string, testId: string, standalone: boolean): string {
  if (standalone) return appLink(url, label, testId, true, "");
  const href = escapeHtml(url);
  return `<a href="${href}" hx-get="${href}" hx-target="#main" hx-push-url="true" hx-params="none" data-testid="${testId}">${escapeHtml(label)}</a>`;
}

function notice(kind: SimpleFinProblemKind | "unlinked", sentence: string, links: string): string {
  return `<div class="alert alert-warning simplefin-problem" data-testid="simplefin-problem" data-problem="${kind}"><span>${sentence}</span>${links ? ` <span class="simplefin-problem-links">${links}</span>` : ""}</div>`;
}

function loginName(link: Link): string {
  return link.bank_name ?? link.account_name;
}

function reauthNotice(link: Link): string {
  const sentence = `SimpleFIN can't reach ${escapeHtml(loginName(link))}. Sign in again at SimpleFIN Bridge.`;
  return notice("reauth", sentence, simpleFinExternalLink(resolveReconnectUrl(link), "Reconnect at SimpleFIN Bridge", `simplefin-problem-reconnect-${link.account_id}`));
}

function pasteLink(options: SimpleFinProblemOptions): string {
  const label = "Paste it in SimpleFIN connection";
  if (options.onConnectionPage) return `<a href="#${NEW_TOKEN_ANCHOR}" data-testid="simplefin-paste-token">${label}</a>`;
  return simpleFinPageLink(`${SIMPLEFIN_CONNECTION_URL}#${NEW_TOKEN_ANCHOR}`, label, "simplefin-paste-token", options.standalone === true);
}

function accessNotice(options: SimpleFinProblemOptions): string {
  const links = `${simpleFinExternalLink(SIMPLEFIN_BRIDGE_URL, "Get a new setup token at SimpleFIN Bridge", "simplefin-new-token-link")}, then ${pasteLink(options)}`;
  return notice("access", "SimpleFIN no longer accepts fi-fore's access.", links);
}

function paymentNotice(): string {
  return notice("payment", "SimpleFIN Bridge says the subscription needs paying.", simpleFinExternalLink(SIMPLEFIN_BRIDGE_URL, "Open SimpleFIN Bridge", "simplefin-open-bridge"));
}

function accountNotice(link: Link): string {
  const who = link.bank_name ? `${escapeHtml(link.bank_name)} · ${escapeHtml(link.account_name)}` : escapeHtml(link.account_name);
  const sentence = `SimpleFIN on ${who}: <q>${escapeHtml(link.last_error ?? "")}</q>`;
  const url = safeSimpleFinUrl(link.sfin_url) ?? SIMPLEFIN_BRIDGE_URL;
  return notice("account", sentence, simpleFinExternalLink(url, "Open at SimpleFIN Bridge", `simplefin-open-login-${link.account_id}`));
}

function unlinkedNotice(count: number, standalone: boolean): string {
  const sentence = count === 1 ? "1 SimpleFIN account isn't linked to an account here." : `${count} SimpleFIN accounts aren't linked to an account here.`;
  return notice("unlinked", sentence, simpleFinPageLink(SIMPLEFIN_MANAGE_ACCOUNTS_URL, "Link them", "simplefin-link-unlinked", standalone));
}

function retryNotice(message: string): string {
  const sentence = message === SIMPLEFIN_UNEXPECTED_ERROR ? "SimpleFIN sync failed. Try again later." : `SimpleFIN sync failed: <q>${escapeHtml(message)}</q>`;
  return notice("retry", sentence, "");
}

/** An error SimpleFIN reported for one account, for its row; what every account shares stays in the list above. */
export function renderAccountProblem(link: Link): string {
  return simpleFinProblemKind(link) === "account" ? accountNotice(link) : "";
}

function loginNotices(open: Link[]): string[] {
  const logins = new Set<string>();
  const notices: string[] = [];
  for (const link of open.filter((l) => simpleFinProblemKind(l) === "reauth")) {
    const login = link.external_connection_id ?? `account-${link.account_id}`;
    if (!logins.has(login)) notices.push(reauthNotice(link));
    logins.add(login);
  }
  return notices;
}

/** Every problem SimpleFIN reported, once each: the token's, the subscription's and a failed sync for all, a sign-in per login, an error per account. */
export function renderSimpleFinProblems(links: Link[], options: SimpleFinProblemOptions): string {
  const open = links.filter((link) => !link.account_closed_on);
  const kinds = new Set(open.map(simpleFinProblemKind));
  const notices: string[] = [];
  if (kinds.has("access")) notices.push(accessNotice(options));
  if (kinds.has("payment")) notices.push(paymentNotice());
  const retries = new Set(open.filter((l) => simpleFinProblemKind(l) === "retry").map((l) => l.last_error ?? ""));
  notices.push(...[...retries].map(retryNotice));
  if (!options.rowsShown) {
    notices.push(...loginNotices(open));
    notices.push(...open.filter((l) => simpleFinProblemKind(l) === "account").map(accountNotice));
  }
  if ((options.unlinkedCount ?? 0) > 0) notices.push(unlinkedNotice(options.unlinkedCount ?? 0, options.standalone === true));
  return notices.length > 0 ? `<div class="simplefin-problems" data-testid="simplefin-problems">${notices.join("")}</div>` : "";
}

export function getSimpleFinProblemStyles(): string {
  return `
      .simplefin-problems { display: flex; flex-direction: column; gap: var(--space-2); margin: var(--space-3) 0; }
      .simplefin-problem { margin: 0; }
      .simplefin-problem-links a { color: inherit; font-weight: 600; }`;
}
