import { PAGE_CONTENT_OPEN_TAG } from "../NavigationView";

export function renderSampleBanner(): string {
  return `<div class="alert alert-info sample-banner" role="status" data-testid="sample-banner">
    <strong>Sample household: nothing here is real.</strong>
    <form method="post" action="/api/sample/close" class="sample-banner-action">
      <button type="submit" class="btn btn-secondary btn-sm" data-testid="sample-banner-leave">Start with my own data</button>
    </form>
    <style>
      .sample-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .sample-banner-action { margin: 0; }
    </style>
  </div>`;
}

/** A page from wrapWithNavigation() with the sample banner at the top of its content; any other HTML unchanged */
export function withSampleBanner(html: string): string {
  const at = html.indexOf(PAGE_CONTENT_OPEN_TAG);
  if (at === -1) return html;
  const end = at + PAGE_CONTENT_OPEN_TAG.length;
  return html.slice(0, end) + renderSampleBanner() + html.slice(end);
}
