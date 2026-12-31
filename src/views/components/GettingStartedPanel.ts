/** GettingStartedPanel - Guides first-time users through initial setup */

import { escapeHtml } from "../BaseView";

export interface SetupProgress {
  /** Newest month with charges, YYYY-MM; null before the first import. */
  newestMonth: string | null;
  hasForecast: boolean;
}

interface Step {
  id: string;
  label: string;
  description: string;
  url: string;
  /** A controller action; the link's href still works without it. */
  action?: string;
  complete: boolean;
}

function planStepTarget(newestMonth: string | null): Pick<Step, "description" | "url"> {
  if (!newestMonth) {
    return {
      description: "Add the bills and income you expect, so Check-in can tell you what is left",
      url: "/api/forecasts",
    };
  }
  return {
    description: "Pick a charge that repeats, such as rent or pay, then Other › Create plan item",
    url: `/days?month=${escapeHtml(newestMonth)}&amp;tab=review`,
  };
}

function buildSteps(progress: SetupProgress): Step[] {
  return [
    {
      id: "step-1",
      label: "Connect your bank",
      description: "Sync with SimpleFIN, or import a file",
      url: "/api/import?option=sync",
      // The desktop app opens the Import window instead of swapping in the hub (#734).
      action: "open-import-window",
      complete: progress.newestMonth !== null,
    },
    {
      id: "step-2",
      label: "Add your plan",
      ...planStepTarget(progress.newestMonth),
      complete: progress.hasForecast,
    },
  ];
}

function getNextStep(steps: Step[]): Step | undefined {
  return steps.find((s) => !s.complete);
}

function isAllComplete(steps: Step[]): boolean {
  return steps.every((s) => s.complete);
}

function renderStepItem(step: Step): string {
  const statusClass = step.complete ? "complete" : "incomplete";
  const indicator = step.complete ? "&#10003;" : "";

  if (step.complete) {
    return `
      <div class="step-item ${step.id} ${statusClass}">
        <div class="step-indicator">${indicator}</div>
        <div class="step-content">
          <div class="step-label">${step.label}</div>
          <div class="step-description">${step.description}</div>
        </div>
      </div>
    `;
  }

  return `
    <a href="${step.url}"
       class="step-item ${step.id} ${statusClass}"
       data-testid="getting-started-step-${step.id}"${actionAttr(step)}
       hx-get="${step.url}" hx-target="#main" hx-push-url="true">
      <div class="step-indicator">${indicator}</div>
      <div class="step-content">
        <div class="step-label">${step.label}</div>
        <div class="step-description">${step.description}</div>
      </div>
    </a>
  `;
}

function actionAttr(step: Step): string {
  return step.action ? ` data-action="${step.action}"` : "";
}

function renderCtaButton(step: Step): string {
  return `<a href="${step.url}"
       class="btn btn-primary"
       data-testid="getting-started-cta"${actionAttr(step)}
       hx-get="${step.url}" hx-target="#main" hx-push-url="true">${step.label}</a>`;
}

export function generateGettingStartedPanel(progress: SetupProgress): string {
  const steps = buildSteps(progress);
  const allDone = isAllComplete(steps);
  const nextStep = getNextStep(steps);

  return `
    <div class="getting-started-panel">
      <div class="getting-started-header">
        <div>
          <h2>${allDone ? "You're all set!" : "Let's get your finances loaded"}</h2>
          <p class="getting-started-subtitle">${
            allDone
              ? "Your setup is complete. You can dismiss this panel."
              : "Complete these steps to start tracking your finances"
          }</p>
        </div>
        <button
          class="dismiss-btn"
          data-testid="dismiss-guide"
          hx-post="/onboarding/dismiss-guide"
          hx-swap="outerHTML"
          hx-target=".getting-started-panel"
        >Dismiss</button>
      </div>

      <div class="steps-list">
        ${steps.map((step) => renderStepItem(step)).join("")}
      </div>

      ${
        !allDone && nextStep
          ? `<div class="getting-started-actions">
          ${renderCtaButton(nextStep)}
        </div>`
          : ""
      }
    </div>
  `;
}

export function getGettingStartedStyles(): string {
  return `
    .getting-started-panel {
      background: var(--accent-tint);
      border: 1px solid var(--accent-border);
      border-radius: 12px;
      padding: 1.5rem;
      margin-bottom: 1.5rem;
    }

    .getting-started-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 1.25rem;
    }

    .getting-started-header h2 {
      margin: 0 0 0.25rem 0;
      font-size: 1.4rem;
      color: var(--info);
    }

    .getting-started-subtitle {
      margin: 0;
      color: var(--text-muted);
      font-size: 0.9rem;
    }

    .dismiss-btn {
      background: transparent;
      border: 1px solid var(--border-strong);
      border-radius: 6px;
      padding: 0.35rem 0.75rem;
      color: var(--text-muted);
      cursor: pointer;
      font-size: 0.85rem;
      white-space: nowrap;
    }

    .dismiss-btn:hover {
      background: var(--accent-tint);
      border-color: var(--accent);
      color: var(--info);
    }

    .steps-list {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      margin-bottom: 1.25rem;
    }

    .step-item {
      display: flex;
      align-items: center;
      gap: 1rem;
      padding: 1rem;
      background: var(--surface);
      border-radius: 8px;
      border: 1px solid var(--border);
      text-decoration: none;
      color: inherit;
      transition: all 0.15s ease;
    }

    .step-item.incomplete:hover {
      border-color: var(--accent);
      box-shadow: 0 2px 8px rgba(33, 150, 243, 0.15);
    }

    .step-item.complete {
      background: var(--good-tint);
      border-color: var(--good-border);
    }

    .step-indicator {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.9rem;
      font-weight: bold;
      flex-shrink: 0;
    }

    .step-item.incomplete .step-indicator {
      border: 2px solid var(--text-disabled);
      color: var(--text-disabled);
    }

    .step-item.complete .step-indicator {
      background: var(--good);
      color: white;
      border: none;
    }

    .step-label {
      font-weight: 600;
      font-size: 1rem;
      color: var(--text);
      margin-bottom: 0.15rem;
    }

    .step-description {
      font-size: 0.85rem;
      color: var(--text-muted);
      line-height: 1.4;
    }

    .getting-started-actions {
      text-align: center;
    }
  `;
}
