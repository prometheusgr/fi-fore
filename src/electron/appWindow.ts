import { DESKTOP_BIND_HOST } from "../config/bindHost";

const CONNECTION_REFUSED = -102;
const NO_CONNECTION = -106;
const RETRY_DELAY_MS = 1000;

export interface LoadableWindow {
  loadURL(url: string): Promise<void>;
  webContents: {
    on(
      event: "did-fail-load",
      listener: (event: unknown, errorCode: number, errorDescription: string) => void,
    ): unknown;
  };
}

// The bound address, not localhost: localhost may resolve to ::1, where another app can hold the same port.
export function appUrl(port: number, path = ""): string {
  return `http://${DESKTOP_BIND_HOST}:${port}${path}`;
}

// The server falls back past 3000 when that port is taken, so the URL must come from the bound port.
export async function loadAppWindow(
  win: LoadableWindow,
  serverReady: Promise<number>,
): Promise<void> {
  const url = appUrl(await serverReady);
  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
    console.error("Failed to load:", errorCode, errorDescription);
    if (errorCode === CONNECTION_REFUSED || errorCode === NO_CONNECTION) {
      setTimeout(() => {
        console.log("Retrying connection...");
        win.loadURL(url);
      }, RETRY_DELAY_MS);
    }
  });
  await win.loadURL(url);
}
