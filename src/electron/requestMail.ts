import { buildRequestMailto, describeSystem } from "../utils/requestMailto";

type OpenExternal = (url: string) => Promise<unknown>;

// The Help menu hands the mail to the mail client; only a mailto: URL goes out this way.
export async function openRequestMail(openExternal: OpenExternal, version: string, system = describeSystem()): Promise<void> {
  const url = buildRequestMailto({ version, system });
  if (!url.startsWith("mailto:")) return;
  await openExternal(url);
}
