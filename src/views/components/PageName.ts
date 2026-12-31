import { escapeHtml } from "../BaseView";

const LENS_TITLE = /^(Trends|Outlook)( · .+)$/;

// The page's one h1, in the app bar (K3, #2374); Trends' and Outlook's lens after " · " is spoken only, since their tabs show it.
export function renderPageName(title: string): string {
  const lens = LENS_TITLE.exec(title);
  if (!lens) return `<h1 class="app-bar-page" data-testid="page-name">${escapeHtml(title)}</h1>`;
  return `<h1 class="app-bar-page" data-testid="page-name">${lens[1]}<span class="sr-only">${escapeHtml(lens[2])}</span></h1>`;
}
