import os from "node:os";
import { REQUEST_ADDRESS, REQUEST_SUBJECT } from "../models/RequestContact";
import { buildMailDraftUrl } from "./mailDraft";

export interface RequestMailInfo {
  version: string;
  system?: string;
}

/** The desktop's own system, e.g. "Windows_NT 10.0.26300 x64" */
export function describeSystem(): string {
  return `${os.type()} ${os.release()} ${os.arch()}`;
}

export function buildRequestMailto({ version, system }: RequestMailInfo): string {
  const facts = [`fi-fore ${version}`, ...(system ? [system] : [])];
  const body = ["", "", "Above this line, write what you'd like or what went wrong.", "---", ...facts].join("\n");
  return buildMailDraftUrl({ to: REQUEST_ADDRESS, subject: REQUEST_SUBJECT, body });
}
