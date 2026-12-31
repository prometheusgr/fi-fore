/** Ask about it: the inline form a Needs Review row opens to ask someone what a charge was (#2689); public/ask-about-controller.js runs it */

import type { AskAboutDraft } from "../../../services/AskAboutService";
import { escapeHtml } from "../../BaseView";

function field(id: string, label: string, control: string): string {
  return `<div class="ask-about-field"><label class="form-label" for="${id}">${label}</label>${control}</div>`;
}

export function renderAskAboutForm(draft: AskAboutDraft): string {
  const key = `ask-about-${draft.transactionId}`;
  const recipient = `<input type="email" id="${key}-to" name="recipient" class="form-input" data-testid="ask-about-recipient" value="${escapeHtml(draft.recipient)}" placeholder="partner@example.com" autocomplete="email" required>`;
  const subject = `<input type="text" id="${key}-subject" name="subject" class="form-input" data-testid="ask-about-subject" value="${escapeHtml(draft.subject)}" required>`;
  const body = `<textarea id="${key}-body" name="body" class="form-input" data-testid="ask-about-body" rows="3">${escapeHtml(draft.body)}</textarea>`;
  return `<form class="ask-about-form" data-testid="ask-about-form" data-transaction-id="${draft.transactionId}" aria-label="Ask about this charge" novalidate>`
    + field(`${key}-to`, "Who to ask", recipient)
    + field(`${key}-subject`, "Subject", subject)
    + field(`${key}-body`, "Message", body)
    + `<p class="ask-about-muted">Opens a draft in your mail app. You send it from there; the charge stays here until you sort it.</p>`
    + `<div class="alert alert-error ask-about-error" data-testid="ask-about-error" role="alert" hidden></div>`
    + `<div class="ask-about-actions">`
    + `<button type="submit" class="btn btn-primary btn-sm" data-action="ask-about-send" data-testid="ask-about-send">Open mail draft</button>`
    + `<button type="button" class="btn btn-secondary btn-sm" data-action="ask-about-cancel" data-testid="ask-about-cancel">Cancel</button>`
    + `</div></form>`;
}

export function getAskAboutFormStyles(): string {
  return `
    .ask-about-form {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      max-width: 520px;
      margin-top: var(--space-2);
    }
    .ask-about-field .form-label { margin-bottom: var(--space-1); font-size: var(--text-sm); }
    .ask-about-field textarea { resize: vertical; font: inherit; }
    .ask-about-muted { margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
    .ask-about-error[hidden] { display: none; }
    .ask-about-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }

    @media (max-width: 767.98px) {
      .ask-about-actions .btn { min-height: 44px; }
    }
  `;
}
