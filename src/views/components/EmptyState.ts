import { escapeHtml } from "../BaseView";

export interface EmptyStateConfig {
  message: string;
  actionLabel: string;
  // Omitted: an in-page button driven by `action` instead of a navigating link.
  actionUrl?: string;
  // A controller's data-action, for a button that does more than navigate.
  action?: string;
  // With actionUrl: ask the desktop main window to open it, for the Import window (#978).
  mainWindow?: boolean;
  // A secondary button, for an empty state that sits beside a page's own primary action.
  quiet?: boolean;
}

export function renderEmptyState(config: EmptyStateConfig): string {
  const action = config.action
    ? ` data-action="${escapeHtml(config.action)}"`
    : "";
  const label = escapeHtml(config.actionLabel);
  const variant = config.quiet ? "btn-secondary" : "btn-primary";
  const button =
    config.actionUrl === undefined
      ? `<button type="button" class="btn ${variant}" data-testid="empty-state-action"${action}>${label}</button>`
      : config.mainWindow
        ? renderMainWindowLink(escapeHtml(config.actionUrl), label, variant)
        : renderEmptyStateLink(escapeHtml(config.actionUrl), action, label, variant);
  return `
    <style>
      .page-empty-state {
        text-align: center;
        padding: 3rem 1rem;
      }
      .page-empty-state p {
        margin: 0 0 1rem;
        color: var(--text-muted);
      }
    </style>
    <div class="page-empty-state" data-testid="empty-state">
      <p>${escapeHtml(config.message)}</p>
      ${button}
    </div>`;
}

function renderEmptyStateLink(url: string, action: string, label: string, variant: string): string {
  return `<a href="${url}" class="btn ${variant}" data-testid="empty-state-action"${action}
         hx-get="${url}" hx-target="#main" hx-swap="innerHTML show:window:top" hx-push-url="true">${label}</a>`;
}

function renderMainWindowLink(url: string, label: string, variant: string): string {
  return `<a href="${url}" class="btn ${variant}" data-testid="empty-state-action"
         data-action="show-in-main-window" data-path="${url}">${label}</a>`;
}
