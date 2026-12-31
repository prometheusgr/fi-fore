// Desktop has no auth, so it must not be reachable from the LAN; server entrypoints keep every interface.
export const DESKTOP_BIND_HOST = "127.0.0.1";

export function bindHost(env: NodeJS.ProcessEnv, serverMode: boolean): string | undefined {
  if (env.HOST) return env.HOST;
  return serverMode ? undefined : DESKTOP_BIND_HOST;
}
