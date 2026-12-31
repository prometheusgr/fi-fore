import { wrapWithNavigation, escapeHtml } from "./BaseView";
import { renderPurposeLine } from "./components/PurposeLine";
import { SETUP_GROUPS } from "./NavigationView";
import { renderHouseholdTimeZone, type HouseholdTimeZoneData } from "./components/HouseholdTimeZone";

export interface SetupHubViewData {
  inSample: boolean;
  timeZone?: HouseholdTimeZoneData;
}

function sampleAction(action: string, label: string, testId: string): string {
  return `<form method="post" action="/api/sample/${action}" class="sample-action">
    <button type="submit" class="btn btn-secondary" data-testid="${testId}">${label}</button>
  </form>`;
}

function renderSampleGroup(inSample: boolean): string {
  const body = inSample
    ? `<p class="setup-description">You are looking at the sample household. Your own data is unchanged.</p>
       <div class="sample-actions">
         ${sampleAction("close", "Back to my data", "sample-close")}
         ${sampleAction("reset", "Reset sample", "sample-reset")}
       </div>`
    : `<p class="setup-description">A made-up household with three months of transactions, a plan and a check-in. It lives in its own file, apart from your data.</p>
       <div class="sample-actions">${sampleAction("open", "Open sample household", "sample-open")}</div>`;
  return `
      <section class="setup-group" data-testid="setup-group-sample">
        <h2>Sample household</h2>
        ${body}
      </section>`;
}

export function renderSetupHubView({ inSample, timeZone }: SetupHubViewData = { inSample: false }): string {
  const groups = SETUP_GROUPS.map(
    (group) => `
      <section class="setup-group" data-testid="setup-group-${escapeHtml(group.label.toLowerCase())}">
        <h2>${escapeHtml(group.label)}</h2>
        <ul class="setup-list">
          ${group.items
            .map((item) => {
              const url = escapeHtml(item.url);
              return `<li>
                <a href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" data-testid="setup-link-${escapeHtml(item.id)}">${escapeHtml(item.label)}</a>
                <span class="setup-description">${escapeHtml(item.description ?? "")}</span>
              </li>`;
            })
            .join("")}
        </ul>
      </section>`,
  ).join("") + (timeZone ? renderHouseholdTimeZone(timeZone) : "") + renderSampleGroup(inSample);

  const content = `
    <style>
      .setup-hub { display: grid; gap: 20px; }
      .setup-group {
        background: var(--surface);
        border-radius: var(--card-radius);
        box-shadow: var(--card-shadow);
        padding: var(--card-padding);
      }
      .setup-group h2 { margin: 0 0 12px; font-size: 1.1em; }
      .setup-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
      .setup-list a { color: var(--accent); font-weight: 600; text-decoration: none; }
      .setup-list a:hover { text-decoration: underline; }
      .setup-description { display: block; color: var(--text-muted); font-size: 0.9em; }
      .setup-group > .setup-description { margin: 0 0 12px; }
      .setup-group .form-group { margin-bottom: 12px; }
      .sample-actions { display: flex; flex-wrap: wrap; gap: 8px; }
      .sample-action { margin: 0; }
    </style>
    ${renderPurposeLine("setup")}
    <div class="setup-hub" data-testid="setup-hub">${groups}</div>
  `;

  return wrapWithNavigation("Setup", content, "setup");
}
