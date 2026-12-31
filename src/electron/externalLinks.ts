import { isSimpleMailDraftUrl } from "../utils/mailDraft";

type WindowOpenResponse = { action: "allow" | "deny" };

interface NavigationEvent {
  url: string;
  preventDefault(): void;
}

export interface GuardedContents {
  getType(): string;
  getURL(): string;
  setWindowOpenHandler(handler: (details: { url: string }) => WindowOpenResponse): void;
  on(event: "will-navigate", listener: (event: NavigationEvent) => void): unknown;
}

type OpenExternal = (url: string) => Promise<unknown>;

export interface WebContentsSource {
  on(event: "web-contents-created", listener: (event: unknown, contents: GuardedContents) => void): unknown;
}

// Opaque URLs (data:, about:, file:) all share the origin "null", so only http(s) origins count.
function webOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

// True when the URL stays on the app's origin; any other http(s) URL goes to the system browser, a simple mail draft to the mail app (#2689).
function staysInApp(url: string, appOrigin: string | null, openExternal: OpenExternal): boolean {
  const origin = webOrigin(url);
  if (origin === appOrigin && origin !== null) return true;
  if (origin === null && !isSimpleMailDraftUrl(url)) return false;
  openExternal(url).catch((err) => console.error("Couldn't open link in the browser:", err instanceof Error ? err.name : err));
  return false;
}

function openLinksExternally(contents: GuardedContents, openExternal: OpenExternal): void {
  contents.setWindowOpenHandler(({ url }) =>
    staysInApp(url, webOrigin(contents.getURL()), openExternal) ? { action: "allow" } : { action: "deny" },
  );
}

function keepNavigationInApp(contents: GuardedContents, openExternal: OpenExternal): void {
  contents.on("will-navigate", (event) => {
    if (!staysInApp(event.url, webOrigin(contents.getURL()), openExternal)) event.preventDefault();
  });
}

// App windows carry the preload bridge, so only the app's origin opens or loads in one; the bank webview keeps its own.
export function guardAppWindows(app: WebContentsSource, openExternal: OpenExternal): void {
  app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() !== "window") return;
    openLinksExternally(contents, openExternal);
    keepNavigationInApp(contents, openExternal);
  });
}
