import { blockedRequestMessage, outboundVerdict } from "../config/outboundRule";

type BeforeRequestListener = (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void;

export interface GuardableSession {
  webRequest: { onBeforeRequest(listener: BeforeRequestListener): void };
  setSpellCheckerEnabled(enabled: boolean): void;
}

export interface SessionSource {
  on(event: "session-created", listener: (session: GuardableSession) => void): unknown;
}

export interface SessionGuardOptions {
  isExempt(session: GuardableSession): boolean;
  log(message: string): void;
  platform: NodeJS.Platform;
}

// Linux has no OS spellchecker, so Chromium would fetch Hunspell dictionaries from Google; Windows and macOS use the OS one.
function keepSpellcheckOffline(session: GuardableSession, platform: NodeJS.Platform): void {
  if (platform === "linux") session.setSpellCheckerEnabled(false);
}

/** Cancels any request from this session to a host What leaves this machine doesn't list; Chromium asks again for each redirect hop. */
export function guardSession(session: GuardableSession, options: SessionGuardOptions): void {
  keepSpellcheckOffline(session, options.platform);
  session.webRequest.onBeforeRequest((details, callback) => {
    // Asked per request: the bank partition is known only once setupBankSession has opened it.
    if (options.isExempt(session)) return callback({ cancel: false });
    const verdict = outboundVerdict(details.url);
    if (!verdict.allowed) options.log(blockedRequestMessage(verdict.host));
    callback({ cancel: !verdict.allowed });
  });
}

/** Guards every session as Electron creates it: the default one, electron-updater's partition, and any later one. */
export function guardEverySession(app: SessionSource, options: SessionGuardOptions): void {
  app.on("session-created", (session) => guardSession(session, options));
}
