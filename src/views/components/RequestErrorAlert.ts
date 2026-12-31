import { escapeHtml } from "../BaseView";

/** The alert a failed request answers with (UX.md › Messages and errors) */
export function renderRequestErrorAlert(message: string): string {
  return `<div class="alert alert-error" role="alert" data-testid="request-error">${escapeHtml(message)}</div>`;
}
