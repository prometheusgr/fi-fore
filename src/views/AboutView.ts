import { escapeHtml, wrapWithNavigation } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { REQUEST_ADDRESS, REQUEST_LINK_LABEL } from "../models/RequestContact";
import { BRAND_VALUES, BrandValue, COPYRIGHT, DESCRIPTOR, TAGLINE } from "../models/Brand";
import { buildRequestMailto } from "../utils/requestMailto";

export interface AboutViewData {
  version: string;
  system?: string;
}

function renderValueRow(v: BrandValue): string {
  const proof = v.proof
    ? `<a href="${escapeHtml(v.proof.href)}" data-testid="about-value-proof">${escapeHtml(v.proof.label)}</a>`
    : `<span class="about-note" data-testid="about-value-open">Open: no screen proves this yet</span>`;
  return `<li data-testid="about-value"><strong>${escapeHtml(v.name)}</strong> <span>${escapeHtml(v.means)}</span> <span class="about-proof">${proof}</span></li>`;
}

export function renderAboutView({ version, system }: AboutViewData): string {
  const mailto = buildRequestMailto({ version, system });
  const content = `
    <style>
      .about { max-width: 47.5rem; }
      .about h2 { margin: 0 0 var(--space-2); font-size: var(--text-lg); }
      .about p { margin: 0 0 var(--space-2); }
      .about .about-values { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
      .about .about-proof { display: block; }
      .about .about-note { color: var(--text-muted); margin-bottom: 0; }
    </style>
    ${renderPurposeLine("about")}
    <div class="about" data-testid="about">
      <div class="card">
        <h2>fi-fore</h2>
        <p data-testid="about-tagline">${escapeHtml(TAGLINE)}</p>
        <p data-testid="brand-descriptor">${escapeHtml(DESCRIPTOR)}</p>
        <p data-testid="about-version">Version ${escapeHtml(version)}</p>
        <p class="about-note" data-testid="about-copyright">${escapeHtml(COPYRIGHT)}</p>
      </div>
      <div class="card" data-testid="about-how">
        <h2>New to fi-fore?</h2>
        <p><a href="/api/how-it-works" data-testid="about-how-it-works">How fi-fore works</a></p>
      </div>
      <div class="card" data-testid="about-values">
        <h2>What we will not trade</h2>
        <ul class="about-values">${BRAND_VALUES.map(renderValueRow).join("")}</ul>
      </div>
      <div class="card" id="about-license" data-testid="about-license">
        <h2>License and source</h2>
        <p>fi-fore is open source under AGPL-3.0.</p>
        <p class="about-note">The source link and the trademark policy for the name and mark are published when the repository opens.</p>
      </div>
      <div class="card" data-testid="about-privacy">
        <h2>Privacy</h2>
        <p><a href="/api/what-leaves" data-testid="about-what-leaves">What leaves this machine</a></p>
      </div>
      <div class="card" id="ask-us" data-testid="ask-us">
        <h2>Ask us</h2>
        <p><a href="${escapeHtml(mailto)}" data-testid="request-link">${REQUEST_LINK_LABEL}</a></p>
        <p data-testid="ask-why">fi-fore doesn't watch what you do. No visit counts, no usage reports, nothing about your household is sent to us. If something is missing or confusing, tell us. What you ask for helps decide what we work on next.</p>
        <p class="about-note" data-testid="ask-note">The link opens a mail to ${escapeHtml(REQUEST_ADDRESS)} in your mail client, with the app version${system ? " and your system" : ""} filled in and nothing from your household. You read and edit it before it goes. Cloudflare Email Routing carries it on its way.</p>
      </div>
    </div>`;
  return wrapWithNavigation("About", content, "setup");
}
