// How fi-fore works, on one page (#2298): the start page of first run, and the same page again from Setup and About.

import { wrapWithNavigation, escapeHtml } from "./BaseView";
import { bucketColor } from "./components/BucketColor";
import { SIMPLEFIN_CONNECT_URL, SIMPLEFIN_LINK_URL, SIMPLEFIN_PRICE } from "./components/AddAccount";
import { aheadArt, bankArt, checkInArt, householdArt, planArt, repeatArt, stepArrow } from "./components/ProcessArt";
import { renderPurposeLine } from "./components/PurposeLine";
import { TAGLINE } from "../models/Brand";

export const HOW_IT_WORKS_URL = "/api/how-it-works";
export const HOW_IT_WORKS_TITLE = "How fi-fore works";
export const FIRST_RUN_CONNECT_URL = "/first-run/connect";

const DESKTOP_PROMISE = "On this computer only. No fi-fore account, no tracking.";
const SERVER_PROMISE = "Only on your household's own server. No tracking.";
const WHAT_LEAVES_URL = "/api/what-leaves";

export interface StartPageData {
  hasAccounts: boolean;
  onServer: boolean;
}

export interface HowItWorksPageData extends StartPageData {
  onboarded: boolean;
  inSample: boolean;
  simpleFinConnected: boolean;
  /** Shown once at launch after the update that added it (#2299). */
  isNew?: boolean;
}

type OwnDataInput = Omit<HowItWorksPageData, "inSample" | "isNew">;

// The 50/30/20 standard itself (PRODUCT.md), not the household's own targets, which Budget Rules can change.
const STANDARD_SPLIT = [
  { name: "Needs", share: 50, means: "What you need to live: rent, food, utilities." },
  { name: "Wants", share: 30, means: "What you choose: streaming, coffee, vacations." },
  { name: "Savings", share: 20, means: "The future: retirement, an emergency fund." },
];

const STEPS = [
  { art: bankArt, name: "Charges come in", does: "From your bank, without retyping." },
  { art: planArt, name: "Make a plan", does: "Pick a charge that repeats, such as rent, and say how often." },
  { art: checkInArt, name: "Check in", does: "Match each charge to the plan. See what wasn't planned." },
  { art: aheadArt, name: "See ahead", does: "Your needs, wants and savings, this month and the next ones." },
];

const FIRST_WEEK = [
  { when: "Today", what: "Bring in charges and see how they split." },
  { when: "Next", what: "Pick a charge that repeats, such as rent, and choose Create plan item." },
  { when: "In a week", what: "Do your first check-in." },
];

function styles(): string {
  return `
    <style>
      .how { container-type: inline-size; max-width: 1000px; margin: 0 auto; padding-bottom: var(--space-6); }
      .how-lead { padding-top: var(--space-5); }
      .how > :first-child { margin-top: 0; }
      .how-new { display: flex; align-items: center; gap: var(--space-6); }
      .how-new > div { flex: 1 1 0; }
      .how-new .btn { flex: none; }
      .how h1 { margin: 0 0 var(--space-3); font-size: 2.5rem; line-height: 1.2; text-wrap: balance; }
      .how h2 { margin: 0; font-size: 1.625rem; line-height: 1.25; text-wrap: balance; }
      .how h3 { margin: 0; font-size: var(--text-lg); line-height: 1.3; }
      .how p { margin: 0; text-wrap: pretty; }
      .how-lede { font-size: var(--text-lg); color: var(--text-muted); }
      .how-section { display: grid; gap: var(--space-4); margin-top: calc(var(--space-6) + var(--space-3)); }
      .how-intro { color: var(--text-muted); }
      .how-card { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; padding: var(--space-5); background: var(--surface); border-radius: var(--card-radius); box-shadow: var(--card-shadow); }
      .how-card .btn { align-self: flex-start; }
      .how-card .btn-row { margin-top: auto; }
      .how-card ul { margin: 0; padding-left: 20px; }
      .how-grid-2, .how-grid-3 { display: grid; gap: var(--space-4); }
      .how-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .how-grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .how-muted { color: var(--text-muted); }
      .how-explore { display: flex; align-items: center; gap: var(--space-6); margin-top: var(--space-6); padding: var(--space-5); background: var(--accent-tint); border: 1px solid var(--accent-border); border-radius: var(--card-radius); }
      .how-explore-words { flex: 1 1 0; display: grid; gap: var(--space-2); }
      .how-explore form { flex: none; margin: 0; }
      .how-art { flex: none; max-width: 100%; }
      .how-steps { display: flex; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
      .how-step { display: flex; flex: 1 1 0; align-items: center; gap: var(--space-2); min-width: 0; }
      /* 40px is the arrow and its gap, so all four cards come out the same width. */
      .how-step:not(:last-child) { flex-basis: 40px; }
      .how-step .how-card { flex: 1 1 0; align-self: stretch; padding: var(--space-4); }
      .how-step-words { display: grid; gap: var(--space-1); }
      .how-arrow { flex: none; }
      .how-repeat { display: flex; align-items: center; justify-content: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); background: var(--surface); border: 2px dashed var(--accent-border); border-radius: var(--card-radius); }
      .how-repeat-icon { flex: none; }
      .how-split { display: flex; gap: 2px; height: 44px; border-radius: 6px; overflow: hidden; }
      .how-split span { display: flex; align-items: center; justify-content: center; color: var(--text-on-color); font-weight: 700; }
      .how-ways-out { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3) var(--space-5); margin-top: var(--space-6); padding-top: var(--space-4); border-top: 1px solid var(--border); }
      .how-ways-out form { margin: 0; }
      .how-text-button { padding: 0; background: none; border: 0; font: inherit; color: var(--link-color); text-decoration: underline; cursor: pointer; }
      .how-find-again { margin-top: var(--space-4); }
      .page-body:has([data-no-accounts]) > .nav-account-summary { display: none; }
      .page-body:has([data-no-accounts]) > .page-content { padding-left: 0; }
      @container (max-width: 860px) {
        .how-grid-3 { grid-template-columns: minmax(0, 1fr); }
        .how-steps, .how-step { flex-direction: column; align-items: stretch; }
        .how-step, .how-step:not(:last-child) { flex: none; }
        .how-step .how-card { flex: none; flex-direction: row; align-items: center; }
        .how-arrow { align-self: center; transform: rotate(90deg); }
      }
      @container (max-width: 640px) {
        .how-section h2, .how-explore h2 { font-size: 1.375rem; }
        .how-lead h1 { font-size: 1.875rem; }
        .how-grid-2 { grid-template-columns: minmax(0, 1fr); }
        .how-new { flex-direction: column; align-items: stretch; gap: var(--space-4); }
        .how-new .btn, .how-ways-out .btn { width: 100%; justify-content: center; box-sizing: border-box; }
        .how-explore { flex-direction: column; align-items: flex-start; gap: var(--space-4); }
        .how-explore form, .how-explore .btn, .how-card .btn { width: 100%; }
        .how-explore .btn, .how-card .btn { justify-content: center; box-sizing: border-box; }
      }
    </style>`;
}

function renderExplore(firstTime: boolean, primary = true): string {
  const words = firstTime
    ? {
        heading: "Explore first, with a made-up household",
        why: "See what you get before you link a bank or pay for anything. The sample has accounts, a plan and a week of charges to check in. Click anything: it is kept apart from your own data, and you can leave whenever you like.",
      }
    : {
        heading: "Practice on a made-up household",
        why: "See parts of fi-fore you haven't used yet, with a full plan and a week of charges to check in. Click anything: it is kept apart from your own data, which stays as it is.",
      };
  return `
      <section class="how-explore" data-testid="first-run-sample">
        ${householdArt()}
        <div class="how-explore-words"><h2>${words.heading}</h2><p>${words.why}</p></div>
        <form action="/api/sample/open" method="POST">
          <button type="submit" class="btn ${primary ? "btn-primary" : "btn-secondary"}">Explore the sample</button>
        </form>
      </section>`;
}

function renderSteps(): string {
  const steps = STEPS.map(
    (step, index) => `<li class="how-step">
            <div class="how-card">${step.art()}<div class="how-step-words"><h3>${index + 1}. ${step.name}</h3><p class="how-muted">${step.does}</p></div></div>
            ${index < STEPS.length - 1 ? stepArrow() : ""}
          </li>`,
  ).join("");
  return `
      <section class="how-section">
        <h2>How it works</h2>
        <ol class="how-steps" data-testid="how-steps">${steps}</ol>
        <div class="how-repeat" data-testid="how-repeat">${repeatArt()}<p><strong>New charges come in each week, and you check in again.</strong> That keeps the plan true.</p></div>
      </section>`;
}

function renderSplit(): string {
  const bar = STANDARD_SPLIT.map(
    (part) => `<span style="width: ${part.share}%; background: ${bucketColor(part.name)}">${part.share}%</span>`,
  ).join("");
  const parts = STANDARD_SPLIT.map(
    (part) => `<div data-testid="how-bucket-${part.name.toLowerCase()}"><h3 style="color: ${bucketColor(part.name)}">${part.name}, ${part.share}%</h3><p class="how-muted">${part.means}</p></div>`,
  ).join("");
  return `
      <section class="how-section" data-testid="how-ratio">
        <h2>What 50/30/20 means</h2>
        <p class="how-intro">The standard fi-fore holds your plan and your charges against. Each part is a share of your income, so it works at any income.</p>
        <div class="how-card"><div class="how-split" aria-hidden="true">${bar}</div><div class="how-grid-3">${parts}</div></div>
      </section>`;
}

function renderGoodToKnow(): string {
  return `
      <section class="how-section">
        <h2>Good to know</h2>
        <div class="how-grid-3">
          <div class="how-card" data-testid="how-words">
            <h3>Three words to know</h3>
            <p><strong>Plan item:</strong> one thing you expect, such as rent on the 1st.</p>
            <p><strong>Check-in:</strong> matching new charges to plan items.</p>
            <p><strong>Not planned:</strong> a charge with no plan item.</p>
          </div>
          <div class="how-card" data-testid="how-who-can-read">
            <h3>Who can read your data</h3>
            <p>Your household data stays on hardware you own. There is no copy at fi-fore, so nobody there can read it. SimpleFIN sees your charges if you choose to use it; a CSV involves no one else.</p>
            <p><a href="${WHAT_LEAVES_URL}" data-testid="first-run-what-leaves">What leaves this machine ›</a></p>
          </div>
          <div class="how-card" data-testid="how-does-not">
            <h3>What fi-fore doesn't do</h3>
            <ul><li>Move money or pay bills</li><li>Ask for your bank password</li><li>Tell you what to buy or invest in</li></ul>
          </div>
        </div>
      </section>`;
}

function renderSimpleFinCard({ onboarded, simpleFinConnected }: OwnDataInput): string {
  // First run's own step ends first run; Manage accounts wouldn't.
  if (simpleFinConnected && !onboarded) {
    return `<div class="how-card">
            <h3>Finish linking your banks</h3>
            <p class="how-muted">SimpleFIN is connected. Choose which of its accounts to bring in, and see how your charges split.</p>
            <a class="btn btn-secondary btn-row" href="${FIRST_RUN_CONNECT_URL}" data-testid="first-run-connect-link">Choose accounts</a>
          </div>`;
  }
  if (simpleFinConnected) {
    return `<div class="how-card">
            <h3>Add it to SimpleFIN</h3>
            <p class="how-muted">Your household is already connected. Add the bank at SimpleFIN Bridge, then choose which of its accounts to bring in here.</p>
            <a class="btn btn-secondary btn-row" href="${SIMPLEFIN_LINK_URL}" data-testid="how-connect-link">Link a SimpleFIN account</a>
          </div>`;
  }
  const link = onboarded ? { url: SIMPLEFIN_CONNECT_URL, id: "how-connect-link" } : { url: FIRST_RUN_CONNECT_URL, id: "first-run-connect-link" };
  return `<div class="how-card">
            <h3>Link your banks with SimpleFIN</h3>
            <p class="how-muted">SimpleFIN Bridge is a separate service that covers most US banks. New charges then arrive on their own. It costs ${SIMPLEFIN_PRICE}, paid to them, and your bank login never reaches fi-fore.</p>
            <p><strong>Have ready:</strong> a SimpleFIN Bridge account with your banks linked, and the setup token it gives you.</p>
            <a class="btn btn-secondary btn-row" href="${link.url}" data-testid="${link.id}">Link with SimpleFIN</a>
          </div>`;
}

function renderCsvCard(onboarded: boolean): string {
  const link = onboarded ? { url: "/api/import", id: "how-csv-link" } : { url: "/first-run/csv", id: "first-run-csv-link" };
  return `<div class="how-card">
            <h3>Bank not on SimpleFIN? Use a CSV</h3>
            <p class="how-muted">Download a CSV file of your charges from your bank's website and drop it in here. It's free, and charges you already have are skipped. Mix it with SimpleFIN if only some of your banks are covered.</p>
            <p><strong>Have ready:</strong> a file of charges from your bank's website.</p>
            <a class="btn btn-secondary btn-row" href="${link.url}" data-testid="${link.id}">Import a CSV</a>
          </div>`;
}

// Skip for now ends first run with no accounts, so the words follow the accounts and only the links follow first run.
function renderOwnData(input: OwnDataInput): string {
  return `
      <section class="how-section" data-testid="how-own-data">
        <h2>${input.hasAccounts ? "Add another bank" : "Ready to use your own data?"}</h2>
        <p class="how-intro" data-testid="first-run-promise">${input.onServer ? SERVER_PROMISE : DESKTOP_PROMISE}</p>
        <div class="how-grid-2">
          ${renderSimpleFinCard(input)}
          ${renderCsvCard(input.onboarded)}
        </div>
      </section>`;
}

function renderFirstWeek(): string {
  const days = FIRST_WEEK.map((step) => `<div><h3>${step.when}</h3><p class="how-muted">${step.what}</p></div>`).join("");
  return `
      <section class="how-section" data-testid="how-first-week">
        <h2>Your first week</h2>
        <div class="how-card"><div class="how-grid-3">${days}</div></div>
      </section>`;
}

function renderWaysOut(): string {
  return `
      <div class="how-ways-out">
        <a href="/api/forecasts/import?from=first-run" data-testid="first-run-plan-import-link">Keep your plan in a spreadsheet? Import it</a>
        <form action="/first-run/skip" method="POST"><button type="submit" class="how-text-button" data-testid="first-run-skip">Skip for now</button></form>
      </div>
      <p class="how-find-again how-muted" data-testid="how-find-again">Find this page again: <strong>${HOW_IT_WORKS_TITLE}</strong>, in Setup and About.</p>`;
}

const GO_HOME = `<a class="btn btn-primary" href="/home">Go to Home</a>`;

function renderNewHeader(): string {
  return `
      <div class="how-lead how-new" data-testid="how-new">
        <div>
          <h1 data-testid="page-name" data-crumb-label="${HOW_IT_WORKS_TITLE}">${HOW_IT_WORKS_TITLE}, on one page</h1>
          <p class="how-lede">New in this version. Your data and settings are as you left them. This opens once; after that it's in Setup and About.</p>
        </div>
        ${GO_HOME}
      </div>`;
}

/** What a new household sees first: why to explore, how it works, then the ways in with its own data. */
export function renderStartPage({ hasAccounts, onServer }: StartPageData): string {
  const content = `
    ${styles()}
    <div class="how" data-testid="start-page"${hasAccounts ? "" : " data-no-accounts"}>
      <div class="how-lead">
        <h1 data-testid="page-name" data-crumb-label="Start">${escapeHtml(TAGLINE)}</h1>
        <p class="how-lede" data-testid="start-lede">fi-fore brings in what your bank says happened and checks it against what you planned.</p>
      </div>
      ${renderExplore(true)}
      ${renderSteps()}
      ${renderSplit()}
      ${renderGoodToKnow()}
      ${renderOwnData({ hasAccounts: false, onServer, onboarded: false, simpleFinConnected: false })}
      ${renderFirstWeek()}
      ${renderWaysOut()}
    </div>`;
  return wrapWithNavigation("", content);
}

/** The same explanation from Setup and About, at any time; it reads nothing and changes nothing. */
export function renderHowItWorksPage({ inSample, isNew = false, ...household }: HowItWorksPageData): string {
  const content = `
    ${styles()}
    ${isNew ? "" : renderPurposeLine("how-it-works")}
    <div class="how" data-testid="how-it-works">
      ${isNew ? renderNewHeader() : ""}
      ${inSample ? "" : renderExplore(!household.hasAccounts, !isNew)}
      ${renderSteps()}
      ${renderSplit()}
      ${renderGoodToKnow()}
      ${inSample ? "" : renderOwnData(household)}
      ${isNew ? `<div class="how-ways-out">${GO_HOME}</div>` : ""}
    </div>`;
  return wrapWithNavigation(isNew ? "" : HOW_IT_WORKS_TITLE, content, "setup");
}
