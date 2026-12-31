import { escapeHtml, wrapWithNavigation } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { OUTBOUND_DESTINATIONS, OutboundDestination } from "../config/outboundDestinations";

export interface WhatLeavesViewData {
  desktop: boolean;
  simpleFinConnected: boolean;
  updateCheckEnabled?: boolean;
  inSample?: boolean;
}

function applies(destination: OutboundDestination, data: WhatLeavesViewData): boolean {
  return destination.condition === "desktop" ? data.desktop : data.simpleFinConnected;
}

export const UPDATE_CHECK_SWITCH_URL = "/api/what-leaves/update-check";

export function renderUpdateCheckState(enabled: boolean): string {
  const state = enabled
    ? "On: fi-fore asks fi-fore.com for the newest version ten seconds after it starts."
    : "Off: fi-fore contacts no host on its own. Check the downloads page for new versions.";
  return `<p class="update-check-state" role="status" data-testid="update-check-state">${escapeHtml(state)} A change takes effect the next time fi-fore starts.</p>`;
}

function renderUpdateCheckSwitch(enabled: boolean): string {
  return `
      <div class="update-check-switch" data-testid="update-check-switch">
        <label>
          <input type="checkbox" name="enabled" value="true" ${enabled ? "checked" : ""}
            hx-post="${UPDATE_CHECK_SWITCH_URL}" hx-trigger="change" hx-target="next .update-check-state" hx-swap="outerHTML">
          Check for updates when fi-fore starts (this app, on this computer)
        </label>
        ${renderUpdateCheckState(enabled)}
      </div>`;
}

function renderDestination(d: OutboundDestination, data: WhatLeavesViewData): string {
  const updateSwitch = d.id === "update-check" && !data.inSample ? renderUpdateCheckSwitch(data.updateCheckEnabled !== false) : "";
  return `
    <section class="destination" data-testid="destination-${escapeHtml(d.id)}">
      <h2>${escapeHtml(d.name)} <span class="destination-host">${escapeHtml([d.host, ...(d.otherHosts ?? [])].join(", "))}</span></h2>
      <dl>
        <dt>What is sent</dt><dd>${escapeHtml(d.sends)}</dd>
        <dt>When</dt><dd>${escapeHtml(d.when)}</dd>
      </dl>${updateSwitch}
    </section>`;
}

const TAKE_OUT = [
  { id: "backup", name: "Backup", what: "The whole database as one file, saved where you choose (Setup › Backup & Restore)." },
  { id: "export", name: "Excel export", what: "Your plan, months, transactions and readings in one workbook, saved where you choose. Accounts are named by type, never by their name." },
  {
    id: "ratio-image",
    name: "Ratio image",
    what: "Ratio › Save as image: one month's Needs, Wants and Savings shares against the 50/30/20 standard, with the fi-fore name and fi-fore.com; no amounts, names or accounts. Made on this machine, saved or copied by you; fi-fore never learns where it goes.",
  },
];

function renderTakeOut(): string {
  const rows = TAKE_OUT.map((item) => `<dt>${escapeHtml(item.name)}</dt><dd data-testid="take-out-${item.id}">${escapeHtml(item.what)}</dd>`).join("");
  return `
      <div class="card" data-testid="take-out">
        <h2>What you take out</h2>
        <p class="what-leaves-note">Files you make yourself. They leave only when you send them somewhere.</p>
        <dl class="take-out">${rows}</dl>
      </div>`;
}

export function renderWhatLeavesView(data: WhatLeavesViewData): string {
  const listed = OUTBOUND_DESTINATIONS.filter((d) => applies(d, data));
  const destinations = listed.length
    ? listed.map((d) => renderDestination(d, data)).join("")
    : `<p class="what-leaves-none" data-testid="destinations-none">Nothing. fi-fore contacts no other host from here.</p>`;
  const bankSites = data.desktop
    ? `<p class="what-leaves-note" data-testid="bank-sites-note">Download from your bank's site opens your bank's own website inside the app. What you type there goes to your bank; fi-fore keeps only the CSV you download.</p>`
    : "";
  const content = `
    <style>
      .what-leaves { max-width: 47.5rem; }
      .what-leaves h2 { margin: 0 0 var(--space-2); font-size: var(--text-lg); }
      .what-leaves p { margin: 0; }
      .destination { border-top: 1px solid var(--border); padding-top: var(--space-3); margin-top: var(--space-3); }
      .destination:first-of-type { border-top: 0; padding-top: 0; margin-top: 0; }
      .destination-host { color: var(--text-muted); font-weight: normal; font-size: var(--text-sm); }
      .take-out { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-1) var(--space-3); margin: var(--space-2) 0 0; }
      .take-out dt { font-weight: 600; }
      .take-out dd { margin: 0; }
      .destination dl { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-1) var(--space-3); margin: 0; }
      .destination dt { color: var(--text-muted); }
      .destination dd { margin: 0; }
      .update-check-switch { margin-top: var(--space-2); }
      .update-check-switch label { display: flex; gap: var(--space-2); align-items: center; font-weight: 600; }
      .update-check-state { color: var(--text-muted); margin-top: var(--space-1); }
      .what-leaves-note { color: var(--text-muted); }
      @media (max-width: 47.99rem) { .destination dl, .take-out { grid-template-columns: 1fr; } .destination dd, .take-out dd { margin-bottom: var(--space-2); } }
    </style>
    ${renderPurposeLine("what-leaves")}
    <div class="what-leaves" data-testid="what-leaves">
      <div class="card" data-testid="privacy-tier">
        <h2>Who can read your money: Can't read it</h2>
        <p>Your household data stays on hardware you own. There is no copy at fi-fore, so nobody there can read it.</p>
      </div>
      <div class="card">
        <h2>Everywhere this app connects</h2>
        ${destinations}
      </div>
      ${bankSites}
      ${renderTakeOut()}
      <p class="what-leaves-note">No usage telemetry and no AI service: fi-fore sends neither, so neither is listed. Links you open go to your own browser.</p>
    </div>`;
  return wrapWithNavigation("What leaves this machine", content, "setup");
}
