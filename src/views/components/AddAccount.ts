// Add account on Import and Accounts (#1294): SimpleFIN first, manual add when the bank isn't there.

import { escapeHtml } from "../BaseView";
import { appLink } from "../ImportResultView";

export const SIMPLEFIN_CONNECT_URL = "/api/import?option=sync";
export const SIMPLEFIN_LINK_URL = "/api/live-connections?manage=accounts";
export const MANUAL_ADD_URL = "/api/accounts?from=import&add=manual";
// SimpleFIN Bridge's price as approved in #234 (Oct 2026); update it here if SimpleFIN changes it.
export const SIMPLEFIN_PRICE = "about $15/yr";

export interface AddAccountInput {
  /** Keeps the panel's id unique per page. */
  id: string;
  simpleFinConnected: boolean;
  /** On Accounts the dialog is on the page; elsewhere manual add links to it. */
  manualInPlace: boolean;
  /** The Import window: links to app pages open in the main window (#509). */
  standalone?: boolean;
  /** The SimpleFIN connect page, when the caller's differs (the Import window's keeps its flag). */
  connectUrl?: string;
  /** The page's main action (Accounts), else a secondary one beside the page's own primary (Import). */
  primary?: boolean;
}

function simpleFinChoice(input: AddAccountInput): string {
  if (input.simpleFinConnected) {
    return appLink(SIMPLEFIN_LINK_URL, "Link a SimpleFIN account", "add-account-simplefin", input.standalone === true, "btn btn-primary");
  }
  // Built from constants by the caller, like the hub's option links, so it needs no escaping.
  const url = input.connectUrl ?? SIMPLEFIN_CONNECT_URL;
  return `<a class="btn btn-primary" href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true"
             data-testid="add-account-simplefin">Connect with SimpleFIN</a>`;
}

function manualChoice(input: AddAccountInput): string {
  if (input.manualInPlace) {
    return `<button type="button" class="btn btn-secondary create-account-btn" data-testid="add-account-manual">Add manually</button>`;
  }
  return appLink(MANUAL_ADD_URL, "Add manually", "add-account-manual", input.standalone === true);
}

function lede(connected: boolean): string {
  const simpleFin = connected
    ? "Added a bank at SimpleFIN Bridge? Link its accounts and fi-fore syncs them for you."
    : `SimpleFIN Bridge links your bank so fi-fore syncs it for you. It costs ${SIMPLEFIN_PRICE}, paid by you.`;
  return `${simpleFin} Bank not there? Add the account manually and import its CSV.`;
}

export function renderAddAccount(input: AddAccountInput): string {
  const panelId = `add-account-panel-${escapeHtml(input.id)}`;
  const variant = input.primary ? "btn-primary" : "btn-secondary";
  return `
    <div class="add-account" data-controller="add-account" data-testid="add-account">
      <button type="button" class="btn ${variant}" data-action="toggle-add-account" aria-expanded="false"
              aria-controls="${panelId}" data-testid="add-account-toggle">Add account</button>
      <div class="add-account-panel" id="${panelId}" role="group" aria-label="Add an account" data-testid="add-account-panel" hidden>
        <p class="add-account-lede">${escapeHtml(lede(input.simpleFinConnected))}</p>
        <div class="add-account-choices">
          ${simpleFinChoice(input)}
          ${manualChoice(input)}
        </div>
      </div>
    </div>
  `;
}

export function getAddAccountStyles(): string {
  return `
    .add-account { position: relative; display: inline-block; }
    .add-account-panel {
      position: absolute;
      right: 0;
      top: calc(100% + var(--space-2));
      z-index: 20;
      width: min(24rem, calc(100vw - 2 * var(--space-4)));
      padding: var(--space-4);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--card-radius);
      box-shadow: var(--box-shadow);
      text-align: left;
    }
    .add-account-lede { margin: 0 0 var(--space-3); color: var(--text-muted); font-size: var(--text-sm); }
    .add-account-choices { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  `;
}
